import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import sharp from 'sharp';
import { createDecoder, unpack } from '../src/uastc.ts';
import { ktx2Source } from '../src/ktx2Source.ts';
import { validateSettings } from './asset-settings.mjs';
import { squareSheets } from './atlases.mjs';
import { studioRequest } from './studio.mjs';
import { encodeKtx2 } from './textures.mjs';

const core = { enabled: true, size: 128, excluded: [], quality: 85, format: 'ktx2' };
const settings = changes => ({ atlases: { core: { ...core, ...changes } }, sounds: {} });
const preview = changes => studioRequest({ action: 'atlas', group: 'core', settings: settings(changes) });

test('Studio declares English as the page language', () => {
  const html = readFileSync(new URL('../studio.html', import.meta.url), 'utf8');
  assert.equal(html.match(/<html lang="([^"]+)"/)?.[1], 'en');
});

test('Studio returns English resource categories and request errors', () => {
  const config = settings({});
  const resources = studioRequest({ action: 'resources', settings: config });
  const categories = new Map(resources.map(({ path, category }) => [path, category]));
  assert.equal(categories.get('assets/Default/Special/extra_crate.png'), 'Atlas · decor');
  assert.equal(categories.get('assets/sounds/coin.wav'), 'Sounds');
  assert.equal(categories.get('assets/Models/crystal.glb'), '3D Models');
  assert.throws(() => studioRequest({ action: 'model', settings: config }), /Select an available model/);
});

test('square sheets respect dimensions, overflow, and oversize exclusions', () => {
  for (const size of [128, 256, 512, 1024, 2048, 4096]) {
    const item = { width: size / 2, height: size / 2 };
    validateSettings(settings({ size }));
    const sheets = squareSheets([...Array(5).fill(item), { width: size + 1, height: 1 }], size);
    assert.deepEqual(sheets.map(s => s.length), [4, 1]);
    assert.deepEqual(sheets[0].map(f => [f.x, f.y]), [[0, 0], [size/2, 0], [0, size/2], [size/2, size/2]]);
  }
  assert.throws(() => validateSettings(settings({ size: 129 })));
  assert.throws(() => validateSettings(settings({ scale: 0 })));
  assert.throws(() => validateSettings(settings({ format: 'invalid' })));
});

test('square KTX2 frames keep original blocks at nonzero offsets and correct scaled dimensions', async () => {
  const { strips: [items] } = preview({});
  const sheet = unpack(readFileSync(items[0].file));
  assert.deepEqual([sheet.width, sheet.height], [128, 128]);
  assert.ok(items.some(i => i.x > 0));
  const decode = await createDecoder('rgba8unorm', readFileSync('src/vendor/uastc/uastc_rgba8_srgb_v2.wasm'));
  for (const { original, x, y, width, height } of items) {
    const result = decode(sheet, [y, width, height, x]);
    assert.deepEqual(result.pixels, decode(readFileSync(encodeKtx2(original))).pixels);
    const texture = ktx2Source(result, 0.5);
    assert.equal(texture.pixelWidth, width);
    assert.equal(texture.width, width * 2);
    texture.destroy();
  }
  assert.equal(preview({ scale: 200 }).oversized.length, 1);
  assert.equal(preview({ excluded: [items[0].original] }).singles.length, 1);
});

for (const format of ['png', 'webp', 'avif', 'jpg']) {
  test(format + ' exports a scaled square atlas', async () => {
    const { strips: [items] } = preview({ format, scale: 50 });
    assert.equal(items.length, 3);
    assert.equal(items.filter(i => i.width === 32).length, 2);
    const meta = await sharp(items[0].file).metadata();
    assert.deepEqual([meta.width, meta.height, meta.hasAlpha], [128, 128, format !== 'jpg']);
  });
}

test('padding separates frames on both axes without adding an outer border', async () => {
  assert.equal(validateSettings(settings({})).atlases.core.padding, 0);
  for (const padding of [-1, 0.5, 33]) assert.throws(() => validateSettings(settings({ padding })));
  const { strips: [items] } = preview({ format: 'png', size: 256, padding: 3 });
  assert.deepEqual(items.map(i => [i.x, i.y]), [[0, 0], [67, 0], [0, 67]]);
  const pixels = await sharp(items[0].file).ensureAlpha().raw().toBuffer();
  for (let i = 64; i < 67; i++) {
    assert.equal(pixels[(32 * 256 + i) * 4 + 3], 0);
    assert.equal(pixels[(i * 256 + 32) * 4 + 3], 0);
  }
  assert.equal(preview({ format: 'png', padding: 3 }).strips.length, 2);
  assert.equal(preview({ format: 'png', padding: 0 }).strips.length, 1);
});

test('padded square and automatic KTX2 sheets decode at aligned offsets', async () => {
  const decode = await createDecoder('rgba8unorm', readFileSync('src/vendor/uastc/uastc_rgba8_srgb_v2.wasm'));
  for (const size of [0, 256]) {
    const { strips: [items] } = preview({ size, padding: 3 });
    assert.notEqual(items[0].file, preview({ size }).strips[0][0].file);
    assert.equal(items[1].x || items[1].y, 68);
    const sheet = unpack(readFileSync(items[0].file));
    for (const { original, x = 0, y, width, height } of items) {
      assert.deepEqual(decode(sheet, [y, width, height, x]).pixels, decode(readFileSync(encodeKtx2(original))).pixels);
    }
  }
});

test('border and extrude surround the frame without changing its size', async () => {
  const options = { border: 5, extrude: 2, padding: 3, size: 256 };
  const { strips: [[first, second]] } = preview({ format: 'png', ...options });
  assert.deepEqual([first.x, first.y, first.width, first.height], [7, 7, 64, 64]);
  assert.equal(second.x - first.x - first.width, 7);
  const pixels = await sharp(first.file).ensureAlpha().raw().toBuffer();
  const pixel = (x, y) => pixels.subarray((y * 256 + x) * 4, (y * 256 + x + 1) * 4);
  assert.equal(pixel(4, 39)[3], 0);
  assert.ok(pixel(7, 39)[3]);
  assert.deepEqual(pixel(5, 39), pixel(7, 39));
  assert.deepEqual(pixel(72, 39), pixel(70, 39));
  assert.equal(pixel(73, 39)[3], 0);
  const { strips: [[ktx]] } = preview(options);
  assert.equal(ktx.x, 8);
  assert.equal(ktx.y, 8);
  const sheet = unpack(readFileSync(ktx.file));
  const decode = await createDecoder('rgba8unorm', readFileSync('src/vendor/uastc/uastc_rgba8_srgb_v2.wasm'));
  const sprite = decode(sheet, [ktx.y, ktx.width, ktx.height, ktx.x]);
  assert.equal(sprite.pixels.length, 64 * 64 * 4);
  assert.ok(sprite.pixels.some(value => value > 0));
  assert.equal(preview({ border: 1 }).oversized.length, 1);
  assert.throws(() => validateSettings(settings({ border: -1 })));
  assert.throws(() => validateSettings(settings({ extrude: 9 })));
});

test('removed built-in atlas keeps game addresses as standalone files', async () => {
  const { scanAssets, prepareAssets } = await import('./game-assets.mjs');
  for (const format of ['ktx2', 'png']) {
    const config = validateSettings({ ...settings({ format }), removedAtlases: ['core'] });
    const sources = scanAssets('ktx2-flac', undefined, config).filter(s => s.group === 'core');
    const { entries, frames } = prepareAssets(sources, undefined, config);
    assert.equal(entries.length, 3);
    assert.equal(frames.size, 0);
  }
});
