import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const extensions = new Set([
  '.wav', '.wave', '.flac', '.mp3', '.mp2', '.ogg', '.oga', '.opus', '.m4a', '.aac', '.aiff', '.aif',
  '.aifc', '.wma', '.caf', '.alac', '.ac3', '.mka', '.webm', '.amr', '.ape', '.wv', '.au', '.mpc',
  '.weba', '.m4b', '.m4r', '.mpa', '.snd', '.w64', '.eac3', '.3ga', '.adts', '.tta', '.spx', '.ra',
]);
// A custom output directory can be inside assets, including a previous run with another --out.
const generated = /\.([^.]+)\.[a-f0-9]{16}(?:\.16k)?\.(?:flac|mp3)$/i;
export function isAudio(file) {
  const suffix = generated.exec(file);
  return extensions.has(extname(file).toLowerCase()) && !(suffix && extensions.has('.' + suffix[1].toLowerCase()));
}

const downsample = 'aresample=16000:filter_size=64:dither_method=none,aformat=sample_fmts=s16';
const threshold = 70;
const flac = ['-c:a', 'flac', '-compression_level', '12', '-metadata_header_padding', '0'];
const compact = ['-frame_size', '2560', '-exact_rice_parameters', '1'];
const mp3 = ['-c:a', 'libmp3lame', '-q:a', '0'];

function cacheKey(file, format, rate, volume, level, quality) {
  const settings = format === 'mp3' ? mp3 : [rate, threshold, downsample, flac, compact];
  const hash = createHash('sha256').update(JSON.stringify(settings));
  if (volume !== 100 || (format === 'mp3' ? quality !== 0 : level !== 12)) {
    hash.update(JSON.stringify([volume, format === 'mp3' ? quality : level]));
  }
  const buffer = Buffer.allocUnsafe(256 * 1024);
  const fd = openSync(file, 'r');
  try {
    let count;
    while ((count = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, count));
  } finally { closeSync(fd); }
  return hash.digest('hex').slice(0, 16);
}

function probe(file) {
  const json = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries',
    'stream=sample_rate,channels,sample_fmt,duration_ts', '-of', 'json', resolve(file)], { encoding: 'utf8' });
  const stream = JSON.parse(json).streams[0];
  if (!stream?.channels || !Number(stream.sample_rate)) throw new Error('No audio track found');
  return stream;
}

// Compare the 16-bit candidate after restoring the input rate. Fail closed on missing filters or channels.
function canDownsample(file, stream) {
  const graph = '[0:a:0]asplit[ref][low];[low]' + downsample +
    ',aresample=' + stream.sample_rate + '[restored];[ref][restored]asdr';
  const analysis = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-nostats', '-xerror', '-i', resolve(file),
    '-filter_complex', graph, '-vn', '-sn', '-f', 'null', '-'], { encoding: 'utf8' });
  if (analysis.status !== 0) return false;
  const scores = [...analysis.stderr.matchAll(/^\[Parsed_asdr_.*?\] SDR ch\d+: (\S+) dB/gm)];
  return scores.length === stream.channels && scores.every(match => Number(match[1]) >= threshold);
}

function ffmpeg(file, ...args) {
  return execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-i', resolve(file),
    '-map', '0:a:0', '-map_metadata', '-1', '-map_chapters', '-1', ...args], { encoding: 'utf8' });
}

function encode(file, output, format, stream, small, volume, level, quality) {
  const gain = volume === 100 ? [] : ['volume=' + volume / 100];
  const temp = output + '.' + randomUUID() + '.tmp.' + format;
  mkdirSync(dirname(output), { recursive: true });
  try {
    if (format === 'mp3') {
      ffmpeg(file, ...(gain.length ? ['-af', gain[0]] : []), ...mp3.slice(0, -1), String(quality), '-n', resolve(temp));
    } else {
      const narrow = small || /^(u8|s16)p?$/.test(stream.sample_fmt);
      const filter = [...gain, small ? downsample : 'aformat=sample_fmts=' + (narrow ? 's16' : 's32')].join(',');
      ffmpeg(file, '-af', filter, ...flac.map(arg => arg === '12' ? String(level) : arg), ...(small ? compact : []), '-n', resolve(temp));
      const encoded = probe(temp);
      // The resampler can return no frames for clicks shorter than its filter window.
      if (!encoded.duration_ts) {
        if (small) return false;
        throw new Error('The FLAC file contains no audio samples');
      }
      const digest = ['-c:a', narrow ? 'pcm_s16le' : 'pcm_s24le', '-f', 'hash', '-hash', 'sha256', '-'];
      if (encoded.channels !== stream.channels || encoded.sample_rate !== (small ? '16000' : stream.sample_rate)
        || ffmpeg(file, '-af', filter, ...digest) !== ffmpeg(temp, ...digest)) {
        throw new Error('Decoded FLAC differs from the prepared PCM');
      }
    }
    renameSync(temp, output);
    return true;
  } finally {
    if (existsSync(temp)) unlinkSync(temp);
  }
}

function convert(file, { root = 'assets', out = 'generated-audio', rate = 'auto', format = 'flac', volume = 100, level = 12, quality = 0 }) {
  const base = join(out, relative(root, file)) + '.' + cacheKey(file, format, rate, volume, level, quality);
  const normal = base + '.' + format;
  const reduced = base + '.16k.flac';
  for (const output of format === 'flac' ? [reduced, normal] : [normal]) {
    if (statSync(output, { throwIfNoEntry: false })?.size) return { output, cached: true };
  }
  const stream = probe(file);
  const small = format === 'flac' && Number(stream.sample_rate) > 16000
    && (rate === '16000' || (rate === 'auto' && canDownsample(file, stream)));
  if (small && encode(file, reduced, format, stream, true, volume, level, quality)) return { output: reduced, cached: false };
  encode(file, normal, format, stream, false, volume, level, quality);
  return { output: normal, cached: false };
}

export function gameAudio(file, format, settings) {
  return convert(file, { ...settings, format }).output;
}

function* scan(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory() && file !== out && !['node_modules', '.git'].includes(entry.name)) yield* scan(file, out);
    if (entry.isFile() && isAudio(file)) yield file;
  }
}

function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    out: { type: 'string', short: 'o', default: 'generated-audio' },
    rate: { type: 'string', default: 'auto' },
    help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) {
    console.log(`bun run audio [file or directory] [--out directory] [--rate auto|source|16000]
By default, the tool scans assets recursively and writes the results to generated-audio.
auto     downsample to 16 kHz if every channel has an SDR of at least ${threshold} dB
source   keep the original sample rate
16000    downsample recordings above 16 kHz to 16 kHz
Supported extensions ${[...extensions].join(' ')}
For a single file, FFmpeg detects the format.`);
    return;
  }
  if (positionals.length > 1 || !['auto', 'source', '16000'].includes(values.rate)) {
    throw new Error('Invalid options. Run bun run audio --help');
  }
  const input = resolve(positionals[0] ?? 'assets');
  const out = resolve(values.out);
  const folder = statSync(input).isDirectory();
  const root = folder ? input : dirname(input);
  if (folder && root === out) throw new Error('Choose a separate output directory');
  let done = 0, cached = 0, errors = 0, before = 0, after = 0;
  for (const file of folder ? scan(root, out) : [input]) {
    try {
      const result = convert(file, { root, out, rate: values.rate });
      const src = statSync(file).size, dest = statSync(result.output).size;
      console.log(result.cached ? 'Cache hit' : 'FLAC', relative(process.cwd(), result.output), src, '→', dest, 'B');
      done++;
      if (result.cached) cached++;
      before += src;
      after += dest;
    } catch (error) {
      console.error(file, error.message);
      errors++;
    }
  }
  const change = before ? ((after / before - 1) * 100).toFixed(1) + '%' : '';
  console.log(`Processed ${done}, cache hits ${cached}, errors ${errors}. ${before} → ${after} B ${change}`);
  if (errors) process.exitCode = 1;
}

if (import.meta.main) {
  try { main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
