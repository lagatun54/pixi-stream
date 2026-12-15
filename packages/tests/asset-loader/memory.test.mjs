import assert from 'node:assert/strict';
import test from 'node:test';
import { Assets, DOMAdapter, extensions, ExtensionType, ImageSource, Texture } from 'pixi.js';
import { AssetLoader, PixiStream } from '@pixi-stream/asset-loader';

const texture = () => new Texture({ source: new ImageSource({ resource: { width: 1, height: 1 }, width: 1, height: 1 }) });
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function fixture(maxMemoryBytes = 12) {
  const unloaded = [];
  const resources = new Map();
  const adapter = {
    async load(asset) {
      const resource = texture();
      resources.set(asset.id, resource);
      return resource;
    },
    async unload(asset, resource) { unloaded.push(asset.id); resource.destroy(true); },
  };
  const manager = new PixiStream({ maxMemoryBytes, adapter });
  for (const id of ['a', 'b', 'c']) manager.register({ id, src: `${id}.png`, type: 'texture' });
  return { manager, adapter, unloaded, resources };
}

test('memory is accounted once per loaded source and manual unload resets statistics', async () => {
  const { manager, unloaded } = fixture(4);
  await Promise.all([manager.acquire('a'), manager.acquire('a')]);
  assert.deepEqual(manager.getMemoryStats(), { usedBytes: 4, limitBytes: 4, usagePercent: 100, exceeded: false, sourceCount: 1 });
  manager.release('a');
  manager.release('a');
  await manager.collect();
  assert.deepEqual(unloaded, []);
  assert.equal(await manager.unload('a'), true);
  assert.deepEqual(manager.getMemoryStats(), { usedBytes: 0, limitBytes: 4, usagePercent: 0, exceeded: false, sourceCount: 0 });
  const next = await manager.acquire('a');
  assert.equal(next.destroyed, false);
  assert.equal(manager.getMemoryStats().usedBytes, 4);
});

test('resizing the shared budget collects idle preloads and keeps active textures', async () => {
  const { manager, adapter, unloaded } = fixture();
  const other = new AssetLoader(manager.registry, adapter);
  const active = await manager.acquire('a');
  await manager.load('b');
  await manager.load('c');
  const cached = await manager.acquire('b');
  manager.release('b');
  manager.setMemoryLimit(8);
  await tick();
  assert.deepEqual(unloaded, ['c']);
  assert.equal(other.getMemoryStats().limitBytes, 8);
  assert.equal(await other.acquire('b'), cached);
  other.release('b');
  other.setMemoryLimit(0);
  await manager.collect();
  assert.deepEqual(unloaded, ['c', 'b']);
  assert.equal(active.destroyed, false);
  assert.throws(() => manager.setMemoryLimit(-1), RangeError);
  manager.setMemoryLimit(12);
  manager.release('a');
  await tick();
  assert.equal(manager.getResource('a'), active);
});

test('LRU uses the latest acquisition, independent of release order and clock ties', async t => {
  t.mock.method(Date, 'now', () => 123);
  const { manager, resources, unloaded } = fixture();
  for (const id of ['a', 'b', 'c']) await manager.acquire(id);
  manager.release('c');
  manager.release('b');
  manager.release('a');
  await manager.acquire('a');
  manager.release('a');
  const candidates = manager.getUnloadCandidates();
  assert.deepEqual(candidates.map(entry => entry.id), ['b', 'c', 'a']);
  assert.ok(candidates.every(entry => entry.lastUsed === 123 && entry.refCount === 0 && Object.isFrozen(entry)));
  for (const resource of resources.values()) resource.source.resize(2, 1);
  const first = manager.collect();
  assert.equal(manager.collect(), first);
  await first;
  assert.deepEqual(unloaded, ['b', 'c']);
  assert.equal(manager.getMemoryStats().usedBytes, 8);
  assert.equal(manager.get('b').state, 'registered');
  assert.equal(manager.getResource('b'), undefined);
  assert.equal(manager.getMemoryStats().sourceCount, 1);
});

test('a new load automatically evicts an old idle resource and protects pending acquire', async () => {
  const { manager, unloaded } = fixture(4);
  await manager.acquire('a');
  manager.release('a');
  await manager.acquire('b');
  await tick();
  assert.deepEqual(unloaded, ['a']);
  assert.equal(manager.getRefCount('b'), 1);
  assert.equal(manager.getResource('b').destroyed, false);
  assert.equal(manager.getMemoryStats().exceeded, false);
});

test('last release schedules asynchronous cleanup; active resources may exceed the limit', async () => {
  const { manager, unloaded } = fixture(0);
  await Promise.all([manager.acquire('a'), manager.acquire('a')]);
  await manager.collect();
  assert.equal(manager.getMemoryStats().usagePercent, Infinity);
  manager.release('a');
  await tick();
  assert.deepEqual(unloaded, []);
  manager.release('a');
  assert.equal(manager.get('a').state, 'loaded');
  assert.deepEqual(unloaded, []);
  await tick();
  assert.deepEqual(unloaded, ['a']);
  assert.equal(manager.getMemoryStats().usedBytes, 0);
  assert.equal(manager.getMemoryStats().usagePercent, 0);
});

test('acquire before scheduled cleanup removes the resource from candidates', async () => {
  const { manager, unloaded } = fixture(0);
  await manager.acquire('a');
  manager.release('a');
  const acquire = manager.acquire('a');
  await manager.collect();
  const resource = await acquire;
  assert.deepEqual(unloaded, []);
  assert.equal(resource.destroyed, false);
  manager.release('a');
  await manager.collect();
  await tick();
  assert.deepEqual(unloaded, ['a']);
});

test('collection rechecks candidates while unloading; acquire waits for eviction then reloads', async () => {
  const { manager, adapter, resources, unloaded } = fixture(12);
  for (const id of ['a', 'b', 'c']) { await manager.acquire(id); manager.release(id); }
  for (const resource of resources.values()) resource.source.resize(2, 1);
  const gate = deferred();
  const originalUnload = adapter.unload;
  adapter.unload = async (asset, resource) => {
    if (asset.id === 'a') await gate.promise;
    await originalUnload(asset, resource);
  };
  const cleanup = manager.collect();
  await Promise.resolve();
  const old = resources.get('a');
  const reacquiring = manager.acquire('a');
  await manager.acquire('b');
  gate.resolve();
  await cleanup;
  const fresh = await reacquiring;
  await tick();
  assert.notEqual(fresh, old);
  assert.equal(old.destroyed, true);
  assert.equal(fresh.destroyed, false);
  assert.equal(manager.getResource('b').destroyed, false);
  assert.ok(!unloaded.includes('b'));
  assert.equal(manager.getMemoryStats().exceeded, false);
});

test('failed candidate preserves statistics, other candidates are collected and failure can be retried', async () => {
  const { manager, adapter, resources, unloaded } = fixture(8);
  for (const id of ['a', 'b']) { await manager.acquire(id); manager.release(id); }
  for (const resource of resources.values()) resource.source.resize(2, 1);
  const original = adapter.unload;
  adapter.unload = async (asset, resource) => {
    if (asset.id === 'a') throw new Error('temporary failure');
    await original(asset, resource);
  };
  await assert.rejects(manager.collect(), error => error instanceof AggregateError && error.errors[0].message === 'temporary failure');
  assert.deepEqual(unloaded, ['b']);
  assert.equal(manager.get('a').state, 'loaded');
  assert.equal(manager.getMemoryStats().usedBytes, 8);
  adapter.unload = original;
  await manager.unload('a');
  assert.equal(manager.getMemoryStats().usedBytes, 0);
});

test('shared TextureSource is counted once, protected by every alias, and fully invalidated', async () => {
  const { manager, adapter, unloaded } = fixture(4);
  const shared = texture();
  adapter.load = async () => new Texture({ source: shared.source });
  await manager.acquire('a');
  await manager.acquire('b');
  assert.equal(manager.getMemoryStats().sourceCount, 1);
  manager.release('a');
  assert.equal(await manager.unload('a'), false);
  assert.deepEqual(manager.getUnloadCandidates(), []);
  manager.release('b');
  await manager.unload('a');
  assert.deepEqual(unloaded, ['a', 'b']);
  assert.equal(manager.get('a').state, 'registered');
  assert.equal(manager.get('b').state, 'registered');
  assert.equal(manager.getMemoryStats().usedBytes, 0);
});

test('shared registries share accounting and reject conflicting limits', async () => {
  const { manager, adapter } = fixture(4);
  const other = new AssetLoader(manager.registry, adapter);
  await other.acquire('a');
  assert.deepEqual(other.getMemoryStats(), manager.getMemoryStats());
  assert.throws(() => new PixiStream({ registry: manager.registry, adapter, maxMemoryBytes: 8 }), /same memory budget/);
  other.release('a');
  await manager.unload('a');
  assert.equal(other.getMemoryStats().sourceCount, 0);
  for (const limit of [-1, NaN, Infinity, 1.5]) assert.throws(() => new PixiStream({ maxMemoryBytes: limit }), RangeError);
});

test('non-texture assets do not contribute memory; unsupported textures roll back', async () => {
  const { manager, adapter } = fixture(0);
  adapter.load = async () => ({ json: true });
  await manager.load('a');
  await manager.collect();
  assert.equal(manager.getMemoryStats().usedBytes, 0);
  assert.equal(manager.get('a').state, 'loaded');
  const unsupported = texture();
  unsupported.source.autoGenerateMipmaps = true;
  adapter.load = async () => unsupported;
  await assert.rejects(manager.acquire('b'), /Mipmaps/);
  assert.equal(unsupported.destroyed, true);
  assert.equal(manager.get('b').state, 'error');
  assert.equal(manager.getRefCount('b'), 0);
  assert.equal(manager.getMemoryStats().usedBytes, 0);
});

test('default adapter frees real PixiJS loader cache, texture and source before reloading', async t => {
  const originalAdapter = DOMAdapter.get();
  DOMAdapter.set({ ...originalAdapter, getBaseUrl: () => 'https://memory.example/' });
  let loads = 0;
  let gpuUnloads = 0;
  const parser = {
    extension: { type: ExtensionType.LoadParser, name: 'memory-test', priority: 100 },
    test: url => url.endsWith('.memory-test'),
    async load() {
      loads++;
      const resource = texture();
      resource.source.on('unload', () => gpuUnloads++);
      return resource;
    },
    unload: resource => resource.destroy(true),
  };
  extensions.add(parser);
  t.after(() => { Assets.reset(); extensions.remove(parser); DOMAdapter.set(originalAdapter); });
  await Assets.init({ skipDetections: true });
  const manager = new PixiStream({ maxMemoryBytes: 0 });
  const src = 'https://memory.example/test.memory-test';
  manager.register({ id: 'real', src, type: 'texture' });
  const first = await manager.acquire('real');
  const source = first.source;
  assert.equal(Assets.cache.get(src), first);
  manager.release('real');
  await manager.collect();
  assert.equal(Assets.cache.has(src), false);
  assert.equal(first.destroyed, true);
  assert.equal(source.destroyed, true);
  assert.equal(gpuUnloads, 1);
  assert.equal(manager.getMemoryStats().usedBytes, 0);
  const second = await manager.acquire('real');
  assert.notEqual(second, first);
  assert.equal(loads, 2);
  manager.release('real');
  await manager.collect();
});

test('statistics remain readable after destruction while asynchronous unload is settling', async () => {
  const { manager, adapter } = fixture(4);
  await manager.acquire('a');
  manager.release('a');
  const gate = deferred();
  const original = adapter.unload;
  adapter.unload = async (asset, resource) => {
    await original(asset, resource);
    await gate.promise;
  };
  const unloading = manager.unload('a');
  await tick();
  assert.equal(manager.getMemoryStats().usedBytes, 4);
  await manager.acquire('b');
  assert.equal(manager.getMemoryStats().usedBytes, 8);
  gate.resolve();
  await unloading;
  await tick();
  assert.equal(manager.getMemoryStats().usedBytes, 4);
  assert.equal(manager.getResource('b').destroyed, false);
});
