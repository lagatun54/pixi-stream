import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { videoPlan, compressVideo } from '../studio/video-plan.js';

const source = { width: 1920, height: 1080, fps: 60, bytes: 10_000_000, duration: 10, audio: true };

test('Auto limits video resolution and frame rate on low-end devices', () => {
  for (const device of [{ hardwareConcurrency: 4 }, { deviceMemory: 2, hardwareConcurrency: 8 }]) {
    const plan = videoPlan(source, 'auto', device);
    assert.deepEqual([plan.width, plan.height, plan.fps], [854, 480, 24]);
    assert.ok(plan.bitrate < videoPlan(source, 'balanced').bitrate);
  }
  assert.equal(videoPlan(source, 'auto', { hardwareConcurrency: 8 }).width, 1280);
  assert.equal(videoPlan(source, 'quality').width, 1920);
});

test('video presets respect orientation and never upscale small or slow inputs', () => {
  const portrait = videoPlan({ ...source, width: 1080, height: 1920 }, 'balanced');
  assert.deepEqual([portrait.width, portrait.height, portrait.fps], [720, 1280, 30]);
  const small = videoPlan({ ...source, width: 321, height: 241, fps: 12 }, 'light');
  assert.deepEqual([small.width, small.height, small.fps], [320, 240, 12]);
  assert.throws(() => videoPlan({ ...source, width: 0 }, 'light'));
  assert.throws(() => videoPlan({ ...source, duration: Infinity }, 'auto'));
});

test('video compression retries lighter settings and falls back to WebM', async () => {
  const attempts = [];
  const result = await compressVideo(source, 'balanced', {}, async plan => {
    attempts.push([plan.width, plan.format]);
    if (plan.format === 'mp4') throw new Error('Unsupported codec');
    return new ArrayBuffer(100);
  });
  assert.deepEqual(attempts, [[1280, 'mp4'], [854, 'mp4'], [854, 'webm']]);
  assert.equal(result.format, 'webm');
  assert.equal(result.data.byteLength, 100);
});

test('video compression rejects empty output and never offers a larger file', async () => {
  await assert.rejects(compressVideo(source, 'light', {}, async () => new ArrayBuffer(0)));
  const larger = await compressVideo(source, 'light', {}, async () => new ArrayBuffer(source.bytes + 1));
  assert.equal(larger, null);
  await assert.rejects(compressVideo(source, 'auto', {}, async () => { throw new Error('No encoder'); }), /No encoder/);
});

test('video bitrate adapts to source size and leaves room for audio', () => {
  const compact = { ...source, bytes: 2_500_000 };
  const full = videoPlan(source, 'balanced');
  const silent = videoPlan({ ...compact, audio: false }, 'balanced');
  const withAudio = videoPlan(compact, 'balanced');
  assert.ok(full.bitrate > silent.bitrate && silent.bitrate > withAudio.bitrate);
  assert.ok(withAudio.bitrate > 0);
});

test('video compression stops after the first smaller output and rejects equal sizes', async () => {
  const attempts = [];
  const output = await compressVideo(source, 'auto', { deviceMemory: 2 }, async plan => {
    attempts.push(plan);
    return new ArrayBuffer(16);
  });
  assert.equal(attempts.length, 1);
  assert.equal(output.preset, 'light');
  assert.equal(output.format, 'mp4');
  const tiny = { ...source, bytes: 16 };
  assert.equal(await compressVideo(tiny, 'light', {}, async () => new ArrayBuffer(16)), null);
});

test('video rate controls pass kilobits, constant or variable rate and quality independently', () => {
  for (const mode of ['constant', 'variable']) {
    const plan = videoPlan(source, 'balanced', {}, { mode, kbps: 640 });
    assert.equal(plan.bitrate, 640_000);
    assert.deepEqual(plan.encoding, { bitrate: 640_000, bitrateMode: mode });
  }
  assert.deepEqual(videoPlan(source, 'auto', {}, { mode: 'quality', quality: 35 }).encoding, { quality: 0.35 });
});

test('video size budget accounts for sound and trim and refuses impossible targets', () => {
  const options = { mode: 'size', mib: 1, audio: 64 };
  const full = videoPlan(source, 'balanced', {}, options);
  const mute = videoPlan(source, 'balanced', {}, { ...options, audio: 'mute' });
  assert.equal(mute.bitrate - full.bitrate, 64_000);
  assert.equal(full.limit, 1024 ** 2);
  assert.ok((full.bitrate + 64_000) * source.duration / 8 < full.limit);
  const clip = videoPlan(source, 'light', {}, { ...options, start: 2, end: 7 });
  assert.ok(clip.bitrate > full.bitrate * 2);
  assert.equal(clip.duration, 5);
  assert.throws(() => videoPlan(source, 'auto', {}, { ...options, mib: 0.05 }), /small/);
});

test('video size retries lower the bitrate and never offer oversized results', async () => {
  const options = { mode: 'size', mib: 1 };
  const rates = [];
  const output = await compressVideo(source, 'balanced', {}, async plan => {
    rates.push(plan.encoding.bitrate);
    return new ArrayBuffer(rates.length === 1 ? 1_200_000 : 950_000);
  }, options);
  assert.equal(output.data.byteLength, 950_000);
  assert.ok(rates[1] < rates[0]);
  let attempts = 0;
  await assert.rejects(compressVideo(source, 'auto', {}, async () => {
    attempts++;
    return new ArrayBuffer(1_200_000);
  }, options), /size limit/);
  assert.equal(attempts, 3);
});

test('manual video controls respect explicit codecs, orientation, slow sources and muted audio', async () => {
  const options = { codec: 'vp9', resolution: 360, fps: 15, keyInterval: 8, audio: 'mute' };
  const plan = videoPlan({ ...source, width: 1080, height: 1920, fps: 12 }, 'auto', {}, options);
  assert.deepEqual([plan.width, plan.height, plan.fps, plan.keyInterval], [360, 640, 12, 8]);
  assert.equal(plan.audio, 'mute');
  await assert.rejects(compressVideo(source, 'auto', {}, async plan => {
    assert.equal(plan.codec, 'vp9');
    assert.equal(plan.format, 'webm');
    throw new Error('Unsupported VP9');
  }, options), /Unsupported VP9/);
});

test('invalid manual video settings are rejected before encoding', () => {
  for (const settings of [
    { mode: 'constant', kbps: 0 }, { mode: 'variable', kbps: NaN }, { mode: 'quality', quality: 101 },
    { mode: 'size', mib: 129 }, { mode: 'bad' }, { codec: 'bad' }, { fps: -1 }, { resolution: 1 },
    { start: 4, end: 3 }, { end: 15 }, { keyInterval: 0 }, { audio: 1 },
  ]) assert.throws(() => videoPlan(source, 'auto', {}, settings));
});
