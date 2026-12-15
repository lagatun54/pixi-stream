import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BufferImageSource, CompressedSource } from 'pixi.js';
import { ktx2Source } from '../src/ktx2Source.ts';
import { createDecoder, readUastc } from '../src/uastc.ts';
import { encodeKtx2 } from './textures.mjs';

const brick = readFileSync(encodeKtx2('assets/Default/Blue/brick_low_1.png'));
const hero = readFileSync(encodeKtx2('assets/Default/Special/extra_character_a.png'));

for (const [target, module] of [
  ['bc7-rgba-unorm', 'bc7'], ['astc-4x4-unorm', 'astc'], ['rgba8unorm', 'rgba8_srgb_v2'],
]) {
  test('UASTC to ' + target + ' handles partial blocks and keeps earlier results intact', async () => {
    const wasm = readFileSync('src/vendor/uastc/uastc_' + module + '.wasm');
    const decode = await createDecoder(target, wasm);
    const { width, height, format, pixels } = decode(brick);
    assert.deepEqual([width, height, format], [32, 22, target]);
    assert.equal(pixels.length, target === 'rgba8unorm' ? 32 * 22 * 4 : 8 * 6 * 16);
    assert.ok(pixels.some(byte => byte !== 0));
    if (target === 'rgba8unorm') {
      assert.equal(pixels[3], 0);
      const center = (11 * 32 + 16) * 4;
      assert.ok(pixels[center + 2] > pixels[center]);
      assert.equal(pixels[center + 3], 255);
    }
    const saved = pixels.slice();
    assert.equal(decode(hero).width, 64);
    assert.deepEqual(pixels, saved);
    assert.deepEqual(decode(brick).pixels, saved);
  });

  test('Pixi texture source exposes ' + target + ' in the renderer input format', async () => {
    const decode = await createDecoder(target, readFileSync('src/vendor/uastc/uastc_' + module + '.wasm'));
    const frame = decode(brick);
    const source = ktx2Source(frame);
    assert.equal(source.format, target);
    assert.deepEqual([source.pixelWidth, source.pixelHeight], [frame.width, frame.height]);
    if (target === 'rgba8unorm') {
      assert.ok(source instanceof BufferImageSource);
      assert.equal(source.resource, frame.pixels);
      assert.ok(source.resource instanceof Uint8Array);
    } else {
      assert.ok(source instanceof CompressedSource);
      assert.equal(source.resource[0], frame.pixels);
    }
    source.destroy();
  });
}

test('compact KTX2 parser rejects incompatible profiles and invalid level ranges', () => {
  assert.throws(() => readUastc(brick.subarray(0, 60)), /header/);
  assert.throws(() => readUastc(brick.subarray(0, -1)), /level/);
  for (const [field, value] of [[20, 0], [36, 6], [40, 2], [44, 1], [48, brick.length]]) {
    const file = Buffer.from(brick);
    file.writeUInt32LE(value, field);
    assert.throws(() => readUastc(file), /profile/);
  }
  const file = Buffer.from(brick);
  file.writeBigUInt64LE(0n, 96);
  assert.throws(() => readUastc(file), /level/);
});

test('packed sprites decode byte-for-byte like individual KTX2s on all GPU paths', async () => {
  const { readdirSync } = await import('node:fs');
  const { decompress } = await import('fzstd');
  const { packTextures, compressDecoders } = await import('./atlases.mjs');
  const { initial, decor, colors } = await import('../src/textureGroups.ts');
  const { unpack } = await import('../src/uastc.ts');
  const files = readdirSync('assets/Default', { recursive: true }).filter(f => f.endsWith('.png')).sort().map(f => ({
    name: 'Default/' + f.replaceAll('\\', '/').replace(/\.png$/, '.ktx2'),
    data: readFileSync(encodeKtx2('assets/Default/' + f)),
  }));
  const stages = [Object.values(initial), Object.values(decor), colors];
  const frames = packTextures(files, stages);
  const strips = new Map([...new Set([...frames.values()].map(frame => frame.file))].map(file => [file, unpack(readFileSync(file))]));
  assert.ok(strips.size < files.length);
  for (const sheet of strips.values()) assert.ok(sheet.data.length <= 256 * 1024);
  const stageFiles = stages.map(ids => {
    const paths = ids.map(id => frames.get(id + '.ktx2').file);
    assert.equal(new Set(paths).size, 1);
    return paths[0];
  });
  assert.equal(new Set(stageFiles).size, stages.length);
  assert.equal([...frames.values()].filter(f => f.file === stageFiles[0]).length, stages[0].length);
  compressDecoders();
  for (const [target, module] of [
    ['bc7-rgba-unorm', 'bc7'], ['astc-4x4-unorm', 'astc'], ['rgba8unorm', 'rgba8_srgb_v2'],
  ]) {
    const name = 'uastc_' + module + '.wasm';
    const bytes = decompress(new Uint8Array(readFileSync('generated-textures/' + name + '.zst')));
    assert.deepEqual(Buffer.from(bytes), readFileSync('src/vendor/uastc/' + name));
    const decode = await createDecoder(target, bytes.slice().buffer);
    for (const { name, data } of files) {
      const frame = frames.get(name);
      if (!frame) continue; // large or standalone texture
      const { file, y, width, height } = frame;
      const decoded = decode(strips.get(file), [y, width, height]);
      assert.deepEqual(decoded, decode(data), target + ' ' + name);
    }
    for (const frame of [[0, 0, 1], [1, 4, 4], [0, 33, 22], [8, 32, 22], [NaN, 1, 1]]) {
      assert.throws(() => decode(brick, frame), /frame/);
    }
  }
});
