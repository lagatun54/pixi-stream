import assert from 'node:assert/strict';
import test from 'node:test';
import { Texture, TextureSource } from 'pixi.js';
import { TextureBudget } from '@pixi-stream/gpu-texture-budget';
import { BudgetAssetAdapter } from '@pixi-stream/gpu-texture-budget/pixi';
import { PixiStream } from '@pixi-stream/asset-loader';

function fixture() {
  const source = new TextureSource({ width: 64, height: 32, format: 'rgba8unorm' });
  source.uploadMethodId = 'image';
  const texture = new Texture({ source });
  const calls = { load: 0, unload: 0 };
  const adapter = {
    async load() { calls.load++; return texture; },
    async unload() { calls.unload++; },
  };
  const budget = new TextureBudget(8192);
  const manager = new PixiStream({ adapter: new BudgetAssetAdapter(budget, adapter) });
  for (const id of ['brick.png', 'alias-a.png', 'alias-b.png']) {
    manager.register({ id, src: id, type: 'texture' });
  }
  return {
    texture, calls, budget, adapter,
    manager,
  };
}

test('repeated loads share one asset and final release frees its budget entry', async () => {
  const { texture, calls, budget, manager } = fixture();
  const [first, second] = await Promise.all([
    manager.acquire('brick.png'), manager.acquire('brick.png'),
  ]);
  assert.equal(first, texture);
  assert.equal(second, texture);
  assert.equal(calls.load, 1);
  assert.equal(budget.getStatistics().usedBytes, 8192);
  manager.release('brick.png');
  assert.equal(await manager.unload('brick.png'), false);
  assert.equal(budget.getStatistics().usedBytes, 8192);
  manager.release('brick.png');
  assert.equal(await manager.unload('brick.png'), true);
  assert.equal(calls.unload, 1);
  assert.equal(budget.getStatistics().usedBytes, 0);
  assert.throws(() => manager.release('brick.png'), /already zero/);
});

test('loading again after final unload loads and tracks a fresh ownership cycle', async () => {
  const { calls, budget, manager } = fixture();
  await manager.acquire('brick.png');
  manager.release('brick.png');
  await manager.unload('brick.png');
  await manager.acquire('brick.png');
  assert.equal(calls.load, 2);
  assert.equal(budget.getStatistics().usedBytes, 8192);
});

test('a failed unload retains cache and budget so the caller can retry', async () => {
  const { budget, adapter, manager } = fixture();
  let fail = true;
  adapter.unload = async () => {
    if (fail) { fail = false; throw new Error('temporary failure'); }
  };
  await manager.acquire('brick.png');
  manager.release('brick.png');
  await assert.rejects(manager.unload('brick.png'), /temporary failure/);
  assert.equal(budget.getStatistics().usedBytes, 8192);
  assert.equal(manager.getRefCount('brick.png'), 0);
  assert.equal(await manager.unload('brick.png'), true);
  assert.equal(budget.getStatistics().usedBytes, 0);
});

test('registration rejects conflicting texture options', async () => {
  const { manager } = fixture();
  await manager.acquire('brick.png');
  assert.throws(() => manager.register({ id: 'brick.png', src: 'brick.png', type: 'texture', data: { scaleMode: 'nearest' } }), /already registered/);
  manager.release('brick.png');
});

test('two URLs sharing a texture protect active aliases and unload together', async () => {
  const { budget, manager } = fixture();
  await manager.acquire('alias-a.png');
  await manager.acquire('alias-b.png');
  assert.equal(budget.getStatistics().sourceCount, 1);
  manager.release('alias-a.png');
  assert.equal(await manager.unload('alias-a.png'), false);
  assert.equal(budget.getStatistics().usedBytes, 8192);
  manager.release('alias-b.png');
  await manager.unload('alias-b.png');
  assert.equal(budget.getStatistics().usedBytes, 0);
});

test('textures and JSON use one manager; budget tracks only textures and forwards their options', async () => {
  const { manager, adapter, texture, budget } = fixture();
  const calls = [];
  adapter.load = async asset => { calls.push(asset); return asset.type === 'texture' ? texture : { level: 1 }; };
  manager.register({ id: 'level', src: 'level.json', type: 'json' });
  await manager.load('level');
  assert.equal(budget.getStatistics().usedBytes, 0);
  await manager.acquire('brick.png');
  assert.deepEqual(calls[1].data, { format: 'rgba8unorm', mipLevelCount: 1, autoGenerateMipmaps: false });
  manager.release('brick.png');
  assert.equal(budget.getStatistics().usedBytes, 8192);
  await manager.unload('brick.png');
  assert.equal(budget.getStatistics().usedBytes, 0);
  assert.deepEqual(manager.getResource('level'), { level: 1 });
});

test('unsupported texture layouts roll back loading without leaking references or budget', async () => {
  const { manager, texture, budget, calls } = fixture();
  texture.source.autoGenerateMipmaps = true;
  await assert.rejects(manager.acquire('brick.png'), /Mipmaps/);
  assert.equal(manager.getRefCount('brick.png'), 0);
  assert.equal(manager.get('brick.png').state, 'error');
  assert.equal(budget.getStatistics().usedBytes, 0);
  assert.equal(calls.unload, 1);
});

test('aliases of one URL remove all budget tokens after one physical unload', async () => {
  const { manager, budget, calls } = fixture();
  manager.register({ id: 'same-source', src: 'brick.png', type: 'texture' });
  await Promise.all([manager.acquire('brick.png'), manager.acquire('same-source')]);
  assert.equal(budget.getStatistics().usedBytes, 8192);
  manager.release('brick.png');
  assert.equal(await manager.unload('brick.png'), false);
  manager.release('same-source');
  assert.equal(await manager.unload('brick.png'), true);
  assert.equal(calls.unload, 1);
  assert.equal(budget.getStatistics().usedBytes, 0);
});

test('GPU-only eviction preserves cached texture storage and subsequent acquire does not reload', async () => {
  const { manager, adapter, budget, texture, calls } = fixture();
  let gpuUnloads = 0;
  adapter.unloadGpu = async (_asset, resource) => { gpuUnloads++; resource.source.unload(); };
  await manager.acquire('brick.png');
  manager.release('brick.png');
  assert.equal(await manager.unload('brick.png', { target: 'gpu' }), true);
  assert.equal(gpuUnloads, 1);
  assert.equal(calls.unload, 0);
  assert.equal(budget.getStatistics().usedBytes, 8192);
  assert.equal(manager.getResource('brick.png'), texture);
  assert.equal(await manager.acquire('brick.png'), texture);
  assert.equal(calls.load, 1);
  manager.release('brick.png');
  await manager.unload('brick.png');
  assert.equal(calls.unload, 1);
  assert.equal(budget.getStatistics().usedBytes, 0);
});

test('GPU eviction protects distinct textures and URLs sharing a source', async () => {
  const { manager, adapter, texture, budget } = fixture();
  adapter.load = async asset => asset.id === 'alias-b.png' ? new Texture({ source: texture.source }) : texture;
  let gpuUnloads = 0;
  adapter.unloadGpu = async (_asset, resource) => { gpuUnloads++; resource.source.unload(); };
  await manager.acquire('alias-a.png');
  await manager.acquire('alias-b.png');
  manager.release('alias-a.png');
  assert.equal(manager.canUnload('alias-a.png', { target: 'gpu' }), false);
  assert.equal(await manager.unload('alias-a.png', { target: 'gpu' }), false);
  assert.equal(gpuUnloads, 0);
  manager.release('alias-b.png');
  assert.equal(await manager.unload('alias-a.png', { target: 'gpu' }), true);
  assert.equal(gpuUnloads, 1);
  assert.equal(budget.getStatistics().usedBytes, 8192);
  assert.equal(manager.get('alias-a.png').state, 'loaded');
  assert.equal(manager.get('alias-b.png').state, 'loaded');
});
