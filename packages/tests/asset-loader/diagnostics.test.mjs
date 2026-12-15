import assert from 'node:assert/strict';
import test from 'node:test';
import { ImageSource, Texture } from 'pixi.js';
import { PixiStream } from '@pixi-stream/asset-loader';

const texture = () => new Texture({ source: new ImageSource({ resource: { width: 2, height: 1 }, width: 2, height: 1 }) });
function fixture(options = {}) {
  const adapter = { async load() { return texture(); }, async unload(_asset, resource) { resource.destroy(true); },
    async unloadGpu(_asset, resource) { resource.source.unload(); } };
  const manager = new PixiStream({ adapter, ...options });
  for (const id of ['a', 'b']) manager.register({ id, src: `${id}.png`, type: 'texture' });
  return { manager, adapter };
}

function clock(t) {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(console, 'warn', () => {});
  return value => { now = value; };
}

test('statistics count acquisitions and loaded aliases but deduplicate source bytes', async () => {
  const { manager, adapter } = fixture({ maxMemoryBytes: 16 });
  assert.deepEqual(manager.getStats(), { usedBytes: 0, limitBytes: 16, usagePercent: 0, exceeded: false,
    sourceCount: 0, loadedResourceCount: 0, activeReferences: 0 });
  assert.equal(manager.getAssetInfo('unknown'), undefined);
  assert.equal(manager.getAssetInfo('a').estimatedBytes, 0);
  const shared = texture();
  adapter.load = async () => new Texture({ source: shared.source });
  await Promise.all([manager.acquire('a'), manager.acquire('a'), manager.acquire('b')]);
  const snapshot = manager.getStats();
  assert.deepEqual(snapshot, { usedBytes: 8, limitBytes: 16, usagePercent: 50, exceeded: false,
    sourceCount: 1, loadedResourceCount: 2, activeReferences: 3 });
  assert.ok(Object.isFrozen(snapshot));
  assert.equal(manager.getAssetInfo('a').estimatedBytes, 8);
  shared.source.resize(3, 1);
  assert.equal(manager.getAssetInfo('b').estimatedBytes, 12);
  assert.equal(manager.getStats().usedBytes, 12);
  manager.release('a'); manager.release('a'); manager.release('b');
  await manager.unload('a');
  assert.equal(manager.getStats().loadedResourceCount, 0);
  assert.equal(manager.getStats().activeReferences, 0);
  assert.equal(snapshot.activeReferences, 3);
});

test('debug lifecycle tracks completed load, acquire, release, GPU and full unload, then reload', async t => {
  const setTime = clock(t);
  const { manager, adapter } = fixture({ debug: true });
  adapter.load = async () => { setTime(10); return texture(); };
  const loading = manager.load('a');
  assert.equal(manager.getAssetInfo('a').state, 'loading');
  assert.equal(manager.getAssetInfo('a').loadStartedAt, 0);
  await loading;
  const loaded = manager.getAssetInfo('a');
  assert.equal(loaded.loadedAt, 10);
  assert.equal(loaded.loadDurationMs, 10);
  assert.equal(loaded.refCount, 0);
  assert.ok(Object.isFrozen(loaded));
  setTime(20); await manager.acquire('a');
  setTime(30); await manager.acquire('a');
  assert.equal(manager.getAssetInfo('a').heldSince, 20);
  assert.equal(manager.getAssetInfo('a').lastAcquiredAt, 30);
  setTime(40); manager.release('a');
  assert.equal(manager.getAssetInfo('a').heldSince, 20);
  setTime(50); manager.release('a');
  assert.equal(manager.getAssetInfo('a').lastReleasedAt, 50);
  assert.equal(manager.getAssetInfo('a').heldSince, null);
  setTime(60); await manager.unload('a', { target: 'gpu' });
  assert.equal(manager.getAssetInfo('a').unloadedAt, 60);
  assert.equal(manager.getAssetInfo('a').state, 'loaded');
  assert.equal(manager.getAssetInfo('a').estimatedBytes, 8);
  setTime(70); await manager.unload('a');
  const info = manager.getAssetInfo('a');
  assert.equal(info.unloadedAt, 70);
  assert.equal(info.lastUsed, 30);
  assert.equal(info.estimatedBytes, 0);
  assert.equal(info.state, 'registered');
  adapter.load = async () => { setTime(90); return texture(); };
  setTime(80); await manager.acquire('a');
  assert.equal(manager.getAssetInfo('a').loadDurationMs, 10);
  assert.equal(manager.getAssetInfo('a').heldSince, 90);
  manager.release('a'); await manager.unload('a');
  manager.registry.unregister('a');
  manager.register({ id: 'a', src: 'a.png', type: 'texture' });
  assert.equal(manager.getAssetInfo('a').loadedAt, null);
  assert.equal(manager.getAssetInfo('a').lastUsed, null);
});

test('leaks use uninterrupted ownership, exact threshold, zero clock, and never release resources', async t => {
  const setTime = clock(t);
  const { manager } = fixture({ debug: true, diagnostics: { leakThresholdMs: 100 } });
  const events = [];
  manager.on('potentialLeak', asset => events.push(asset));
  await manager.acquire('a');
  setTime(100);
  assert.deepEqual(manager.findPotentialLeaks(), []);
  await manager.acquire('a');
  manager.release('a');
  setTime(101);
  const [leak] = manager.findPotentialLeaks();
  assert.equal(leak.id, 'a');
  assert.equal(leak.heldForMs, 101);
  assert.equal(leak.refCount, 1);
  assert.ok(Object.isFrozen(leak));
  assert.deepEqual(events, [leak]);
  assert.equal(manager.getRefCount('a'), 1);
  assert.equal(manager.getResource('a').destroyed, false);
  manager.release('a');
  assert.deepEqual(manager.findPotentialLeaks(), []);
  await manager.acquire('a');
  setTime(201);
  assert.deepEqual(manager.findPotentialLeaks(), []);
  setTime(202);
  assert.equal(manager.findPotentialLeaks()[0].heldForMs, 101);
  setTime(0);
  assert.deepEqual(manager.findPotentialLeaks(), []);
});

test('disabled debug keeps basic diagnostics and lifecycle events, without warnings or leak scans', async t => {
  const setTime = clock(t);
  const { manager } = fixture({ maxMemoryBytes: 0, diagnostics: { leakThresholdMs: 0 } });
  const events = [];
  for (const event of ['assetLoaded', 'assetUnloaded', 'budgetExceeded', 'potentialLeak']) {
    manager.on(event, payload => events.push([event, payload]));
  }
  await manager.acquire('a');
  setTime(100_000);
  assert.deepEqual(manager.findPotentialLeaks(), []);
  const info = manager.getAssetInfo('a');
  for (const field of ['loadStartedAt', 'loadedAt', 'loadDurationMs', 'lastAcquiredAt', 'lastReleasedAt', 'unloadedAt', 'heldSince']) {
    assert.equal(info[field], null);
  }
  assert.equal(info.estimatedBytes, 8);
  assert.equal(info.refCount, 1);
  assert.equal(info.lastUsed, 0);
  manager.release('a');
  await manager.collect();
  assert.deepEqual(events.map(([event]) => event), ['budgetExceeded', 'assetLoaded', 'assetUnloaded']);
  assert.equal(events[2][1].state, 'registered');
  assert.equal(events[2][1].target, 'all');
  assert.equal(console.warn.mock.callCount(), 0);
});

test('budget events mark crossings, warn only in debug, and listeners cannot break loading', async t => {
  clock(t);
  const { manager } = fixture({ debug: true, maxMemoryBytes: 0 });
  const budgets = [];
  const listener = stats => budgets.push(stats);
  assert.equal(manager.on('budgetExceeded', listener), manager);
  manager.on('assetLoaded', () => { throw new Error('subscriber error'); });
  await manager.acquire('a');
  await manager.acquire('b');
  await manager.collect();
  assert.equal(budgets.length, 1);
  assert.equal(budgets[0].usedBytes, 8);
  assert.ok(Object.isFrozen(budgets[0]));
  assert.ok(console.warn.mock.callCount() >= 3);
  manager.release('a'); manager.release('b');
  await manager.collect();
  await manager.acquire('a');
  assert.equal(budgets.length, 2);
  assert.equal(manager.off('budgetExceeded', listener), manager);
  manager.release('a'); await manager.collect();
  await manager.acquire('b');
  assert.equal(budgets.length, 2);
});

test('failed loading/unloading do not emit success events or create references', async t => {
  const setTime = clock(t);
  const { manager, adapter } = fixture({ debug: true });
  const loaded = [], unloaded = [];
  manager.on('assetLoaded', asset => loaded.push(asset));
  manager.on('assetUnloaded', asset => unloaded.push(asset));
  adapter.load = async () => { throw new Error('load failed'); };
  await assert.rejects(manager.acquire('a'), /load failed/);
  assert.equal(manager.getStats().activeReferences, 0);
  assert.equal(manager.getStats().loadedResourceCount, 0);
  assert.equal(manager.getAssetInfo('a').state, 'error');
  assert.equal(manager.getAssetInfo('a').loadedAt, null);
  assert.deepEqual(loaded, []);
  adapter.load = async () => ({ json: true });
  setTime(10); await Promise.all([manager.acquire('a'), manager.acquire('a')]);
  assert.equal(loaded.length, 1);
  assert.equal(manager.getAssetInfo('a').estimatedBytes, null);
  manager.release('a'); manager.release('a');
  adapter.unload = async () => { throw new Error('unload failed'); };
  await assert.rejects(manager.unload('a'), /unload failed/);
  assert.deepEqual(unloaded, []);
  assert.equal(manager.getAssetInfo('a').unloadedAt, null);
  assert.equal(manager.getAssetInfo('a').state, 'loaded');
});

test('shared managers observe lifecycle, reference counts and events; conflicting options reject', async t => {
  const setTime = clock(t);
  const { manager, adapter } = fixture({ debug: true, diagnostics: { leakThresholdMs: 10 } });
  const other = new PixiStream({ registry: manager.registry, adapter });
  const events = [];
  manager.on('assetLoaded', info => events.push(info.id));
  await other.acquire('a');
  assert.deepEqual(events, ['a']);
  assert.deepEqual(manager.getAssetInfo('a'), other.getAssetInfo('a'));
  assert.deepEqual(manager.getStats(), other.getStats());
  setTime(11);
  assert.equal(manager.findPotentialLeaks().length, 1);
  other.release('a');
  assert.deepEqual(manager.findPotentialLeaks(), []);
  assert.throws(() => new PixiStream({ registry: manager.registry, adapter, debug: false }), /same diagnostics options/);
  assert.throws(() => new PixiStream({ registry: manager.registry, adapter, diagnostics: { leakThresholdMs: 20 } }), /same diagnostics options/);
  for (const leakThresholdMs of [-1, NaN, Infinity]) {
    assert.throws(() => new PixiStream({ diagnostics: { leakThresholdMs } }), RangeError);
  }
});

test('GPU and full unload emit each affected alias after successful eviction', async t => {
  clock(t);
  const { manager, adapter } = fixture({ debug: true });
  const shared = texture();
  adapter.load = async () => new Texture({ source: shared.source });
  await manager.load('a'); await manager.load('b');
  const events = [];
  manager.on('assetUnloaded', asset => events.push(asset));
  await manager.unload('a', { target: 'gpu' });
  assert.deepEqual(events.map(asset => [asset.id, asset.state, asset.target]),
    [['a', 'loaded', 'gpu'], ['b', 'loaded', 'gpu']]);
  assert.equal(manager.getStats().usedBytes, 8);
  events.length = 0;
  await manager.unload('a');
  assert.deepEqual(events.map(asset => [asset.id, asset.state, asset.target]),
    [['a', 'registered', 'all'], ['b', 'registered', 'all']]);
  assert.equal(manager.getStats().usedBytes, 0);
});

test('diagnostic reads neither collect idle excess nor change ownership or emit budget events', async t => {
  clock(t);
  const { manager } = fixture({ debug: true, maxMemoryBytes: 8 });
  const resource = await manager.load('a');
  resource.source.resize(3, 1);
  const events = [];
  manager.on('budgetExceeded', stats => events.push(stats));
  assert.equal(manager.getStats().exceeded, true);
  assert.equal(manager.getAssetInfo('a').estimatedBytes, 12);
  assert.deepEqual(manager.findPotentialLeaks(), []);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(resource.destroyed, false);
  assert.equal(manager.getRefCount('a'), 0);
  assert.deepEqual(events, []);
  await manager.collect();
  assert.equal(events.length, 1);
  assert.equal(resource.destroyed, true);
});

test('pending acquisitions do not count as active references or potential leaks', async t => {
  const setTime = clock(t);
  const { manager, adapter } = fixture({ debug: true, diagnostics: { leakThresholdMs: 0 } });
  let resolve;
  adapter.load = () => new Promise(done => { resolve = done; });
  const pending = manager.acquire('a');
  await Promise.resolve();
  setTime(60_001);
  assert.equal(manager.getStats().activeReferences, 0);
  assert.equal(manager.getStats().loadedResourceCount, 0);
  assert.deepEqual(manager.findPotentialLeaks(), []);
  resolve(texture());
  await pending;
  assert.equal(manager.getAssetInfo('a').loadDurationMs, 60_001);
  assert.deepEqual(manager.findPotentialLeaks(), []);
  setTime(60_002);
  assert.equal(manager.findPotentialLeaks()[0].heldForMs, 1);
});

test('default leak threshold is 60 seconds and every explicit scan reports its results', async t => {
  const setTime = clock(t);
  const { manager } = fixture({ debug: true });
  const events = [];
  manager.on('potentialLeak', info => events.push(info));
  await manager.acquire('a');
  setTime(60_000);
  assert.deepEqual(manager.findPotentialLeaks(), []);
  setTime(60_001);
  assert.equal(manager.findPotentialLeaks().length, 1);
  assert.equal(manager.findPotentialLeaks().length, 1);
  assert.equal(events.length, 2);
  assert.equal(console.warn.mock.callCount(), 2);
});
