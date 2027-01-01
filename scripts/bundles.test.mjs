import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { validateSettings, saveSettings, loadSettings } from './asset-settings.mjs';
import { studioRequest } from './studio.mjs';

const paths = ['assets/Default/Special/extra_crate.png', 'assets/sounds/coin.wav', 'assets/Models/crystal.glb'];
const settings = { atlases: {}, sounds: {}, bundles: { level: paths } };

test('Studio persists custom bundles and rejects invalid selections', () => {
  assert.deepEqual(validateSettings(settings).bundles.level, paths);
  for (const bundles of [{ '../a': paths }, { level: [] }, { level: [...paths, paths[0]] }, { level: ['../secret'] }]) {
    assert.throws(() => validateSettings({ ...settings, bundles }));
  }
  const dir = mkdtempSync(join(tmpdir(), 'selection-'));
  const cwd = process.cwd();
  try {
    process.chdir(dir);
    saveSettings(settings);
    assert.deepEqual(loadSettings().bundles.level, paths);
    saveSettings({ ...settings, bundles: {} });
    assert.deepEqual(Object.keys(loadSettings().bundles), []);
  } finally { process.chdir(cwd); rmSync(dir, { recursive: true }); }
});

test('mixed bundles contain only selected addresses and unique encoded objects', async () => {
  const { packBundle } = await import('./bundles.mjs');
  const { readBundleContents } = await import('../src/gameBundleReader.ts');
  for (const mode of ['ktx2-flac', 'png-mp3']) {
    const data = await packBundle(settings, 'level', mode);
    const { name, files, objects } = await readBundleContents(new Blob([data]), mode, false);
    assert.equal(name, 'level');
    assert.equal(objects.size, 3);
    assert.deepEqual(files.map(f => f.path).sort(), [
      'Default/Special/extra_crate.' + (mode === 'png-mp3' ? 'png' : 'ktx2'),
      'Models/crystal.glb', 'sounds/coin.' + (mode === 'png-mp3' ? 'mp3' : 'flac'),
    ]);
    for (const file of files) assert.equal(objects.get(file.url.split('#')[0]).size, file.fileBytes);
  }
  const dir = mkdtempSync(join(tmpdir(), 'bundle-'));
  const cwd = process.cwd();
  try {
    symlinkSync(join(cwd, 'scripts'), join(dir, 'scripts'));
    mkdirSync(join(dir, 'assets/Atlases/test'), { recursive: true });
    const copies = ['a', 'bb', 'ccc'].map(name => 'assets/Atlases/test/' + name + '.png');
    for (const path of copies) copyFileSync(paths[0], join(dir, path));
    process.chdir(dir);
    const options = { ...settings, bundles: { pair: copies.slice(1) } };
    const { files, objects } = await readBundleContents(new Blob([await packBundle(options, 'pair')]), 'ktx2-flac', false);
    assert.equal(objects.size, 1);
    assert.deepEqual(files.map(f => f.path).sort(), copies.slice(1).map(path => path.slice(7)));
    assert.equal(files[0].url, files[1].url);
    options.removedAtlases = ['Atlases/test'];
    assert.equal(studioRequest({ action: 'resources', settings: options }).length, 0);
    await assert.rejects(packBundle(options, 'pair'), /bb.png/);
  } finally { process.chdir(cwd); rmSync(dir, { recursive: true }); }
  await assert.rejects(packBundle(settings, 'missing'), /missing/);
});
