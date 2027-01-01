import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { importTextures } from './import-textures.mjs';
import { scanAssets } from './game-assets.mjs';

function upload(name, files, mode = 'create', check = false) {
  const form = new FormData();
  form.set('name', name);
  form.set('mode', mode);
  if (check) form.set('check', '1');
  for (const [file, bytes] of files) form.append('textures', new Blob([bytes]), file);
  return importTextures(form);
}

test('atlas imports deduplicate pixels within a selection and on later uploads', async () => {
  const cwd = process.cwd();
  const temp = mkdtempSync(join(tmpdir(), 'pixi-import-'));
  const image = readFileSync('assets/Default/Special/extra_character_a.png');
  const other = readFileSync('assets/Default/Special/extra_character_b.png');
  const compressed = await sharp(image).png({ compressionLevel: 1 }).toBuffer();
  const pair = [['hero.png', image], ['rename.png', compressed]];
  process.chdir(temp);
  try {
    assert.deepEqual(await upload('', pair, 'create', true), { accepted: [0, 1], repeats: [null, 'hero.png'] });
    assert.equal(existsSync('assets'), false);
    await assert.rejects(upload('../escape', pair));
    await assert.rejects(upload('Broken', [...pair, ['bad.png', new Uint8Array(8)]]));
    assert.equal(existsSync('assets/Atlases/Broken'), false);
    assert.deepEqual(await upload('Лес', pair), { group: 'Atlases/Лес', added: 2, skipped: 0 });
    await assert.rejects(upload('лес', pair));
    assert.deepEqual((await upload('Лес', pair, 'append', true)).accepted, []);
    assert.equal((await upload('Лес', pair, 'append')).added, 0);
    assert.equal((await upload('Лес', [['hero.png', other]], 'append')).added, 1);
    const dir = 'assets/Atlases/Лес';
    assert.deepEqual(readdirSync(dir).sort(), ['hero-2.png', 'hero.png', 'rename.png']);
    copyFileSync(dir + '/hero.png', dir + '/hero-3.png');
    await upload('Город', pair);
    const sources = scanAssets('ktx2-flac');
    assert.equal(sources.filter(s => !s.alias && s.atlas === 'Atlases/Лес').length, 2);
    assert.ok(sources.some(s => s.name === 'Atlases/Лес/hero.png'));
    assert.equal(sources.filter(s => !s.alias && s.atlas === 'Atlases/Город').length, 1);
    assert.ok(sources.every(s => s.group === 'extras' && s.format === '.png'));
  } finally {
    process.chdir(cwd);
    rmSync(temp, { recursive: true, force: true });
  }
});

test('JPG and JPEG originals import into PNG frames and skip repeated JPEG pixels', async () => {
  const cwd = process.cwd();
  const temp = mkdtempSync(join(tmpdir(), 'pixi-jpeg-'));
  const jpg = await sharp('assets/Default/Special/extra_box_coin.png').jpeg().toBuffer();
  const jpeg = await sharp('assets/Default/Special/extra_character_a.png').jpeg().toBuffer();
  process.chdir(temp);
  try {
    assert.equal((await upload('Photos', [['A.JPG', jpg]])).added, 1);
    const result = await upload('Photos', [['B.jpeg', jpeg], ['copy.JPEG', jpg]], 'append');
    assert.equal(result.added, 2);
    assert.equal(result.skipped, 0);
    for (const id of ['A', 'B']) {
      const metadata = await sharp('assets/Atlases/Photos/' + id + '.png').metadata();
      assert.equal(metadata.format, 'png');
      assert.deepEqual([metadata.width, metadata.height], [64, 64]);
    }
  } finally {
    process.chdir(cwd);
    rmSync(temp, { recursive: true, force: true });
  }
});

test('folder paths with equal pixels share a frame and keep both catalog addresses', async () => {
  const cwd = process.cwd();
  const temp = mkdtempSync(join(tmpdir(), 'pixi-paths-'));
  const png = readFileSync('assets/Default/Special/extra_character_a.png');
  const { buildGroups } = await import('./addressables.mjs');
  const form = new FormData();
  form.set('name', 'Forest');
  for (const path of ['night/hero.png', 'day/hero.png']) {
    form.append('textures', new Blob([png]), 'hero.png');
    form.append('paths', path);
  }
  process.chdir(temp);
  try {
    form.set('check', '1');
    assert.deepEqual((await importTextures(form)).repeats, ['day/hero.png', null]);
    form.delete('check');
    await importTextures(form);
    assert.ok(existsSync('assets/Atlases/Forest/day/hero.png'));
    form.set('mode', 'append');
    assert.equal((await importTextures(form)).added, 0);
    form.set('paths', '../escape.png');
    await assert.rejects(importTextures(form));
    symlinkSync(join(cwd, 'scripts'), 'scripts', 'dir');
    const [bundle] = buildGroups('ktx2-flac', ['extras']);
    const { files } = JSON.parse(bundle.catalogData);
    assert.deepEqual(files.map(f => f.path).sort(), ['Atlases/Forest/day/hero.png', 'Atlases/Forest/night/hero.png']);
    assert.equal(files[0].url, files[1].url);
    assert.match(files[0].url, /\.png#0,64,64$/);
    const meta = await sharp(join(bundle.dir, files[0].url.split('#')[0])).metadata();
    assert.deepEqual([meta.width, meta.height], [64, 64]);
  } finally {
    process.chdir(cwd);
    rmSync(temp, { recursive: true, force: true });
  }
});

test('removing an atlas path promotes its repeat and preserves restorable originals', async () => {
  const cwd = process.cwd();
  const temp = mkdtempSync(join(tmpdir(), 'pixi-remove-'));
  const png = readFileSync('assets/Default/Special/extra_character_a.png');
  const { studioRequest } = await import('./studio.mjs');
  const { importedDefaults } = await import('../studio/atlas-defaults.js');
  const group = 'Atlases/Test';
  const main = 'assets/Atlases/Test/a.png', copy = 'assets/Atlases/Test/copy.png';
  const settings = { atlases: { [group]: { ...importedDefaults, removed: [] } }, sounds: {} };
  process.chdir(temp);
  try {
    symlinkSync(join(cwd, 'scripts'), 'scripts', 'dir');
    await upload('Test', [['a.png', png], ['copy.png', png]]);
    for (const [remove, keep] of [[main, copy], [copy, main]]) {
      settings.atlases[group].removed = [remove];
      studioRequest({ action: 'save', settings });
      for (const mode of ['ktx2-flac', 'png-mp3']) {
        const sources = scanAssets(mode);
        assert.equal(sources.length, 1);
        assert.equal(sources[0].original, keep);
        assert.equal(sources[0].alias, undefined);
      }
      assert.equal(studioRequest({ action: 'atlas', group, settings }).strips[0][0].original, keep);
    }
    settings.atlases[group].removed = [main, copy];
    studioRequest({ action: 'save', settings });
    assert.equal(scanAssets('ktx2-flac').length, 0);
    assert.equal(studioRequest({ action: 'list' }).images.length, 2);
    assert.ok(existsSync(main) && existsSync(copy));
    settings.atlases[group].removed = [];
    assert.equal(studioRequest({ action: 'atlas', group, settings }).strips.length, 1);
  } finally {
    process.chdir(cwd);
    rmSync(temp, { recursive: true, force: true });
  }
});

test('removed atlases leave the build and can be restored with their settings', async () => {
  const cwd = process.cwd();
  const temp = mkdtempSync(join(tmpdir(), 'pixi-restore-'));
  const png = readFileSync('assets/Default/Special/extra_character_a.png');
  const { studioRequest } = await import('./studio.mjs');
  const { importedDefaults } = await import('../studio/atlas-defaults.js');
  const group = 'Atlases/Test';
  const settings = { atlases: { [group]: { ...importedDefaults, padding: 3 } }, sounds: {}, removedAtlases: [group] };
  process.chdir(temp);
  try {
    await upload('Test', [['a.png', png]]);
    studioRequest({ action: 'save', settings });
    assert.equal(scanAssets('ktx2-flac').length, 0);
    assert.equal(scanAssets('png-mp3').length, 0);
    const list = studioRequest({ action: 'list' });
    assert.equal(list.images.length, 1);
    assert.equal(list.settings.atlases[group].padding, 3);
    list.settings.removedAtlases = [];
    studioRequest({ action: 'save', settings: list.settings });
    assert.equal(scanAssets('ktx2-flac').length, 1);
  } finally {
    process.chdir(cwd);
    rmSync(temp, { recursive: true, force: true });
  }
});
