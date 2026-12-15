import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferImageSource, DOMAdapter, Texture } from 'pixi.js';
import { PixiStream } from '@pixi-stream/asset-loader';
import { textureLoader } from '@pixi-stream/gpu-texture-budget/texture-loader';

test('texture-only adapter retries, isolates atlas frames and evicts unused textures', async t => {
  const adapter = DOMAdapter.get();
  DOMAdapter.set({ ...adapter, getBaseUrl: () => 'https://game.example/' });
  let calls = 0;
  textureLoader.parsers.push({
    id: 'frames',
    test: url => url.includes('.ktx2#'),
    async load() {
      if (++calls === 1) throw new Error('read failed');
      return new Texture({ source: new BufferImageSource({
        resource: new Uint8Array(64), width: 4, height: 4, format: 'rgba8unorm',
      }) });
    },
    unload(texture) { texture.destroy(true); },
  });
  t.after(() => {
    textureLoader.reset();
    textureLoader.parsers.length = 0;
    DOMAdapter.set(adapter);
  });

  const manager = new PixiStream({ maxMemoryBytes: 128 });
  for (const [id, y] of [['one', 0], ['two', 4]]) {
    manager.register({ id, type: 'texture', src: 'atlas.ktx2#' + y + ',4,4' });
  }
  await assert.rejects(manager.load('one'), /read failed/);
  const [a, again, b] = await Promise.all([manager.load('one'), manager.load('one'), manager.acquire('two')]);
  assert.equal(a, again);
  assert.notEqual(a, b);
  assert.equal(calls, 3);
  assert.equal(manager.getMemoryStats().usedBytes, 128);
  assert.equal(await manager.unload('one'), true);
  assert.equal(a.destroyed, true);
  assert.equal(b.destroyed, false);
  assert.notEqual(await manager.load('one'), a);
  assert.equal(calls, 4);
  manager.release('two');
  await manager.unload('two');
  await manager.unload('one');
  assert.equal(manager.getMemoryStats().usedBytes, 0);
  assert.equal(Object.keys(textureLoader.promiseCache).length, 0);
});
