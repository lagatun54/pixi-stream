import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readBundle } from '../src/gameBundle.ts';

const blockBytes = 1024 * 1024;
const mode = 'png-mp3';

function fixture(bytes) {
  const key = createHash('sha256').update(bytes).digest('hex').slice(0, 32) + '.png';
  return {
    catalog: { version: 1, bundle: 'fixture', mode, fullDecoder: false, files: [
      { path: 'file.png', url: key, bytes: 4, fileBytes: bytes.length },
    ] },
    objects: new Map([[key, bytes]]),
  };
}

test('PixiBundle mixes independent LZ4 and raw blocks and restores exact bytes', async () => {
  const { encodePixiBundle } = await import('./pixi-bundle.mjs');
  const bytes = Buffer.concat([Buffer.alloc(blockBytes, 42), randomBytes(blockBytes), Buffer.from('tail')]);
  const { catalog, objects } = fixture(bytes);
  const data = encodePixiBundle(catalog, objects);
  assert.equal(new TextDecoder().decode(data.subarray(0, 8)), 'PIXIBND\x01');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const sizes = 12 + view.getUint32(8, true);
  assert.ok(view.getUint32(sizes, true) < blockBytes);
  assert.equal(view.getUint32(sizes + 4, true), blockBytes);
  assert.equal(view.getUint32(sizes + 8, true), 4);

  const original = globalThis.DecompressionStream;
  try {
    globalThis.DecompressionStream = undefined;
    const bundle = await readBundle(new Response(data), mode, false);
    try {
      assert.equal(bundle.size, data.byteLength);
      const object = await fetch(bundle.files[0].url.split('#')[0]);
      assert.deepEqual(Buffer.from(await object.arrayBuffer()), bytes);
    } finally { bundle.dispose(); }
  } finally { globalThis.DecompressionStream = original; }
});

test('PixiBundle rejects invalid versions, lengths, LZ4 blocks and object hashes', async () => {
  const { encodePixiBundle } = await import('./pixi-bundle.mjs');
  const { catalog, objects } = fixture(Buffer.alloc(1024, 42));
  const data = encodePixiBundle(catalog, objects);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const sizes = 12 + view.getUint32(8, true);
  const block = sizes + 4;
  const mutate = change => {
    const copy = data.slice();
    change(copy, new DataView(copy.buffer));
    return copy;
  };
  const extra = new Uint8Array(data.length + 1);
  extra.set(data);
  const malformed = [
    [mutate(bytes => { bytes[7]++; }), /version/i],
    [mutate((_, view) => view.setUint32(8, 0xffffffff, true)), /catalog/i],
    [mutate((_, view) => view.setUint32(sizes, 0, true)), /block/i],
    [mutate((_, view) => view.setUint32(sizes, 1025, true)), /block/i],
    [mutate(bytes => { bytes[block + 2] = 0; }), /LZ4/i],
    [mutate(bytes => { bytes[block + 1] ^= 1; }), /hash/i],
    [data.subarray(0, data.length - 1), /truncated/i],
    [extra, /unexpected/i],
  ];
  for (const [body, error] of malformed) await assert.rejects(readBundle(new Response(body), mode, false), error);

  const oversized = data.slice();
  const manifest = new TextDecoder().decode(data.subarray(12, sizes)).replace('"fileBytes":1024', '"fileBytes":1e10');
  oversized.set(new TextEncoder().encode(manifest), 12);
  await assert.rejects(readBundle(new Response(oversized), mode, false), /256 MiB/);
});
