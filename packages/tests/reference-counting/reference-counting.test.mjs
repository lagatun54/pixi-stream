import assert from 'node:assert/strict';
import test from 'node:test';
import { AssetRegistry } from '@pixi-stream/asset-registry';
import { ReferenceCounter } from '@pixi-stream/reference-counting';

const background = { id: 'background', src: '/assets/background.png', type: 'texture' };
const level = { id: 'level-1', src: '/assets/level-1.json', type: 'json' };

test('multiple consumers acquire and release a loaded asset independently', () => {
  const assets = new AssetRegistry();
  const registry = new ReferenceCounter(assets);
  assets.register(background);
  assets.setState(background.id, 'loaded');
  assert.equal(registry.getRefCount(background.id), 0);
  assert.equal(registry.acquire(background.id).refCount, 1);
  assert.equal(registry.acquire(background.id).refCount, 2);
  assert.equal(registry.canUnload(background.id), false);
  assert.equal(registry.release(background.id).refCount, 1);
  assert.equal(registry.canUnload(background.id), false);
  assert.equal(registry.release(background.id).refCount, 0);
  assert.equal(registry.canUnload(background.id), true);
  assert.equal(registry.get(background.id).state, 'loaded');
  assert.equal(registry.acquire(background.id).refCount, 1);
});

test('invalid reference operations throw without modifying the registry', () => {
  const assets = new AssetRegistry();
  const registry = new ReferenceCounter(assets);
  assets.register(background);
  const initial = registry.get(background.id);
  for (const method of ['acquire', 'release', 'getRefCount']) {
    assert.throws(() => registry[method]('missing'), /not registered/);
  }
  assert.equal(registry.canUnload('missing'), false);
  assert.throws(() => registry.release(background.id), /already zero/);
  assert.deepEqual(registry.get(background.id), initial);
  registry.acquire(background.id);
  const released = registry.release(background.id);
  assert.throws(() => registry.release(background.id), /already zero/);
  assert.deepEqual(registry.get(background.id), released);
  assert.equal(registry.getRefCount(background.id), 0);
  assert.equal(registry.getAll().length, 1);
});

test('active references prevent removal in every state until all consumers release', () => {
  for (const state of ['registered', 'loading', 'loaded', 'error']) {
    const assets = new AssetRegistry();
    const registry = new ReferenceCounter(assets);
    assets.register(background);
    assets.setState(background.id, state);
    registry.acquire(background.id);
    const acquired = registry.acquire(background.id);
    assert.throws(() => registry.unregister(background.id), /active references/);
    assert.deepEqual(registry.get(background.id), acquired);
    registry.release(background.id);
    assert.throws(() => registry.unregister(background.id), /active references/);
    registry.release(background.id);
    assert.equal(registry.unregister(background.id), true);
    assert.equal(registry.unregister(background.id), false);
    assert.equal(registry.canUnload(background.id), false);
    assets.register(background);
    assert.equal(registry.getRefCount(background.id), 0);
  }
});

test('only loaded entries with zero references can unload', () => {
  const assets = new AssetRegistry();
  const registry = new ReferenceCounter(assets);
  assets.register(background);
  for (const state of ['registered', 'loading', 'loaded', 'error']) {
    assets.setState(background.id, state);
    assert.equal(registry.canUnload(background.id), state === 'loaded');
    registry.acquire(background.id);
    assert.equal(registry.canUnload(background.id), false);
    registry.release(background.id);
    assert.equal(registry.canUnload(background.id), state === 'loaded');
  }
});

test('registration and state changes preserve reference counts and immutable snapshots', () => {
  const assets = new AssetRegistry();
  const registry = new ReferenceCounter(assets);
  assets.register(background);
  const initial = registry.get(background.id);
  const acquired = registry.acquire(background.id);
  const metadata = assets.get(background.id);
  assert.equal(assets.register({ ...background }), metadata);
  assert.equal(registry.getRefCount(background.id), acquired.refCount);
  assert.throws(() => assets.register({ ...background, src: '/other.png' }), /already registered/);
  for (const state of ['loading', 'error', 'loading', 'loaded', 'registered']) {
    assets.setState(background.id, state);
    assert.equal(registry.get(background.id).refCount, 1);
    assert.equal(registry.getRefCount(background.id), 1);
    assert.throws(() => { registry.get(background.id).refCount = 0; }, TypeError);
  }
  assert.throws(() => assets.setState(background.id, 'invalid'), /Invalid asset state/);
  assert.equal(registry.getRefCount(background.id), 1);
  const released = registry.release(background.id);
  assert.equal(initial.refCount, 0);
  assert.equal(acquired.refCount, 1);
  assert.equal(released.refCount, 0);
  assert.throws(() => { acquired.refCount = 0; }, TypeError);
  assert.throws(() => { released.refCount = -1; }, TypeError);
});

test('reference diagnostics are ordered snapshots and counts belong to IDs and instances', () => {
  const assets = new AssetRegistry();
  const registry = new ReferenceCounter(assets);
  const otherAssets = new AssetRegistry();
  const other = new ReferenceCounter(otherAssets);
  assets.register(background);
  assets.register(level);
  assets.register({ ...background, id: 'alias' });
  otherAssets.register(background);
  assert.deepEqual(registry.getReferencedAssets(), []);
  registry.acquire('alias');
  registry.acquire(background.id);
  const active = registry.getReferencedAssets();
  assert.deepEqual(active.map(entry => [entry.id, entry.refCount]), [['background', 1], ['alias', 1]]);
  assert.equal(registry.getRefCount(level.id), 0);
  assert.equal(other.getRefCount(background.id), 0);
  assert.throws(() => { active[0].refCount = 0; }, TypeError);
  active.pop();
  assert.equal(registry.getReferencedAssets().length, 2);
  registry.release(background.id);
  assert.equal(active[0].refCount, 1);
  assert.deepEqual(registry.getReferencedAssets().map(entry => entry.id), ['alias']);
  registry.release('alias');
  assert.deepEqual(registry.getReferencedAssets(), []);
});

test('direct registry removal is protected and multiple managers share counts', () => {
  const assets = new AssetRegistry();
  assets.register(background);
  const first = new ReferenceCounter(assets);
  const second = new ReferenceCounter(assets);
  first.acquire(background.id);
  second.acquire(background.id);
  assert.equal(first.getRefCount(background.id), 2);
  assert.equal(second.getRefCount(background.id), 2);
  assert.throws(() => assets.unregister(background.id), /active references/);
  first.release(background.id);
  assert.throws(() => assets.unregister(background.id), /active references/);
  second.release(background.id);
  assert.equal(assets.unregister(background.id), true);
  assert.equal(first.get(background.id), undefined);
  assets.register(background);
  assert.equal(first.getRefCount(background.id), 0);
  assert.equal(second.getRefCount(background.id), 0);
  assert.equal(Object.hasOwn(assets.get(background.id), 'refCount'), false);
  assert.equal(typeof assets.acquire, 'undefined');
});
