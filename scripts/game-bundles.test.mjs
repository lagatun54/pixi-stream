import test from 'node:test';
import assert from 'node:assert/strict';
import { packBundle } from './bundles.mjs';

const settings = { atlases: {}, sounds: {}, bundles: { demo: [
  'assets/Default/Blue/brick_medium_4.png', 'assets/Default/Special/extra_box_coin.png',
  'assets/Default/Special/extra_character_a.png', 'assets/sounds/coin.wav', 'assets/Models/crystal.glb',
] } };

test('game reads Studio archives in both modes and overlays only matching IDs', async () => {
  const { readBundle, withoutOverrides } = await import('../src/gameBundle.ts');
  for (const mode of ['ktx2-flac', 'png-mp3']) {
    const data = await packBundle(settings, 'demo', mode);
    const bundle = await readBundle(new Response(data), mode, false);
    try {
      assert.equal(bundle.name, 'demo');
      assert.equal(bundle.files.length, 5);
      const old = [{ path: 'sounds/coin.mp3' }, { path: 'Models/crystal.glb' },
        { path: 'Default/Blue/brick_medium_4.png' }, { path: 'other.png' }];
      assert.deepEqual(withoutOverrides(old, bundle.files), [old[3]]);
      for (const file of bundle.files) {
        assert.match(file.url, /^blob:/);
        const object = await fetch(file.url.split('#')[0]);
        assert.equal((await object.arrayBuffer()).byteLength, file.fileBytes);
      }
      if (mode === 'ktx2-flac') assert.ok(bundle.files.some(f => /\.ktx2#\d+,/.test(f.url)));
    } finally { bundle.dispose(); }
  }
});

test('game rejects incompatible, truncated and altered archives before registration', async () => {
  const { readBundle } = await import('../src/gameBundle.ts');
  const data = await packBundle(settings, 'demo', 'png-mp3');
  await assert.rejects(readBundle(new Response(data), 'ktx2-flac', false), /Incompatible/);
  await assert.rejects(readBundle(new Response(data.slice(0, 60)), 'png-mp3', false));
  data[data.length - 1] ^= 1;
  await assert.rejects(readBundle(new Response(data), 'png-mp3', false), /hash/);
});

test('game rejects tar and tar.gz bundles with a PixiBundle format error', async () => {
  const { readBundle } = await import('../src/gameBundle.ts');
  const { readBundleContents } = await import('../src/gameBundleReader.ts');
  const packed = await packBundle(settings, 'demo', 'png-mp3');
  const { name, files, objects } = await readBundleContents(new Blob([packed]), 'png-mp3', false);
  const entries = Object.fromEntries(await Promise.all(
    [...objects].map(async ([key, blob]) => [key, new Uint8Array(await blob.arrayBuffer())]),
  ));
  entries['catalog.json'] = JSON.stringify({ version: 1, bundle: name, mode: 'png-mp3', fullDecoder: false, files });
  const tar = await new Bun.Archive(entries).bytes();
  const compressedTar = await new Bun.Archive(entries, { compress: 'gzip' }).bytes();
  await assert.rejects(readBundle(new Response(tar), 'png-mp3', false), /format.*\.pixibundle/i);
  await assert.rejects(readBundle(new Response(compressedTar), 'png-mp3', false), /format.*\.pixibundle/i);
});
