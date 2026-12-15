import assert from 'node:assert/strict';
import test from 'node:test';
import { Assets, DOMAdapter } from 'pixi.js';
import { PixiStream } from '@pixi-stream/asset-loader';

test('Pixi KTX loads once, counts all compressed levels and evicts on last release', async t => {
  const original = DOMAdapter.get();
  const gl = {
    getContextAttributes: () => ({ stencil: true }),
    getExtension: id => id === 'WEBGL_compressed_texture_s3tc' ? {} : null,
  };
  DOMAdapter.set({ ...original, getBaseUrl: () => 'https://test.example/',
    getWebGLRenderingContext: () => ({}), getNavigator: () => ({}),
    createCanvas: () => ({ getContext: () => gl }) });
  t.after(() => { Assets.reset(); DOMAdapter.set(original); });
  await Assets.init({ skipDetections: true });
  // KTX 1, BC1 RGBA. Both 4×4 and 2×2 occupy a full 8-byte block.
  const bytes = Buffer.alloc(64 + 2 * (4 + 8));
  bytes.set([171, 75, 84, 88, 32, 49, 49, 187, 13, 10, 26, 10]);
  [0x04030201, 0, 1, 0, 0x83f1, 0x1908, 4, 4, 0, 0, 1, 2, 0].forEach(
    (field, index) => bytes.writeUInt32LE(field, 12 + index * 4));
  bytes.writeUInt32LE(8, 64);
  bytes.writeUInt32LE(8, 76);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(bytes));
  const manager = new PixiStream({ maxMemoryBytes: 16 });
  manager.register({ id: 'brick', src: 'https://test.example/brick.ktx', type: 'texture' });
  const [texture, acquired] = await Promise.all([manager.load('brick'), manager.acquire('brick')]);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(acquired, texture);
  assert.equal(texture.source.format, 'bc1-rgba-unorm');
  assert.equal(manager.getMemoryStats().usedBytes, 16);
  assert.equal(manager.getAssetInfo('brick').estimatedBytes, 16);
  manager.setMemoryLimit(15);
  await manager.collect();
  assert.equal(texture.destroyed, false);
  manager.release('brick');
  await manager.collect();
  assert.equal(texture.destroyed, true);
  assert.equal(manager.getMemoryStats().usedBytes, 0);

  // A 4×6 BC1 image has two complete blocks and must upload as 4×8.
  bytes.writeUInt32LE(6, 40);
  bytes.writeUInt32LE(1, 56);
  bytes.writeUInt32LE(16, 64);
  const padded = await manager.acquire('brick');
  assert.equal(padded.height, 6);
  assert.equal(padded.source.pixelHeight, 8);
  assert.equal(padded.uvs.y2, 0.75);
  manager.release('brick');
  await manager.collect();
});
