import assert from 'node:assert/strict';
import test from 'node:test';
import { Assets, DOMAdapter } from 'pixi.js';
import { AssetRegistry } from '@pixi-stream/asset-registry';
import { ReferenceCounter } from '@pixi-stream/reference-counting';
import { AssetLoader, PixiStream } from '@pixi-stream/asset-loader';

const asset = { id: 'level-1', src: '/assets/level-1.png', type: 'texture' };

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fixture() {
  const gate = deferred();
  const calls = [];
  const adapter = { load: descriptor => { calls.push(descriptor); return gate.promise; }, unload: async () => {} };
  const manager = new PixiStream({ adapter });
  manager.register(asset);
  return { manager, gate, calls, adapter };
}

test('registration is lazy; load shares a Promise and caches without taking ownership', async () => {
  const { manager, gate, calls } = fixture();
  assert.equal(calls.length, 0);
  assert.equal(manager.get(asset.id).state, 'registered');
  const first = manager.load(asset.id);
  const second = manager.load(asset.id);
  assert.equal(first, second);
  assert.equal(manager.get(asset.id).state, 'loading');
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].src, asset.src);
  const resource = {};
  gate.resolve(resource);
  assert.equal(await first, resource);
  assert.equal(manager.get(asset.id).state, 'loaded');
  assert.equal(manager.getRefCount(asset.id), 0);
  assert.equal(manager.load(asset.id), first);
  assert.equal(await manager.load(asset.id), resource);
  assert.equal(calls.length, 1);
  assert.equal(manager.canUnload(asset.id), true);
});

test('concurrent successful acquisitions create one reference each and release preserves cache', async () => {
  const { manager, gate, calls } = fixture();
  const requests = Array.from({ length: 20 }, () => manager.acquire(asset.id));
  assert.equal(manager.getRefCount(asset.id), 0);
  assert.equal(manager.canUnload(asset.id), false);
  assert.throws(() => manager.release(asset.id), /already zero/);
  const resource = {};
  gate.resolve(resource);
  const results = await Promise.all(requests);
  assert.ok(results.every(result => result === resource));
  assert.equal(calls.length, 1);
  assert.equal(manager.getRefCount(asset.id), 20);
  for (let i = 0; i < 20; i++) manager.release(asset.id);
  assert.throws(() => manager.release(asset.id), /already zero/);
  assert.equal(manager.canUnload(asset.id), true);
  assert.equal(await manager.acquire(asset.id), resource);
  assert.equal(manager.getRefCount(asset.id), 1);
  assert.equal(calls.length, 1);
  manager.release(asset.id);
});

test('one shared failure rejects every consumer without references and next request retries', async () => {
  const { manager, gate, calls, adapter } = fixture();
  const failure = new Error('network failure');
  const requests = [manager.acquire(asset.id), manager.acquire(asset.id), manager.load(asset.id)];
  const completion = Promise.allSettled(requests);
  gate.reject(failure);
  const results = await completion;
  assert.ok(results.every(result => result.status === 'rejected' && result.reason === failure));
  assert.equal(calls.length, 1);
  assert.equal(manager.get(asset.id).state, 'error');
  assert.equal(manager.getRefCount(asset.id), 0);
  assert.equal(manager.canUnload(asset.id), false);
  const retry = deferred();
  adapter.load = descriptor => { calls.push(descriptor); return retry.promise; };
  const first = manager.acquire(asset.id);
  const second = manager.acquire(asset.id);
  assert.equal(manager.get(asset.id).state, 'loading');
  retry.resolve('recovered');
  assert.deepEqual(await Promise.all([first, second]), ['recovered', 'recovered']);
  assert.equal(calls.length, 2);
  assert.equal(manager.getRefCount(asset.id), 2);
  manager.release(asset.id);
  manager.release(asset.id);
});

test('synchronous adapter errors reject and can be retried', async () => {
  const adapter = { load() { throw new Error('sync failure'); } };
  const manager = new PixiStream({ adapter });
  manager.register(asset);
  await assert.rejects(manager.acquire(asset.id), /sync failure/);
  assert.equal(manager.get(asset.id).state, 'error');
  assert.equal(manager.getRefCount(asset.id), 0);
  adapter.load = async () => 42;
  assert.equal(await manager.acquire(asset.id), 42);
  manager.release(asset.id);
});

test('unknown IDs reject without starting I/O', async () => {
  const { manager, calls } = fixture();
  await assert.rejects(manager.load('missing'), /not registered/);
  await assert.rejects(manager.acquire('missing'), /not registered/);
  assert.throws(() => manager.release('missing'), /not registered/);
  assert.equal(calls.length, 0);
});

test('loading and pending acquire continuations prevent direct registry removal', async () => {
  const { manager, gate } = fixture();
  const loading = manager.load(asset.id);
  // This continuation runs before acquire resumes, when loading has already completed.
  const removalCheck = loading.then(() => {
    assert.equal(manager.get(asset.id).state, 'loaded');
    assert.equal(manager.getRefCount(asset.id), 0);
    assert.equal(manager.canUnload(asset.id), false);
    assert.throws(() => manager.registry.unregister(asset.id), /loading or acquiring/);
  });
  const acquiring = manager.acquire(asset.id);
  assert.throws(() => manager.unregister(asset.id), /loading or acquiring/);
  gate.resolve({});
  await Promise.all([removalCheck, acquiring]);
  assert.throws(() => manager.registry.unregister(asset.id), /active references/);
  manager.release(asset.id);
  assert.throws(() => manager.unregister(asset.id), /must be unloaded/);
  await manager.unload(asset.id);
  assert.equal(manager.unregister(asset.id), true);
});

test('a failed load allows removal and re-registration does not return stale cache', async () => {
  const { manager, gate, adapter } = fixture();
  const loading = manager.load(asset.id);
  gate.reject(new Error('failure'));
  await assert.rejects(loading);
  assert.equal(manager.unregister(asset.id), true);
  manager.register(asset);
  adapter.load = async () => 'first';
  assert.equal(await manager.load(asset.id), 'first');
  await manager.unload(asset.id);
  assert.equal(manager.unregister(asset.id), true);
  manager.register({ ...asset, src: '/replacement.png' });
  adapter.load = async descriptor => descriptor.src;
  assert.equal(await manager.acquire(asset.id), '/replacement.png');
  manager.release(asset.id);
});

test('loaders sharing a registry reuse I/O and existing reference counts', async () => {
  const { manager, gate, calls, adapter } = fixture();
  const other = new AssetLoader(manager.registry, adapter);
  const references = new ReferenceCounter(manager.registry);
  references.acquire(asset.id);
  const first = manager.acquire(asset.id);
  const second = other.acquire(asset.id);
  references.release(asset.id);
  assert.equal(manager.getRefCount(asset.id), 0);
  assert.throws(() => other.release(asset.id), /already zero/);
  assert.equal(other.load(asset.id), manager.load(asset.id));
  gate.resolve('shared');
  assert.deepEqual(await Promise.all([first, second]), ['shared', 'shared']);
  assert.equal(calls.length, 1);
  assert.equal(references.getRefCount(asset.id), 2);
  other.release(asset.id);
  manager.release(asset.id);
  assert.throws(() => new AssetLoader(manager.registry, { load: async () => {} }), /same asset adapter/);
});

test('independent asset IDs load and fail independently, and falsy resources are cached', async () => {
  const registry = new AssetRegistry();
  const calls = [];
  const manager = new PixiStream({ registry, adapter: { load: async descriptor => {
    calls.push(descriptor.id);
    if (descriptor.id === 'bad') throw new Error('bad asset');
    return undefined;
  } } });
  manager.register(asset);
  manager.register({ ...asset, id: 'bad' });
  const results = await Promise.allSettled([manager.acquire(asset.id), manager.acquire('bad')]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].status, 'rejected');
  assert.equal(await manager.load(asset.id), undefined);
  assert.deepEqual(calls, [asset.id, 'bad']);
  assert.equal(manager.getRefCount(asset.id), 1);
  assert.equal(manager.getRefCount('bad'), 0);
  manager.release(asset.id);
});

test('default adapter calls PixiJS Assets.load with the registered source only on demand', async t => {
  const resource = {};
  const calls = [];
  t.mock.method(Assets, 'load', async request => { calls.push(request); return resource; });
  const manager = new PixiStream();
  manager.register(asset);
  assert.deepEqual(calls, []);
  assert.equal(await manager.acquire(asset.id), resource);
  assert.equal(await manager.acquire(asset.id), resource);
  assert.deepEqual(calls, [{ src: asset.src }]);
  manager.release(asset.id);
  manager.release(asset.id);
});

test('real PixiJS JSON loading retries a fetch failure and caches the successful resource', async t => {
  const originalAdapter = DOMAdapter.get();
  let requests = 0;
  DOMAdapter.set({
    ...originalAdapter,
    getBaseUrl: () => 'https://assets.example/',
    fetch: async () => {
      requests++;
      if (requests === 1) throw new Error('temporary fetch failure');
      return new Response('{"level":1}', { headers: { 'Content-Type': 'application/json' } });
    },
  });
  t.after(() => { Assets.reset(); DOMAdapter.set(originalAdapter); });
  await Assets.init({ skipDetections: true });
  const manager = new PixiStream();
  manager.register({ id: 'config', src: 'https://assets.example/level.json', type: 'json' });
  assert.equal(requests, 0);
  await assert.rejects(manager.acquire('config'), /temporary fetch failure/);
  assert.equal(manager.get('config').state, 'error');
  assert.equal(manager.getRefCount('config'), 0);
  const [first, second] = await Promise.all([manager.acquire('config'), manager.acquire('config')]);
  assert.deepEqual(first, { level: 1 });
  assert.equal(first, second);
  assert.equal(await manager.load('config'), first);
  assert.equal(requests, 2);
  assert.equal(manager.getRefCount('config'), 2);
  manager.release('config');
  manager.release('config');
});

test('unload refuses pending or active owners, shares I/O and permits loading again', async () => {
  const { manager, gate, adapter, calls } = fixture();
  const acquiring = manager.acquire(asset.id);
  assert.equal(await manager.unload(asset.id), false);
  gate.resolve('old');
  await acquiring;
  assert.equal(await manager.unload(asset.id), false);
  assert.equal(manager.getResource(asset.id), 'old');
  manager.release(asset.id);
  const closing = deferred();
  let unloads = 0;
  adapter.unload = async () => { unloads++; await closing.promise; };
  const first = manager.unload(asset.id);
  assert.equal(manager.unload(asset.id), first);
  assert.throws(() => manager.unregister(asset.id), /unloading/);
  adapter.load = async descriptor => { calls.push(descriptor); return 'new'; };
  const next = manager.acquire(asset.id);
  await Promise.resolve();
  assert.equal(calls.length, 1);
  closing.resolve();
  assert.equal(await first, true);
  assert.equal(await next, 'new');
  assert.equal(unloads, 1);
  assert.equal(calls.length, 2);
  assert.equal(manager.getRefCount(asset.id), 1);
  manager.release(asset.id);
});

test('unload failure preserves cache; a waiting acquire fails without adding a reference', async () => {
  const { manager, gate, adapter } = fixture();
  gate.resolve('cached');
  await manager.load(asset.id);
  const closing = deferred();
  adapter.unload = () => closing.promise;
  const unload = manager.unload(asset.id);
  const acquire = manager.acquire(asset.id);
  const completion = Promise.allSettled([unload, acquire]);
  closing.reject(new Error('unload failure'));
  assert.ok((await completion).every(result => result.status === 'rejected'));
  assert.equal(manager.getResource(asset.id), 'cached');
  assert.equal(manager.getRefCount(asset.id), 0);
  assert.equal(manager.get(asset.id).state, 'loaded');
  adapter.unload = async () => {};
  assert.equal(await manager.unload(asset.id), true);
  assert.equal(manager.getResource(asset.id), undefined);
  assert.equal(manager.get(asset.id).state, 'registered');
});

test('unloading a source protects every alias and invalidates idle aliases together', async () => {
  const { manager, gate, adapter } = fixture();
  manager.register({ ...asset, id: 'alias' });
  gate.resolve('shared');
  await manager.load(asset.id);
  await manager.acquire('alias');
  assert.equal(manager.canUnload(asset.id), false);
  assert.equal(await manager.unload(asset.id), false);
  manager.release('alias');
  const closing = deferred();
  let unloads = 0;
  adapter.unload = () => { unloads++; return closing.promise; };
  const first = manager.unload(asset.id);
  assert.equal(manager.unload('alias'), first);
  assert.throws(() => manager.unregister('alias'), /unloading/);
  closing.resolve();
  await first;
  assert.equal(unloads, 1);
  assert.equal(manager.get(asset.id).state, 'registered');
  assert.equal(manager.get('alias').state, 'registered');
  assert.equal(manager.getResource('alias'), undefined);
});

test('same source cannot silently reuse incompatible options under another ID', async () => {
  const { manager, gate } = fixture();
  manager.register({ ...asset, id: 'alias', data: { scaleMode: 'nearest' } });
  const loading = manager.load(asset.id);
  await assert.rejects(manager.acquire('alias'), /different options/);
  assert.equal(manager.getRefCount('alias'), 0);
  gate.resolve('shared');
  await loading;
  await assert.rejects(manager.load('alias'), /different options/);
});

test('parser options are forwarded to PixiJS Assets', async t => {
  const calls = [];
  t.mock.method(Assets, 'load', async request => { calls.push(request); return {}; });
  const manager = new PixiStream();
  manager.register({ ...asset, data: { scaleMode: 'nearest' } });
  await manager.load(asset.id);
  assert.deepEqual(calls, [{ src: asset.src, data: { scaleMode: 'nearest' } }]);
});

test('GPU eviction keeps source and cache; full eviction destroys through PixiJS Assets once', async t => {
  const { Texture, ImageSource } = await import('pixi.js');
  const image = { width: 64, height: 32 };
  const source = new ImageSource({ resource: image, width: 64, height: 32 });
  const texture = new Texture({ source });
  let gpuUnloads = 0;
  source.on('unload', () => gpuUnloads++);
  const load = t.mock.method(Assets, 'load', async () => texture);
  const unload = t.mock.method(Assets, 'unload', async () => texture.destroy(true));
  const manager = new PixiStream();
  manager.register(asset);
  assert.equal(await manager.acquire(asset.id), texture);
  assert.equal(await manager.unload(asset.id, { target: 'gpu' }), false);
  manager.release(asset.id);
  assert.equal(await manager.unload(asset.id, { target: 'gpu' }), true);
  assert.equal(gpuUnloads, 1);
  assert.equal(unload.mock.callCount(), 0);
  assert.equal(source.resource, image);
  assert.equal(source.destroyed, false);
  assert.equal(texture.destroyed, false);
  assert.equal(manager.get(asset.id).state, 'loaded');
  assert.equal(await manager.acquire(asset.id), texture);
  assert.equal(load.mock.callCount(), 1);
  manager.release(asset.id);
  assert.equal(await manager.unload(asset.id), true);
  assert.equal(unload.mock.callCount(), 1);
  assert.equal(gpuUnloads, 2); // source destruction already frees GPU data; no extra explicit eviction.
  assert.equal(source.resource, null);
  assert.equal(manager.getResource(asset.id), undefined);
  assert.equal(manager.get(asset.id).state, 'registered');
});

test('a full unload during GPU eviction waits and then performs the stronger operation', async () => {
  const { manager, gate, adapter } = fixture();
  gate.resolve('cached');
  await manager.load(asset.id);
  const eviction = deferred();
  const calls = [];
  adapter.unloadGpu = async () => { calls.push('gpu'); await eviction.promise; };
  adapter.unload = async () => { calls.push('all'); };
  const gpu = manager.unload(asset.id, { target: 'gpu' });
  assert.equal(manager.unload(asset.id, { target: 'gpu' }), gpu);
  const full = manager.unload(asset.id);
  await Promise.resolve();
  assert.deepEqual(calls, ['gpu']);
  eviction.resolve();
  assert.deepEqual(await Promise.all([gpu, full]), [true, true]);
  assert.deepEqual(calls, ['gpu', 'all']);
  assert.equal(manager.get(asset.id).state, 'registered');
});

test('acquiring during GPU eviction waits and reuses the retained resource', async () => {
  const { manager, gate, adapter, calls } = fixture();
  gate.resolve('cached');
  await manager.load(asset.id);
  const eviction = deferred();
  adapter.unloadGpu = () => eviction.promise;
  const gpu = manager.unload(asset.id, { target: 'gpu' });
  const acquiring = manager.acquire(asset.id);
  assert.equal(manager.getRefCount(asset.id), 0);
  eviction.resolve();
  assert.equal(await gpu, true);
  assert.equal(await acquiring, 'cached');
  assert.equal(calls.length, 1);
  assert.equal(manager.getRefCount(asset.id), 1);
  manager.release(asset.id);
});

test('GPU failures and unsupported eviction leave cached resources intact', async t => {
  const { manager, gate, adapter } = fixture();
  gate.resolve('cached');
  await manager.load(asset.id);
  await assert.rejects(manager.unload(asset.id, { target: 'gpu' }), /does not support/);
  adapter.unloadGpu = () => { throw new Error('GPU failure'); };
  await assert.rejects(manager.unload(asset.id, { target: 'gpu' }), /GPU failure/);
  assert.equal(manager.getResource(asset.id), 'cached');
  assert.equal(manager.getRefCount(asset.id), 0);
  assert.equal(manager.canUnload(asset.id), true);
  adapter.unloadGpu = async () => {};
  assert.equal(await manager.unload(asset.id, { target: 'gpu' }), true);
  await assert.rejects(manager.unload(asset.id, { target: 'invalid' }), /Unload target/);
  t.mock.method(Assets, 'load', async () => ({ level: 1 }));
  const json = new PixiStream();
  json.register({ id: 'json', src: '/level.json', type: 'json' });
  await json.load('json');
  await assert.rejects(json.unload('json', { target: 'gpu' }), /requires a Texture/);
  assert.deepEqual(json.getResource('json'), { level: 1 });
});
