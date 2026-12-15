import assert from 'node:assert/strict';
import test from 'node:test';
import { PixiStream, loadStartupAssets, preloadBackgroundAssets } from '@pixi-stream/asset-loader';

function createManager(load) {
  const manager = new PixiStream({ adapter: { load } });
  for (const id of ['shared', 'late', 'broken']) manager.register({ id, src: id, type: 'json' });
  return manager;
}

test('a failed stage releases late successes and preserves the previous owner', async () => {
  const late = Promise.withResolvers();
  const manager = createManager(async ({ id }) => {
    if (id === 'broken') throw new Error('Missing asset');
    if (id === 'late') return late.promise;
    return {};
  });
  await manager.acquire('shared');
  const startup = loadStartupAssets(manager, [
    { assets: ['shared', 'shared'] },
    { assets: ['shared', 'late', 'broken'] },
  ]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(manager.getRefCount('shared'), 2);
  assert.equal(manager.get('broken').state, 'error');
  late.resolve({});
  await assert.rejects(startup, /Missing asset/);
  assert.equal(manager.getRefCount('shared'), 1);
  assert.equal(manager.getRefCount('late'), 0);
});

test('optional errors are reported and background work shares an in-flight acquisition', async () => {
  const late = Promise.withResolvers();
  const calls = [];
  const manager = createManager(async ({ id }) => {
    calls.push(id);
    if (id === 'late') return late.promise;
    if (id === 'broken') throw new Error('Unavailable');
    return {};
  });
  const result = await loadStartupAssets(manager, [{ assets: ['broken', 'shared'], required: false }]);
  assert.deepEqual([...result.acquired], ['shared']);
  assert.match(result.failures.get('broken').message, /Unavailable/);
  const background = preloadBackgroundAssets(manager, ['late', 'broken']);
  const owner = manager.acquire('late');
  late.resolve({});
  await owner;
  assert.deepEqual([...(await background).keys()], ['broken']);
  assert.deepEqual(calls, ['broken', 'shared', 'late', 'broken']);
  assert.equal(manager.getRefCount('late'), 1);
  manager.release('late');
  assert.equal(manager.canUnload('late'), true);
});
