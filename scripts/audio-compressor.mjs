import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isArchive, packMp3, unpackMp3 } from './mp3-archive.mjs';
import { trimMp3 } from './mp3-trim.mjs';
import { mp3Layout } from './mp3-layout.mjs';
import { mp3Bitrates } from '../studio/audio-rates.js';

const execute = promisify(execFile);
const maxBytes = 64 * 1024 ** 2;
const inputs = ['-protocol_whitelist', 'file', '-format_whitelist',
  'wav,flac,mp3,ogg,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,aac,aiff'];
const suffix = { mp3: 'mp3', aac: 'm4a', opus: 'opus' };
const codecs = { mp3: 'libmp3lame', aac: 'aac', opus: 'libopus' };
const packer = fileURLToPath(new URL('../.build/tools/mp3packer' + (process.platform === 'win32' ? '.exe' : ''), import.meta.url));

function validate(options) {
  const { mode, format, kbps, mono = false, rate = 0, quality } = options;
  if (mode === 'trim') {
    const { start = 0, end } = options;
    if (!Number.isFinite(start) || start < 0 || (end !== undefined && (!Number.isFinite(end) || end <= start))) {
      throw new Error('Choose a valid trim interval.');
    }
    return { mode, start, end };
  }
  if (!['smart', 'archive', 'frames', 'adaptive', 'clean', 'manual', 'compatible', 'convert'].includes(mode)) throw new Error('Invalid audio mode.');
  if (mode === 'archive' && options.restore === true) return { mode, restore: true };
  if (mode !== 'manual' && mode !== 'convert') return { mode };
  if (!['aac', 'mp3'].includes(format) || typeof mono !== 'boolean'
    || ![0, 16000, 24000, 32000, 44100, 48000].includes(rate)
    || (kbps !== undefined && quality !== undefined)
    || (kbps !== undefined && (!Number.isInteger(kbps) || kbps < 16 || kbps > 320))
    || (kbps !== undefined && format === 'mp3' && !mp3Bitrates(rate).includes(kbps))
    || (quality !== undefined && (!Number.isInteger(quality) || quality < 0 || quality > 9))) {
    throw new Error('Invalid audio settings.');
  }
  const target = quality !== undefined || (kbps === undefined && format === 'mp3')
    ? { quality: quality ?? 2 } : { kbps: kbps ?? 128 };
  return { mode, format, mono, rate, ...target };
}

// A numerical safeguard, not a perceptual rating. Compare the weakest channel at each step.
export function acceptScore(scores, best) {
  const floor = Math.max(14, Math.min(30, best - 6));
  return scores.length > 0 && scores.every(value => value >= floor);
}

async function run(tool, args, signal) {
  signal?.throwIfAborted();
  try {
    return await execute(tool, args, { signal, timeout: 120000, maxBuffer: 2 * 1024 ** 2, encoding: 'utf8' });
  } catch (error) {
    signal?.throwIfAborted();
    if (error.code === 'ENOENT') throw new Error('Install FFmpeg and ffprobe to compress audio.');
    if (error.killed) throw new Error('Audio processing timed out. Try a shorter recording.');
    throw new Error('Could not decode or encode this audio. Check the file and available FFmpeg codecs.');
  }
}

const ffmpeg = (args, signal) => run('ffmpeg', ['-nostdin', '-hide_banner', '-nostats', '-xerror', ...args], signal);

async function inspect(file, signal, trim) {
  const { stdout } = await run('ffprobe', ['-v', 'error', ...inputs, '-select_streams', 'a:0',
    '-show_entries', 'stream=codec_name,channels,sample_rate,profile,bit_rate', '-of', 'json', file], signal);
  const stream = JSON.parse(stdout).streams[0];
  if (!stream || ![1, 2].includes(stream.channels) || !(Number(stream.sample_rate) > 0)) {
    throw new Error('Choose a mono or stereo audio file.');
  }
  // Measure decoded length rather than trusting durations supplied by the container.
  const filter = trim
    ? 'atrim=start_sample=' + trim.start + ':end_sample=' + trim.end + ',asetpts=N/SR/TB'
    : 'asetpts=N/SR/TB';
  const result = await ffmpeg(['-v', 'error', ...inputs, '-i', file, '-map', '0:a:0', '-t', '601',
    '-af', filter, '-c:a', 'pcm_f64le', '-progress', 'pipe:1', '-f', 'hash', '-'], signal);
  const hash = result.stdout.match(/SHA256=([a-f0-9]+)/)?.[1];
  const duration = Number([...result.stdout.matchAll(/out_time_us=(\d+)/g)].at(-1)?.[1]) / 1e6;
  if (!hash || !(duration > 0 && duration <= 600.1)) throw new Error('Choose non-empty audio up to 10 minutes.');
  return { codec: stream.codec_name, channels: stream.channels, rate: Number(stream.sample_rate),
    bitrate: Number(stream.bit_rate),
    streamKbps: Number(stream.bit_rate) > 0 ? Math.round(Number(stream.bit_rate) / 1000) : undefined,
    profile: stream.profile, duration, hash };
}

async function compare(file, encoded, source, output, signal) {
  const rate = Math.max(source.rate, output.rate);
  const prepare = 'asetpts=N/SR/TB,aresample=' + rate + ':osf=fltp';
  const graph = '[0:a:0]' + prepare + '[ref];[1:a:0]' + prepare + '[copy];[ref][copy]asdr';
  const { stderr } = await ffmpeg([...inputs, '-i', file, ...inputs, '-i', encoded,
    '-filter_complex', graph, '-vn', '-sn', '-t', '601', '-f', 'null', '-'], signal);
  const scores = [...stderr.matchAll(/SDR ch\d+: (\S+) dB/g)].map(([, n]) => n === 'inf' ? 120 : Number(n));
  return scores.length === source.channels ? scores : [];
}

function encoder(settings, source) {
  const { format, kbps, mono, rate, quality, copy } = settings;
  if (copy) return format === 'mp3' ? ['-c:a', 'copy', '-id3v2_version', '0'] : ['-c:a', 'copy'];
  const args = ['-c:a', codecs[format]];
  if (mono) args.push('-ac', '1');
  const standardRate = format === 'opus' || source.rate > 44100 ? 48000 : 44100;
  if (format === 'opus') args.push('-vbr', 'constrained');
  args.push('-ar', String(rate || standardRate));
  if (format === 'aac') args.push('-profile:a', 'aac_low', '-movflags', '+faststart');
  if (kbps !== undefined) args.push('-b:a', kbps + 'k');
  // AAC quality increases with q, while LAME's highest quality is Q0.
  else args.push('-q:a', String(format === 'aac' ? (10 - quality) / 5 : quality));
  return args;
}

async function leadingSamples(file, signal) {
  const { stdout } = await run('ffprobe', ['-v', 'error', ...inputs, '-select_streams', 'a:0',
    '-read_intervals', '%+#1', '-show_packets', '-of', 'json', file], signal);
  return JSON.parse(stdout).packets[0]?.side_data_list?.find(item => item.side_data_type === 'Skip Samples')?.skip_samples ?? 0;
}

async function exportFrames(file, source, info, signal) {
  if (source.codec !== 'mp3') throw new Error('Choose an MPEG-1 Layer III MP3 file.');
  const input = await readFile(file);
  const layout = mp3Layout(input);
  if (!layout) throw new Error('Choose a complete MPEG-1 Layer III MP3 file.');
  info.layout = layout;
  const start = layout.index + layout.prefix;
  const data = input.subarray(start, input.length - (layout.tags - layout.prefix));
  const trial = { format: 'mp3', framesOnly: true, bytes: data.length };
  const result = { source: info, trials: [trial], variants: [] };
  if (data.length === input.length) {
    trial.reason = 'No savings';
    return result;
  }
  const path = file + '-frames.mp3';
  await writeFile(path, data);
  const output = await inspect(path, signal);
  if (output.codec !== 'mp3' || output.channels !== source.channels || output.rate !== source.rate
    || !(source.bitrate > 0) || output.bitrate !== source.bitrate) {
    trial.reason = 'Format or bitrate changed';
    return result;
  }
  const leading = await leadingSamples(file, signal);
  const end = leading + Math.round(source.duration * source.rate);
  const trailing = Math.round(output.duration * output.rate) - end;
  const exact = output.hash === source.hash;
  if (trailing < 0 || (!exact && (await inspect(path, signal, { start: leading, end })).hash !== source.hash)) {
    trial.reason = 'PCM changed';
    return result;
  }
  result.variants.push({ ...trial, exact, leading, trailing, rate: output.rate, channels: output.channels,
    duration: output.duration, streamKbps: output.streamKbps, extension: 'mp3', data });
  return result;
}

async function exportTrim(file, source, info, settings, signal) {
  const start = Math.round(settings.start * source.rate);
  const length = Math.round(source.duration * source.rate);
  const end = settings.end === undefined ? length : Math.round(settings.end * source.rate);
  if (start >= end || end > length) throw new Error('Choose a trim interval within the recording.');
  const path = file + '-trim.mp3';
  const reference = await inspect(file, signal, { start, end });
  let output;
  if (source.codec === 'mp3') {
    const data = trimMp3(await readFile(file), start, end, await leadingSamples(file, signal));
    if (data) {
      await writeFile(path, data);
      output = await inspect(path, signal).catch(error => {
        signal?.throwIfAborted();
        return null;
      });
    }
  }
  const exact = output?.hash === reference.hash && source.bitrate > 0 && output.bitrate === source.bitrate
    && output.rate === source.rate && output.channels === source.channels;
  if (!exact) {
    const kbps = source.codec === 'mp3' ? source.streamKbps : source.channels === 1 ? 128 : 192;
    const rate = [16000, 24000, 32000, 44100, 48000].includes(source.rate) ? source.rate : 44100;
    if (!mp3Bitrates(rate).includes(kbps)) throw new Error('Cannot preserve this MP3 bitrate when trimming.');
    await ffmpeg(['-v', 'error', '-y', ...inputs, '-i', file, '-map', '0:a:0', '-map_metadata', '-1',
      '-af', 'atrim=start_sample=' + start + ':end_sample=' + end + ',asetpts=N/SR/TB',
      ...encoder({ format: 'mp3', kbps, rate }, source), path], signal);
    output = await inspect(path, signal);
    if (output.streamKbps !== kbps) throw new Error('Could not preserve the requested MP3 bitrate.');
  }
  if (output.codec !== 'mp3' || output.channels !== source.channels
    || Math.abs(output.duration - reference.duration) > 0.001) throw new Error('Could not verify the trimmed MP3.');
  const data = await readFile(path);
  const trial = { format: 'mp3', trimmed: true, bytes: data.length };
  return { source: info, trials: [trial], variants: [{ ...trial, data, exact, extension: 'mp3',
    start: start / source.rate, duration: output.duration, rate: output.rate, channels: output.channels,
    streamKbps: output.streamKbps }] };
}

async function processFile(file, bytes, settings, signal) {
  const source = await inspect(file, signal);
  if (source.duration > 600) throw new Error('Choose audio up to 10 minutes.');
  const trials = [];
  const variants = [];
  const requireSavings = !['convert', 'compatible'].includes(settings.mode);
  const info = { codec: source.codec, channels: source.channels, duration: source.duration,
    rate: source.rate, streamKbps: source.streamKbps };
  if (settings.mode === 'trim') return exportTrim(file, source, info, settings, signal);
  if (settings.mode === 'archive') {
    const input = await readFile(file);
    const layout = source.codec === 'mp3' && mp3Layout(input);
    if (!layout) throw new Error('Choose a complete MPEG-1 Layer III MP3 file.');
    info.layout = layout;
    const data = await packMp3(input, layout);
    signal?.throwIfAborted();
    const trial = { format: 'archive', bytes: data.length };
    if (data.length >= bytes) return { source: info, trials: [{ ...trial, reason: 'No savings' }], variants: [] };
    if (!(await unpackMp3(data)).equals(input)) throw new Error('MP3 archive verification failed.');
    return { source: info, trials: [trial], variants: [
      { ...info, ...trial, data, extension: 'brpack', exact: true },
    ] };
  }
  if (settings.mode === 'frames') return exportFrames(file, source, info, signal);
  let stripped;
  if (settings.mode === 'smart' && source.codec === 'mp3') {
    const input = await readFile(file);
    info.layout = mp3Layout(input);
    if (info.layout?.tags) {
      const { prefix, tags } = info.layout;
      stripped = input.subarray(prefix, input.length - (tags - prefix));
    }
  }
  const best = { aac: 0, mp3: 0, opus: 0 };
  async function attempt(option) {
    const { format, kbps, copy, quality, repack } = option;
    const trial = { format, kbps, copy, quality, repack };
    trials.push(trial);
    const path = file + '-' + trials.length + '.' + suffix[format];
    try {
      if (option.direct) {
        await writeFile(path, stripped);
      } else {
        const input = repack ? file + '-packed.mp3' : file;
        // Move existing audio data between frames only. Rewriting Huffman codes can
        // change the PCM produced by Apple's decoder even when FFmpeg agrees.
        if (repack) await run(packer, ['-n', '-j', '1', file, input], signal);
        // Remux after packing to rebuild the Xing seek table and preserve gapless playback.
        await ffmpeg(['-v', 'error', ...inputs, '-i', input, '-map', '0:a:0', '-map_metadata', '-1', '-map_chapters', '-1',
          '-t', '601', '-fs', String(maxBytes + 1), ...encoder(option, source), path], signal);
      }
      trial.bytes = (await stat(path)).size;
      if (!trial.bytes || trial.bytes > maxBytes) throw new Error('Audio output is empty or exceeds 64 MiB.');
      if (requireSavings && trial.bytes >= bytes) {
        trial.reason = 'No savings';
        return;
      }
      const output = await inspect(path, signal);
      const exact = output.hash === source.hash && output.rate === source.rate && output.channels === source.channels;
      if (copy && !exact) {
        trial.reason = 'PCM changed';
        return;
      }
      if (settings.mode === 'smart' && (!(source.bitrate > 0) || output.bitrate !== source.bitrate)) {
        trial.reason = 'Bitrate changed or unknown';
        return;
      }
      if (output.codec !== format || (format === 'aac' && output.profile !== 'LC')
        || output.channels !== (option.mono ? 1 : source.channels)
        || Math.abs(output.duration - source.duration) > 0.1) {
        if (!requireSavings) throw new Error('The converted format, duration or channel count did not match.');
        trial.reason = 'Format, length or channel mismatch';
        return;
      }
      if (!exact && output.channels === source.channels) {
        const scores = await compare(file, path, source, output, signal).catch(error => {
          signal?.throwIfAborted();
          return [];
        });
        if (scores.length && scores.every(Number.isFinite)) trial.score = Math.min(...scores);
        if (settings.mode === 'adaptive' && !acceptScore(scores, best[format])) {
          trial.reason = 'Quality guard';
          return;
        }
        if (trial.score !== undefined) best[format] = Math.max(best[format], trial.score);
      }
      variants.push({ ...trial, exact, rate: output.rate, channels: output.channels, duration: output.duration,
        streamKbps: output.streamKbps, extension: suffix[format], path });
    } catch (error) {
      signal?.throwIfAborted();
      if (settings.mode !== 'adaptive' && !repack && !option.direct) throw error;
      trial.reason = 'Unavailable';
    }
  }

  const canCopy = source.codec === 'mp3' || (source.codec === 'aac' && source.profile === 'LC');
  if (settings.mode === 'manual' || settings.mode === 'convert') {
    await attempt(settings);
  } else if (settings.mode === 'compatible') {
    await attempt({ mode: 'compatible', format: 'mp3', rate: 44100, kbps: source.channels === 1 ? 128 : 192 });
  } else {
    if (stripped) await attempt({ format: 'mp3', copy: true, direct: true });
    if (canCopy && !variants.length) await attempt({ format: source.codec, copy: true });
    else if (settings.mode === 'clean') throw new Error('Tag removal requires MP3 or AAC-LC audio.');
    if (source.codec === 'mp3') await attempt({ format: 'mp3', copy: true, repack: true });
    if (settings.mode === 'adaptive') {
      const sourceKbps = bytes * 8 / source.duration / 1000;
      const rates = source.channels === 1 ? [128, 96, 72, 48] : [224, 160, 128, 96];
      const ladders = [
        [1, 3, 5].map(quality => ({ format: 'mp3', quality })),
      ];
      if (sourceKbps <= 96) {
        // Leave headroom for container overhead and bound the number of encodes.
        const start = Math.max(24, Math.floor(sourceKbps * 0.9 / 8) * 8);
        const targets = [0, 8, 16, 24, 32].map(step => start - step).filter(kbps => kbps >= 24);
        for (const format of ['aac', 'opus']) {
          ladders.push(targets.map(kbps => ({ format, kbps })));
        }
      } else {
        ladders.push(rates.map(kbps => ({ format: 'aac', kbps })));
      }
      for (const ladder of ladders) {
        for (const option of ladder) {
          await attempt(option);
          const { reason } = trials.at(-1);
          if (reason && reason !== 'No savings') break;
        }
      }
    }
  }

  // Offer one checked copy per playback format. Keep a bit-exact alternative if available.
  const results = [];
  for (const format of ['mp3', 'aac', 'opus']) {
    const choices = variants.filter(v => v.format === format).sort((a, b) => a.bytes - b.bytes);
    const exact = choices.find(v => v.exact);
    const selected = choices.slice(0, 1);
    if (exact && exact !== selected[0]) selected.push(exact);
    for (const { path, ...result } of selected) results.push({ ...result, data: await readFile(path) });
  }
  return { source: info, trials, variants: results };
}

export async function compressAudio(data, options = {}, signal) {
  const settings = validate(options);
  signal?.throwIfAborted();
  if (!data.length || data.length > maxBytes) throw new Error('Choose an audio file up to 64 MiB.');
  if (settings.mode === 'archive' && isArchive(data)) {
    const restored = await unpackMp3(data);
    signal?.throwIfAborted();
    const trial = { format: 'mp3', restored: true, bytes: restored.length };
    return { source: { codec: 'archive' }, trials: [trial], variants: [
      { ...trial, data: restored, extension: 'mp3', exact: true },
    ] };
  }
  if (settings.restore) throw new Error('Invalid MP3 archive.');
  const dir = await mkdtemp(join(tmpdir(), 'pixi-studio-audio-'));
  try {
    const file = join(dir, 'input');
    await writeFile(file, data);
    return await processFile(file, data.length, settings, signal);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
