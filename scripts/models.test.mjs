import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanAssets, prepareAssets } from './game-assets.mjs';
import { studioRequest } from './studio.mjs';
import { fetchGroup } from '../src/addressables.ts';

const path = 'Models/crystal.glb';
test('GLB files stay standalone in both builds and remote catalogs', async t => {
  const url = 'https://cdn.example/extras/catalog.json';
  const file = { path, url: 'a'.repeat(32) + '.glb', bytes: 0 };
  let mode;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ version: 1, mode, group: 'extras', files: [file] }));
  for (mode of ['png-mp3', 'ktx2-flac']) {
    const defaults = { atlases: {}, sounds: {} };
    const sources = scanAssets(mode, undefined, defaults).filter(s => s.name === path);
    assert.equal(sources.length, 1);
    const { entries, frames } = prepareAssets(sources, console.warn, defaults);
    assert.deepEqual(entries, [{ name: path, file: 'assets/' + path, group: 'extras', bytes: 0 }]);
    assert.equal(frames.size, 0);
    const remote = { url, mode, group: 'extras' };
    assert.equal((await fetchGroup(remote))[0].path, path);
    file.url += '#0,1,1';
    await assert.rejects(fetchGroup(remote), /Invalid catalog/);
    file.url = file.url.split('#')[0];
  }
  assert.ok(studioRequest({ action: 'list' }).models.some(m => m.path === path));
});

test('model import rejects damaged or external GLB and never overwrites', async t => {
  const { importModel } = await import('./models.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'models-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const data = readFileSync('assets/' + path);
  const external = Buffer.from(data);
  external.write('"uri" ', external.indexOf('"name"'));
  for (const bad of [data.subarray(0, 15), external]) assert.throws(() => importModel('a.glb', bad, dir));
  assert.throws(() => importModel('../a.glb', data, dir));
  assert.deepEqual(readdirSync(dir), []);
  importModel('a.glb', data, dir);
  assert.throws(() => importModel('a.glb', data, dir));
  assert.deepEqual(readFileSync(join(dir, 'a.glb')), data);
});

test('model acquisitions share a prefab until the final release', async () => {
  const { createModelStream } = await import('../src/models.ts');
  let loads = 0, unloads = 0;
  const stream = createModelStream([{ path, url: '/crystal.glb' }], {
    async load() { loads++; return {}; },
    async unload() { unloads++; },
  });
  assert.equal(loads, 0);
  const [a, b] = await Promise.all([stream.acquire(path), stream.acquire(path)]);
  assert.equal(a, b);
  assert.equal(loads, 1);
  stream.release(path);
  assert.equal(stream.canUnload(path), false);
  stream.release(path);
  await stream.unload(path);
  assert.equal(unloads, 1);
});

test('Studio converts OBJ, FBX and glTF with sidecars to binary models', async () => {
  const { convertModel } = await import('./models.mjs');
  const obj = Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
  const data = readFileSync('assets/' + path);
  const end = 20 + data.readUInt32LE(12);
  const json = JSON.parse(data.subarray(20, end));
  json.buffers[0].uri = 'mesh.bin';
  const gltf = Buffer.from(JSON.stringify(json));
  await assert.rejects(convertModel('a.gltf', gltf, new Map()));
  for (const [name, input] of [['a.obj', obj], ['a.fbx', readFileSync('scripts/fixtures/triangle.fbx')], ['a.gltf', gltf]]) {
    const glb = await convertModel(name, input, new Map([['mesh.bin', data.subarray(end + 8)]]));
    assert.equal(glb.toString('ascii', 0, 4), 'glTF');
    assert.ok(JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12))).meshes.length);
  }
});

test('Meshopt preview matches both builds and keeps original GLB intact', async () => {
  const { validateSettings } = await import('./asset-settings.mjs');
  const settings = { atlases: {}, sounds: {}, models: { [path]: { level: 50 } } };
  const options = settings.models[path];
  for (const level of [-1, 101, 12.5, '14']) {
    assert.throws(() => validateSettings({ ...settings, models: { [path]: { ...options, level } } }));
  }
  const original = readFileSync('assets/' + path);
  const preview = studioRequest({ action: 'model', settings, model: path });
  const result = readFileSync(preview.file);
  assert.equal(preview.after, result.length);
  assert.equal(preview.before, original.length);
  assert.ok(result.includes('EXT_meshopt_compression'));
  for (const mode of ['png-mp3', 'ktx2-flac']) {
    const models = scanAssets(mode, undefined, settings).filter(s => s.name === path);
    assert.equal(prepareAssets(models, console.warn, settings).entries[0].file, preview.file);
  }
  options.level = 0;
  assert.equal(studioRequest({ action: 'model', settings, model: path }).file, 'assets/' + path);
  assert.deepEqual(readFileSync('assets/' + path), original);
});

test('high compression preserves crystal facets and reports the actual GLB counts', async () => {
  const { readGlb } = await import('./models.mjs');
  const settings = { atlases: {}, sounds: {}, models: { [path]: { level: 0 } } };
  let previous;
  for (const level of [0, 50, 90, 100]) {
    settings.models[path].level = level;
    const preview = studioRequest({ action: 'model', settings, model: path });
    const { json } = readGlb(readFileSync(preview.file));
    const primitive = json.meshes[0].primitives[0];
    const count = json.accessors[primitive.indices ?? primitive.attributes.POSITION].count / 3;
    assert.equal(preview.trianglesBefore, 32);
    assert.equal(preview.trianglesAfter, count);
    assert.equal(preview.meshopt, !!json.extensionsUsed?.includes('EXT_meshopt_compression'));
    assert.equal(count, 32);
    const position = json.accessors[primitive.attributes.POSITION];
    const scale = json.nodes.find(node => node.mesh === 0).scale ?? [1, 1, 1];
    for (const [axis, extent] of [1.7, 2.55, 1.7].entries()) {
      const actual = (position.max[axis] - position.min[axis]) * scale[axis];
      assert.ok(Math.abs(actual - extent) < extent * 0.01, `level ${level}, axis ${axis}: ${actual}`);
    }
    if (previous) {
      assert.ok(preview.after <= previous.after);
      assert.ok(count <= previous.trianglesAfter);
    }
    previous = preview;
  }
});

test('compression preserves a tiny triangle beside a large mesh', async t => {
  const { compressModel, convertModel, readGlb, writeGlb } = await import('./models.mjs');
  const { MeshoptDecoder } = await import('meshoptimizer/decoder');
  const dir = mkdtempSync(join(tmpdir(), 'fine-detail-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const original = join(dir, 'detail.glb');
  const obj = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0.5 0.5 0\nv 0.5001 0.5 0\nv 0.5 0.5001 0\nf 1 2 3\nf 4 5 6\n';
  const source = readGlb(await convertModel('detail.obj', Buffer.from(obj), new Map()));
  // Leave room for Meshopt metadata so this exercises the full-precision retry.
  source.json.asset.generator = 'Fixture '.repeat(100);
  writeFileSync(original, writeGlb(source.json, [source.bin], source.bin.length));
  const { json, bin } = readGlb(readFileSync(compressModel(original, { level: 100 })));
  const primitive = json.meshes[0].primitives[0];
  const position = json.accessors[primitive.attributes.POSITION];
  assert.equal(position.count, 6);
  const view = json.bufferViews[position.bufferView];
  const packed = view.extensions.EXT_meshopt_compression;
  const start = packed.byteOffset ?? 0;
  const data = await MeshoptDecoder.decodeGltfBufferAsync(packed.count, packed.byteStride,
    bin.subarray(start, start + packed.byteLength), packed.mode, packed.filter);
  assert.equal(position.componentType, 5126);
  const points = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4);
  assert.ok(points.includes(Math.fround(0.5001)));
  assert.equal(new Set(points.values()).size, 4);
});

test('high compression simplifies a dense grid while retaining its open border', async t => {
  const { compressModel, convertModel, readGlb } = await import('./models.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'grid-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const original = join(dir, 'grid.glb');
  const lines = [];
  for (let y = 0; y <= 8; y++) {
    for (let x = 0; x <= 8; x++) {
      lines.push(`v ${x} ${y} 0`);
      if (x && y) {
        const i = y * 9 + x + 1;
        lines.push(`f ${i - 10} ${i - 9} ${i}`, `f ${i - 10} ${i} ${i - 1}`);
      }
    }
  }
  writeFileSync(original, await convertModel('grid.obj', Buffer.from(lines.join('\n')), new Map()));
  const { json, bin } = readGlb(readFileSync(compressModel(original, { level: 100 })));
  const primitive = json.meshes[0].primitives[0];
  assert.ok(json.accessors[primitive.indices].count < 128 * 3);
  const position = json.accessors[primitive.attributes.POSITION];
  const view = json.bufferViews[position.bufferView];
  const boundary = new Set();
  for (let i = 0; i < position.count; i++) {
    const offset = (view.byteOffset ?? 0) + i * view.byteStride;
    const x = Math.round(bin.readUInt16LE(offset) * 8 / position.max[0]);
    const y = Math.round(bin.readUInt16LE(offset + 2) * 8 / position.max[1]);
    if (x === 0 || x === 8 || y === 0 || y === 8) boundary.add(`${x},${y}`);
  }
  assert.equal(boundary.size, 32);
});

test('Studio and both builds keep the original when packing a tiny mesh costs more', async () => {
  const { convertModel } = await import('./models.mjs');
  const data = await convertModel('one.obj', Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'), new Map());
  const cwd = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'tiny-model-'));
  try {
    process.chdir(dir);
    mkdirSync('assets/Models', { recursive: true });
    const model = 'Models/one.glb';
    writeFileSync('assets/' + model, data);
    const settings = { atlases: {}, sounds: {}, models: { [model]: { level: 90 } } };
    const preview = studioRequest({ action: 'model', settings, model });
    assert.equal(preview.after, data.length);
    assert.equal(preview.file, 'assets/' + model);
    assert.equal(preview.trianglesAfter, 1);
    for (const mode of ['ktx2-flac', 'png-mp3']) {
      const sources = scanAssets(mode, undefined, settings);
      assert.equal(prepareAssets(sources, console.warn, settings).entries[0].file, preview.file);
    }
  } finally {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('saved model compression reaches hashed Addressables objects', async () => {
  const { buildGroups } = await import('./addressables.mjs');
  const { saveSettings, loadSettings } = await import('./asset-settings.mjs');
  const cwd = process.cwd();
  const data = readFileSync('assets/' + path);
  const dir = mkdtempSync(join(tmpdir(), 'compressed-models-'));
  try {
    process.chdir(dir);
    mkdirSync('assets/Models', { recursive: true });
    writeFileSync('assets/' + path, data);
    const settings = { atlases: {}, sounds: {}, models: { [path]: { level: 80 } } };
    saveSettings(settings);
    assert.deepEqual(loadSettings().models[path], settings.models[path]);
    const preview = studioRequest({ action: 'model', settings, model: path });
    for (const mode of ['ktx2-flac', 'png-mp3']) {
      const [bundle] = buildGroups(mode, ['extras']);
      const [file] = JSON.parse(bundle.catalogData).files;
      assert.match(file.url, /^[0-9a-f]{32}\.glb$/);
      assert.equal(file.path, path);
      assert.equal(file.fileBytes, preview.after);
      assert.deepEqual(readFileSync(join(bundle.dir, file.url)), readFileSync(preview.file));
    }
  } finally {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('one compression slider preserves topology targets through level 50', async () => {
  const { modelPreset } = await import('../studio/model-defaults.js');
  assert.equal(modelPreset(0).compression, 'none');
  for (let level = 1; level <= 100; level++) {
    const preset = modelPreset(level);
    assert.ok(preset.precision >= 10 && preset.precision <= 16);
    assert.equal(preset.triangles === 100, level <= 50);
    assert.ok(preset.triangles <= modelPreset(level - 1).triangles);
  }
  assert.equal(modelPreset(100).triangles, 10);
});

test('model slider compresses embedded textures and preserves alpha', async t => {
  const { default: sharp } = await import('sharp');
  const { convertModel, compressModel } = await import('./models.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'pixi-glb-image-'));
  const original = join(dir, 'sample.glb');
  try {
    const pixels = Buffer.alloc(128 * 128 * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = i / 4 % 128 * 2;
      pixels[i + 1] = Math.floor(i / 512) * 2;
      pixels[i + 2] = Math.round(100 + 80 * Math.cos(i / 31));
      pixels[i + 3] = i < pixels.length / 2 ? 80 : 255;
    }
    const image = await sharp(pixels, { raw: { width: 128, height: 128, channels: 4 } }).png().toBuffer();
    const obj = Buffer.from('mtllib a.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nusemtl A\nf 1/1 2/2 3/3\n');
    const data = await convertModel('a.obj', obj, new Map([
      ['a.mtl', Buffer.from('newmtl A\nmap_Kd sample.png\n')], ['sample.png', image],
    ]));
    writeFileSync(original, data);
    assert.equal(compressModel(original, { level: 0 }), original);
    const packed = readFileSync(compressModel(original, { level: 50 }));
    const end = 20 + packed.readUInt32LE(12);
    const json = JSON.parse(packed.subarray(20, end));
    assert.equal(json.images[0].mimeType, 'image/webp');
    assert.equal(json.textures[0].extensions.EXT_texture_webp.source, 0);
    const view = json.bufferViews[json.images[0].bufferView];
    const start = end + 8 + (view.byteOffset ?? 0);
    assert.ok(view.byteLength < image.length);
    const { textureBytes } = await import('./models.mjs');
    assert.equal(textureBytes(data), image.length);
    assert.equal(textureBytes(packed), view.byteLength);
    const alpha = await sharp(packed.subarray(start, start + view.byteLength)).extractChannel('alpha').raw().toBuffer();
    assert.deepEqual(alpha, pixels.filter((_, i) => i % 4 === 3));

    const { readGlb } = await import('./models.mjs');
    const strong = readGlb(readFileSync(compressModel(original, { level: 90 })));
    assert.ok(strong.json.meshes[0].primitives[0].attributes.TEXCOORD_0 !== undefined);
    const imageView = strong.json.bufferViews[strong.json.images[0].bufferView];
    const offset = imageView.byteOffset ?? 0;
    const texture = strong.bin.subarray(offset, offset + imageView.byteLength);
    const metadata = await sharp(texture).metadata();
    assert.deepEqual([metadata.width, metadata.height, metadata.hasAlpha], [128, 128, true]);

    // Exercise the real Meshopt decoder and Pixi's selection of the WebP image.
    const { MeshoptDecoder } = await import('meshoptimizer/decoder');
    // Bun cannot start the decoder's browser blob workers. Decode on this thread.
    t.mock.method(MeshoptDecoder, 'useWorkers', () => {});
    const { loadGlb, Model3D } = await import('@pixi/3d');
    const { Texture } = await import('pixi.js');
    const source = await loadGlb.load('data:model/gltf-binary;base64,' + packed.toString('base64'), {}, {
      parsers: [],
      async load({ src }) {
        const response = await fetch(src);
        assert.equal(response.headers.get('content-type'), 'image/webp');
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), packed.subarray(start, start + view.byteLength));
        return Texture.WHITE;
      },
    });
    const model = new Model3D({ source });
    assert.ok(model.getLocalBounds().width > 0.99);
    model.destroy({ children: true });
    source.destroy();
    assert.deepEqual(readFileSync(original), data);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Brick Quest skips an absent crystal and releases a failed scene attachment', async () => {
  const { loadCrystal } = await import('../src/crystal.ts');
  const { createModelStream } = await import('../src/models.ts');
  const missing = createModelStream([]);
  await loadCrystal(missing, () => assert.fail());
  const stream = createModelStream([{ path, url: '/crystal.glb' }], {
    async load() { return {}; },
    async unload() {},
  });
  await assert.rejects(loadCrystal(stream, () => { throw new Error('scene'); }), /scene/);
  assert.equal(stream.getRefCount(path), 0);
});

test('crystals share a source, remove the selected instance and reload after unloading', async () => {
  const { createModelStream } = await import('../src/models.ts');
  const { createCrystals } = await import('../src/crystal.ts');
  let loads = 0, unloads = 0;
  const stream = createModelStream([{ path, url: '/crystal.glb' }], {
    async load() { loads++; return {}; },
    async unload() { unloads++; },
  });
  const removed = [];
  const crystals = createCrystals(stream, (_, slot) => () => removed.push(slot));
  for (let i = 0; i < 4; i++) await crystals.add();
  assert.equal(stream.getRefCount(path), 3);
  assert.equal(loads, 1);
  crystals.select(1);
  crystals.remove();
  assert.deepEqual(removed, [1]);
  assert.equal(stream.getRefCount(path), 2);
  await crystals.add();
  assert.equal(crystals.selected, 1);
  await crystals.unload();
  assert.equal(unloads, 1);
  assert.equal(stream.getRefCount(path), 0);
  assert.equal(crystals.count, 0);
  await crystals.add();
  crystals.remove();
  await crystals.add();
  assert.equal(loads, 2);
  assert.equal(stream.getRefCount(path), 1);
});

test('hero jumps reach each crystal and count only new contacts', async () => {
  const { crystalContact } = await import('../src/crystal.ts');
  for (const [slot, x, platform] of [[0, 580, 340], [1, 390, 423], [2, 710, 340]]) {
    const entered = crystalContact(slot);
    assert.equal(entered(x, platform), false);
    assert.equal(entered(x + 120, platform - 130), false);
    assert.equal(entered(x, platform - 130), true);
    assert.equal(entered(x, platform - 131), false);
    assert.equal(entered(x, platform), false);
    assert.equal(entered(x, platform - 130), true);
  }
});
