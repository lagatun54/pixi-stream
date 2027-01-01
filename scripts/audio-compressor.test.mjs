import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { compressAudio, acceptScore } from './audio-compressor.mjs';

const encoders = spawnSync('ffmpeg', ['-encoders'], { encoding: 'utf8' }).stdout ?? '';
const skip = !encoders.includes('libmp3lame') || spawnSync('ffprobe', ['-version']).status !== 0;
const hasPacker = existsSync(new URL('../.build/tools/mp3packer' + (process.platform === 'win32' ? '.exe' : ''), import.meta.url));
const ffmpeg = (args, input) => execFileSync('ffmpeg', ['-v', 'error', ...args], { input });
function tone(filter = 'aevalsrc=0.15*sin(440*2*PI*t)|0.1*sin(660*2*PI*t):s=44100:d=2') {
  const wav = ffmpeg(['-f', 'lavfi', '-i', filter, '-f', 'wav', '-']);
  // FFmpeg cannot seek back to finalize the two length fields when writing to stdout.
  const offset = wav.indexOf('data') + 4;
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.writeUInt32LE(wav.length - offset - 4, offset);
  return wav;
}
const pcm = input => ffmpeg(['-i', '-', '-f', 's16le', '-'], input);
const inspect = input => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-i', '-', '-show_entries',
  'stream=codec_name,channels,sample_rate,profile', '-of', 'json'], { input })).streams[0];

test('adaptive audio stops on a weak channel, missing scores or a steep quality drop', () => {
  assert.equal(acceptScore([28, 26], 30), true);
  assert.equal(acceptScore([28, 9], 30), false);
  assert.equal(acceptScore([18, 19], 27), false);
  assert.equal(acceptScore([NaN], 30), false);
  assert.equal(acceptScore([], 30), false);
});

test('audio cleanup preserves decoded MP3 samples and refuses a larger repeat', { skip }, async () => {
  const compressed = await compressAudio(tone(), { mode: 'manual', format: 'mp3', quality: 2 });
  const clean = compressed.variants[0].data;
  const tagged = Buffer.concat([clean, Buffer.alloc(128)]);
  tagged.write('TAG', clean.length);
  const original = Buffer.from(tagged);
  const { variants } = await compressAudio(tagged, { mode: 'clean' });
  assert.equal(variants.length, 1);
  const [mp3] = variants;
  assert.equal(mp3.format, 'mp3');
  assert.equal(mp3.exact, true);
  assert.ok(mp3.data.length < tagged.length);
  assert.deepEqual(pcm(mp3.data), pcm(tagged));
  assert.deepEqual(tagged, original);
  assert.equal((await compressAudio(mp3.data, { mode: 'clean' })).variants.length, 0);
});

test('adaptive audio compares rates and exports only smaller MP3 and AAC-LC copies', { skip }, async () => {
  const wav = tone();
  const { variants, trials } = await compressAudio(wav, { mode: 'adaptive' });
  assert.ok(trials.length >= 4);
  assert.deepEqual(variants.map(v => v.extension).sort(), ['m4a', 'mp3']);
  for (const variant of variants) {
    const details = inspect(variant.data);
    assert.equal(details.channels, 2);
    assert.equal(details.codec_name, variant.format);
    if (variant.format === 'aac') assert.equal(details.profile, 'LC');
    assert.ok(variant.score >= 14);
    assert.ok(variant.data.length > 0 && variant.data.length < wav.length);
    assert.ok(Math.abs(variant.duration - 2) < 0.06);
  }
  await assert.rejects(compressAudio(wav, { mode: 'clean' }), /MP3/);
});

test('adaptive audio drops a much smaller MP3 when encoding loses the input tone', { skip }, async () => {
  const wav = tone('sine=frequency=21000:duration=1:sample_rate=48000');
  const { trials, variants } = await compressAudio(wav, { mode: 'adaptive' });
  const mp3 = trials.filter(t => t.format === 'mp3');
  assert.equal(mp3.length, 1);
  assert.ok(mp3[0].bytes < wav.length && mp3[0].score < 14);
  assert.equal(mp3[0].reason, 'Quality guard');
  assert.ok(!variants.some(v => v.format === 'mp3'));
});

test('manual audio export applies mono, sample rate and MP3 quality', { skip }, async () => {
  const { variants: [candidate] } = await compressAudio(tone(), {
    mode: 'manual', format: 'mp3', mono: true, rate: 24000, quality: 3,
  });
  assert.deepEqual(inspect(candidate.data), { codec_name: 'mp3', sample_rate: '24000', channels: 1 });
  assert.equal(candidate.exact, false);
});

test('audio export rejects bad settings, unreadable input and cancellation', async () => {
  for (const option of [{ format: 'bad' }, { format: 'aac', kbps: 0 }, { format: 'mp3', quality: 10 },
    { format: 'aac', rate: 1 }, { format: 'mp3', mono: 1 }]) {
    await assert.rejects(compressAudio(Buffer.from('bad'), { mode: 'manual', ...option }), /Invalid/);
  }
  await assert.rejects(compressAudio(Buffer.from('bad'), { mode: 'adaptive' }), /audio/i);
  await assert.rejects(compressAudio(Buffer.from('bad'), { mode: 'adaptive' }, AbortSignal.abort()), /abort/i);
});

test('compatibility export makes a 44.1 kHz MP3 even when conversion costs bytes', { skip }, async () => {
  const small = ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=600:duration=1', '-c:a', 'flac', '-metadata_header_padding', '0', '-f', 'flac', '-']);
  const { variants: [result] } = await compressAudio(small, { mode: 'compatible' });
  assert.equal(result.extension, 'mp3');
  assert.equal(result.bytes, result.data.length);
  assert.ok(result.bytes > small.length);
  assert.equal(inspect(result.data).sample_rate, '44100');
});

test('audio conversion keeps larger AAC-LC from MP3 while compression refuses it', { skip }, async () => {
  const mp3 = ffmpeg(['-i', '-', '-c:a', 'libmp3lame', '-b:a', '48k', '-f', 'mp3', '-'], tone());
  const before = Buffer.from(mp3);
  const target = { format: 'aac', kbps: 192, rate: 48000 };
  const compressed = await compressAudio(mp3, { mode: 'manual', ...target });
  assert.equal(compressed.variants.length, 0);
  const { variants } = await compressAudio(mp3, { mode: 'convert', ...target });
  assert.equal(variants.length, 1);
  const [m4a] = variants;
  assert.equal(m4a.extension, 'm4a');
  assert.ok(m4a.bytes > mp3.length);
  assert.deepEqual(inspect(m4a.data), { codec_name: 'aac', profile: 'LC', channels: 2, sample_rate: '48000' });
  assert.deepEqual(mp3, before);
});

test('audio conversion exports WAV and M4A to MP3 with the requested channels and sample rate', { skip }, async () => {
  const wav = tone();
  const { variants: [m4a] } = await compressAudio(wav, { mode: 'convert', format: 'aac' });
  for (const input of [wav, m4a.data]) {
    const { variants: [mp3] } = await compressAudio(input, {
      mode: 'convert', format: 'mp3', mono: true, rate: 32000, quality: 1,
    });
    assert.equal(mp3.extension, 'mp3');
    assert.deepEqual(inspect(mp3.data), { codec_name: 'mp3', channels: 1, sample_rate: '32000' });
    assert.ok(Math.abs(mp3.duration - 2) < 0.1);
  }
});

test('audio conversion validates the target format and encoding settings', async () => {
  for (const target of [{}, { format: 'bad' }, { format: 'aac', kbps: 0 }, { format: 'mp3', quality: 10 }]) {
    await assert.rejects(compressAudio(Buffer.from('bad'), { mode: 'convert', ...target }), /Invalid audio settings/);
  }
});

test('MP3 bitrate sets the stream rate in compression and conversion', { skip }, async () => {
  const wav = tone();
  for (const [mode, rate, kbps] of [['manual', 44100, 224], ['convert', 24000, 144]]) {
    const { variants: [result] } = await compressAudio(wav, { mode, format: 'mp3', kbps, rate });
    const output = execFileSync('ffprobe', ['-v', 'error', '-i', '-', '-show_entries',
      'stream=bit_rate', '-of', 'csv=p=0'], { input: result.data });
    assert.equal(Number(output), kbps * 1000);
    assert.equal(result.streamKbps, kbps);
    assert.equal(result.kbps, kbps);
    assert.equal(result.quality, undefined);
  }
});

test('AAC quality controls the encoded size in compression and conversion', { skip }, async () => {
  const wav = tone();
  for (const mode of ['manual', 'convert']) {
    const sizes = [];
    for (const quality of [0, 9]) {
      const { variants: [result] } = await compressAudio(wav, { mode, format: 'aac', quality });
      assert.equal(inspect(result.data).profile, 'LC');
      assert.equal(result.quality, quality);
      assert.equal(result.kbps, undefined);
      sizes.push(result.bytes);
    }
    assert.ok(sizes[0] > sizes[1]);
  }
});

test('audio rate control rejects conflicting targets and unsupported MP3 bitrates', async () => {
  for (const mode of ['manual', 'convert']) {
    for (const target of [{ format: 'mp3', kbps: 192, quality: 0 }, { format: 'aac', kbps: 128, quality: 2 },
      { format: 'mp3', kbps: 170 }, { format: 'mp3', kbps: 144 }, { format: 'mp3', rate: 16000, kbps: 192 },
      { format: 'aac', quality: 1.5 }, { format: 'aac', quality: -1 }, { format: 'aac', quality: 10 }]) {
      await assert.rejects(compressAudio(Buffer.from('bad'), { mode, ...target }), /Invalid audio settings/);
    }
  }
});

test('MP3 cleanup removes ID3 without adding encoder tags or changing decoded samples', { skip }, async () => {
  const { variants: [encoded] } = await compressAudio(tone(), { mode: 'convert', format: 'mp3', kbps: 64 });
  const { variants: [clean] } = await compressAudio(encoded.data, { mode: 'clean' });
  assert.equal(clean.data[0], 0xff);
  assert.equal(clean.exact, true);
  assert.deepEqual(pcm(clean.data), pcm(encoded.data));
});

test('MP3 cleanup and Adaptive repack padded frames without changing the sound', { skip: skip || !hasPacker }, async () => {
  const { variants: [encoded] } = await compressAudio(tone(), { mode: 'convert', format: 'mp3', kbps: 320 });
  const original = Buffer.from(encoded.data);
  for (const mode of ['clean', 'adaptive']) {
    const { variants, trials } = await compressAudio(encoded.data, { mode });
    const copy = variants.find(v => v.copy);
    assert.ok(trials.some(t => t.repack));
    assert.ok(copy.repack);
    assert.equal(copy.exact, true);
    assert.equal(copy.channels, 2);
    assert.equal(copy.rate, 44100);
    assert.ok(copy.bytes < original.length * 0.9);
    assert.deepEqual(pcm(copy.data), pcm(original));
    assert.deepEqual(encoded.data, original);
  }
});

test('adaptive audio adapts to low bitrate MP3', { skip: skip || !encoders.includes('libopus') }, async () => {
  const { variants: [input] } = await compressAudio(tone(), { mode: 'convert', format: 'mp3', kbps: 64 });
  const { trials, variants } = await compressAudio(input.data, { mode: 'adaptive' });
  assert.ok(trials.some(t => t.format === 'aac' && t.kbps < 64));
  const opus = variants.find(v => v.format === 'opus');
  assert.equal(opus.extension, 'opus');
  assert.equal(inspect(opus.data).codec_name, 'opus');
  assert.equal(opus.channels, 2);
  assert.ok(opus.bytes < input.bytes && opus.score >= 14);
  assert.ok(Math.abs(opus.duration - input.duration) < 0.1);
  assert.ok(variants.filter(v => v.copy).every(v => v.exact));
});

test('smart audio preserves stream bitrate and decoded samples', { skip }, async () => {
  const { variants: [encoded] } = await compressAudio(tone(), { mode: 'convert', format: 'mp3', kbps: 64 });
  const { variants, trials } = await compressAudio(encoded.data, { mode: 'smart' });
  assert.ok(trials.every(t => t.copy));
  if (hasPacker) {
    const repack = trials.find(t => t.repack);
    assert.ok(repack);
    if (repack.reason) assert.equal(repack.reason, 'Bitrate changed or unknown');
  }
  assert.equal(variants.length, 1);
  const [clean] = variants;
  assert.ok(clean.exact && clean.bytes < encoded.bytes);
  const bitrate = data => execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'stream=bit_rate', '-of', 'csv=p=0', '-i', '-'], { input: data }).toString();
  assert.equal(bitrate(clean.data), bitrate(encoded.data));
  assert.deepEqual(pcm(clean.data), pcm(encoded.data));
  assert.deepEqual((await compressAudio(tone(), { mode: 'smart' })).variants, []);
});

test('smart audio accounts for MPEG-1 frame bytes', { skip }, async () => {
  const { variants: [encoded] } = await compressAudio(tone(), { mode: 'convert', format: 'mp3', kbps: 64 });
  const { source } = await compressAudio(encoded.data, { mode: 'smart' });
  const { tags, index, headers, audio, spare, frames } = source.layout;
  assert.ok(tags > 0 && index > 0 && audio > 0 && spare >= 0);
  assert.equal(headers, (frames - 1) * 36);
  assert.equal(tags + index + headers + audio + spare, encoded.bytes);
  const { mp3Layout } = await import('./mp3-layout.mjs');
  assert.equal(mp3Layout(encoded.data.subarray(0, -1)), undefined);
});

test('frames export keeps only MP3 audio frames', { skip }, async () => {
  const wav = tone();
  const { variants: [encoded] } = await compressAudio(wav, { mode: 'convert', format: 'mp3', kbps: 64 });
  const { source, variants: [result] } = await compressAudio(encoded.data, { mode: 'frames' });
  assert.deepEqual(result.data, encoded.data.subarray(source.layout.tags + source.layout.index));
  assert.equal(result.streamKbps, 64);
  assert.equal(result.exact, false);
  // Integer conversion can dither samples differently when the start offset changes.
  const decode = input => ffmpeg(['-i', '-', '-f', 'f32le', '-'], input);
  const original = decode(encoded.data);
  const raw = decode(result.data);
  assert.equal(raw.length, original.length + 8 * (result.leading + result.trailing));
  assert.deepEqual(raw.subarray(result.leading * 8, result.leading * 8 + original.length), original);
  assert.deepEqual((await compressAudio(result.data, { mode: 'frames' })).variants, []);
  await assert.rejects(compressAudio(wav, { mode: 'frames' }), /MP3/);
});

test('MP3 archive restores the original bytes', { skip }, async () => {
  for (const mono of [true, false]) {
    const { variants: [encoded] } = await compressAudio(tone(), { mode: 'convert', format: 'mp3', kbps: 64, mono });
    const input = Buffer.concat([encoded.data, Buffer.alloc(128)]);
    input.write('TAG', encoded.bytes);
    const { variants: [archive] } = await compressAudio(input, { mode: 'archive' });
    assert.equal(archive.extension, 'brpack');
    assert.ok(archive.bytes < input.length);
    const { variants: [restored] } = await compressAudio(archive.data, { mode: 'archive' });
    assert.equal(restored.extension, 'mp3');
    assert.ok(restored.data.equals(input));
    await assert.rejects(compressAudio(input, { mode: 'archive', restore: true }), /archive/);
    const broken = Buffer.from(archive.data);
    broken[10] ^= 1;
    await assert.rejects(compressAudio(broken, { mode: 'archive' }), /archive/);
  }
});

test('smart MP3 strips tags without rewriting the seek frame', { skip }, async () => {
  const { variants: [encoded] } = await compressAudio(tone(), { mode: 'convert', format: 'mp3', kbps: 64 });
  const input = Buffer.concat([encoded.data, Buffer.alloc(128)]);
  input.write('TAG', encoded.bytes);
  const { source, variants: [result] } = await compressAudio(input, { mode: 'smart' });
  assert.equal(result.extension, 'mp3');
  assert.equal(result.streamKbps, 64);
  assert.ok(result.exact);
  assert.ok(result.data.equals(encoded.data.subarray(source.layout.prefix)));
  assert.ok(pcm(input).equals(pcm(result.data)));
});

test('audio trim preserves MP3 bitrate and selected samples', { skip }, async () => {
  const { variants: [encoded] } = await compressAudio(tone(), { mode: 'convert', format: 'mp3', kbps: 64 });
  const decode = input => ffmpeg(['-i', '-', '-f', 'f32le', '-'], input);
  const original = decode(encoded.data);
  for (const [start, end] of [[0, 1.25], [0.35, 1.65], [0.35, 2]]) {
    const { variants: [clip] } = await compressAudio(encoded.data, { mode: 'trim', start, end });
    assert.equal(clip.streamKbps, 64);
    assert.equal(clip.extension, 'mp3');
    assert.equal(clip.exact, true);
    assert.ok(decode(clip.data).equals(original.subarray(Math.round(start * 44100) * 8, Math.round(end * 44100) * 8)));
  }
});

test('audio trim validates the interval and exports WAV excerpts', { skip }, async () => {
  const input = tone();
  for (const [start, end] of [[-1, 1], [1, 1], [1.5, 1], [0, 3], [NaN, 1], [0, '1']]) {
    await assert.rejects(compressAudio(input, { mode: 'trim', start, end }), /interval/);
  }
  const { variants: [clip] } = await compressAudio(input, { mode: 'trim', start: 0.75 });
  assert.equal(clip.exact, false);
  assert.equal(clip.extension, 'mp3');
  assert.equal(clip.channels, 2);
  assert.ok(Math.abs(clip.duration - 1.25) < 0.001);
});
