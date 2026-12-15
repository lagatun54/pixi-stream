import assert from 'node:assert/strict';
import test from 'node:test';
import { GameFlow } from '../src/gameFlow.ts';
import { loadLevelAssets, preloadBackgroundAssets } from '../src/levelLoader.ts';
import { colors, decor, initial } from '../src/textureGroups.ts';

test('gameplay waits for startup and pauses for one optional load at a time', async () => {
  const states = [];
  const flow = new GameFlow(state => states.push(state.phase));
  const startup = Promise.withResolvers();
  const started = flow.start(() => startup.promise);
  assert.equal(flow.isPlaying, false);
  startup.resolve();
  await started;
  assert.equal(flow.isPlaying, true);

  const extra = Promise.withResolvers();
  const loaded = flow.load('Loading decoration…', () => extra.promise);
  assert.equal(flow.isPlaying, false);
  await assert.rejects(flow.load('Loading sound…', () => assert.fail('Overlapping load ran')));
  extra.reject(new Error('Decoration unavailable'));
  await assert.rejects(loaded, /Decoration unavailable/);
  assert.equal(flow.isPlaying, true);
  assert.deepEqual(states, ['loading', 'playing', 'loading', 'playing']);
});

test('a required startup failure keeps gameplay stopped', async () => {
  const states = [];
  const flow = new GameFlow(state => states.push(state));
  const error = new Error('Missing starting texture');
  await flow.start(async () => { throw error; });
  assert.equal(flow.isPlaying, false);
  assert.deepEqual(states.at(-1), { phase: 'failed', error });
});

test('startup reports separate asset counts and optional loads clear them', async () => {
  const states = [];
  const flow = new GameFlow(state => states.push(state));
  const progress = { textures: { ready: 2, total: 6 }, sounds: { ready: 1, total: 3 } };
  await flow.start(async report => {
    report('Loading catalogs…');
    report('Preparing textures and sound effects…', progress);
  });
  assert.deepEqual(states.at(-2), {
    phase: 'loading', scope: 'level', message: 'Preparing textures and sound effects…', progress,
  });
  await flow.load('Loading decoration…', async () => {});
  assert.deepEqual(states.at(-2), { phase: 'loading', scope: 'asset', message: 'Loading decoration…' });
  assert.equal(flow.isPlaying, true);
});

test('startup waits for catalogs and renderer, then loads core textures, sounds, and scenery in order', async () => {
  const catalogs = Promise.withResolvers();
  const renderer = Promise.withResolvers();
  const hero = Promise.withResolvers();
  const audio = Promise.withResolvers();
  const soundStarted = Promise.withResolvers();
  const requested = [];
  const reports = [];
  const manager = {
    async acquire(id) {
      requested.push(id);
      if (id === initial.hero) await hero.promise;
      if (id === decor.crate) throw new Error('Missing crate');
    },
  };
  const startup = loadLevelAssets(manager, {
    loadCatalogs: () => catalogs.promise,
    initRenderer: () => renderer.promise,
    getSoundCount: () => 1,
    async preloadSounds(report) {
      requested.push('audio');
      soundStarted.resolve();
      const loaded = await audio.promise;
      report(1);
      return loaded;
    },
  }, (_, progress) => reports.push(progress));
  const nextTask = () => new Promise(resolve => setImmediate(resolve));

  catalogs.resolve();
  await nextTask();
  assert.deepEqual(requested, []);
  renderer.resolve();
  await nextTask();
  assert.deepEqual(requested, Object.values(initial));
  hero.resolve();
  await soundStarted.promise;
  assert.deepEqual(requested, [...Object.values(initial), 'audio']);

  const loadedAudio = { ready: new Map() };
  audio.resolve(loadedAudio);
  assert.deepEqual(await startup, { audio: loadedAudio, missingOptionalTextures: true });
  assert.deepEqual(requested, [...Object.values(initial), 'audio', ...Object.values(decor)]);
  assert.deepEqual(reports.at(-1), { textures: { ready: 5, total: 6 }, sounds: { ready: 1, total: 1 } });
});

test('failed required audio releases previously acquired textures and skips scenery', async () => {
  const requested = [];
  const released = [];
  const manager = {
    async acquire(id) { requested.push(id); },
    release(id) { released.push(id); },
  };
  await assert.rejects(loadLevelAssets(manager, {
    loadCatalogs: async () => {},
    initRenderer: async () => {},
    getSoundCount: () => 1,
    preloadSounds: async () => { throw new Error('Missing audio'); },
  }, () => {}), /Missing audio/);
  assert.deepEqual(requested, Object.values(initial));
  assert.deepEqual(released, Object.values(initial));
});

test('background colors load one at a time and continue after a failure', async t => {
  t.mock.method(console, 'warn', () => {});
  const red = Promise.withResolvers();
  const requested = [];
  const background = preloadBackgroundAssets({
    registry: { has: () => true },
    async load(id) {
      requested.push(id);
      if (id === colors[0]) await red.promise;
    },
  });
  assert.deepEqual(requested, colors.slice(0, 1));
  red.reject(new Error('Missing color'));
  await background;
  assert.deepEqual(requested, colors);
});
