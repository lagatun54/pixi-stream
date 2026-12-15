import assert from 'node:assert/strict';
import test from 'node:test';
import { AssetRegistry } from '@pixi-stream/asset-registry';

const background = { id: 'background', src: '/assets/background.png', type: 'texture' };
const level = { id: 'level-1', src: '/assets/level-1.json', type: 'json' };

test('the proposed API registers, finds, lists and removes resources', () => {
  const registry = new AssetRegistry();
  assert.deepEqual(registry.getAll(), []);
  assert.equal(registry.get('background'), undefined);
  assert.equal(registry.has('background'), false);
  const descriptor = registry.register(background);
  registry.register(level);
  assert.deepEqual(descriptor, { ...background, state: 'registered' });
  assert.equal(registry.has('background'), true);
  assert.equal(registry.get('background'), descriptor);
  assert.deepEqual(registry.getAll(), [descriptor, { ...level, state: 'registered' }]);
  assert.equal(registry.unregister('background'), true);
  assert.equal(registry.unregister('background'), false);
  assert.equal(registry.has('background'), false);
  assert.equal(registry.get('background'), undefined);
  assert.deepEqual(registry.getAll(), [{ ...level, state: 'registered' }]);
});

test('conflicting IDs throw without overwriting the original asset or state', () => {
  const registry = new AssetRegistry();
  registry.register(background);
  const loaded = registry.setState(background.id, 'loaded');
  assert.throws(() => registry.register({ ...background, src: '/other.png' }), /already registered/);
  assert.throws(() => registry.register({ ...background, type: 'json' }), /already registered/);
  assert.equal(registry.get(background.id), loaded);
  assert.equal(registry.register({ ...background }), loaded);
  assert.equal(registry.getAll().length, 1);
});

test('different IDs may share a URL and resource types can be custom', () => {
  const registry = new AssetRegistry();
  registry.register(background);
  registry.register({ ...background, id: 'alias' });
  registry.register({ id: 'audio', src: '/sound.ogg', type: 'custom-audio' });
  assert.equal(registry.getAll().length, 3);
  registry.unregister('alias');
  assert.equal(registry.has(background.id), true);
});

test('all states can be reported, including errors and retries, without changing metadata', () => {
  const registry = new AssetRegistry();
  const initial = registry.register(background);
  registry.register(level);
  for (const state of ['loading', 'error', 'loading', 'loaded', 'registered']) {
    const updated = registry.setState(background.id, state);
    assert.deepEqual(registry.get(background.id), { ...background, state });
    assert.equal(registry.get(background.id), updated);
    assert.deepEqual(registry.getAll().map(asset => asset.id), ['background', 'level-1']);
  }
  assert.equal(initial.state, 'registered');
  assert.throws(() => registry.setState('missing', 'loaded'), /not registered/);
  assert.throws(() => registry.setState(background.id, 'invalid'), /Invalid asset state/);
  assert.equal(registry.get(background.id).state, 'registered');
});

test('callers cannot alter IDs, sources, types or states outside the registry', () => {
  const registry = new AssetRegistry();
  const input = { ...background };
  const descriptor = registry.register(input);
  input.src = '/changed.png';
  input.id = 'changed';
  for (const key of ['id', 'src', 'type', 'state']) {
    assert.throws(() => { descriptor[key] = 'changed'; }, TypeError);
    assert.throws(() => { registry.getAll()[0][key] = 'changed'; }, TypeError);
  }
  const all = registry.getAll();
  all.pop();
  all.push({ ...level, state: 'registered' });
  assert.deepEqual(registry.getAll(), [{ ...background, state: 'registered' }]);
  registry.setState(background.id, 'loaded');
  assert.equal(descriptor.state, 'registered');
  assert.equal(registry.get(background.id).state, 'loaded');
});

test('removing and registering again starts a fresh entry and instances are independent', () => {
  const registry = new AssetRegistry();
  const other = new AssetRegistry();
  registry.register(background);
  registry.setState(background.id, 'error');
  assert.equal(other.has(background.id), false);
  registry.unregister(background.id);
  const replacement = { ...background, src: '/replacement.png', type: 'custom' };
  assert.deepEqual(registry.register(replacement), { ...replacement, state: 'registered' });
});

test('invalid registration metadata does not create entries', () => {
  const registry = new AssetRegistry();
  for (const key of ['id', 'src', 'type']) {
    for (const value of ['', '   ', undefined, null, 42]) {
      assert.throws(() => registry.register({ ...background, [key]: value }), TypeError);
    }
  }
  assert.deepEqual(registry.getAll(), []);
});


test('parser options are copied, frozen and checked when registering again', () => {
  const registry = new AssetRegistry();
  const data = { scaleMode: 'nearest' };
  const descriptor = registry.register({ ...background, data });
  data.scaleMode = 'linear';
  assert.equal(descriptor.data.scaleMode, 'nearest');
  assert.throws(() => { descriptor.data.scaleMode = 'linear'; }, TypeError);
  assert.equal(registry.register({ ...background, data: { scaleMode: 'nearest' } }), descriptor);
  assert.throws(() => registry.register({ ...background, data }), /already registered/);
  assert.throws(() => registry.register(background), /already registered/);
  for (const data of [null, 42, [], 'options']) {
    assert.throws(() => new AssetRegistry().register({ ...background, data }), TypeError);
  }
});
