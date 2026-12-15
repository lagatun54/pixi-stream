import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const available = ['ffmpeg', 'ffprobe'].every(tool => spawnSync(tool, ['-version']).status === 0);
const lame = available && execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).includes('libmp3lame');
const script = fileURLToPath(new URL('../../../scripts/audio.mjs', import.meta.url));

test('WAV conversion keeps the original, verifies FLAC and reuses unchanged variants', { skip: !available }, t => {
  const cwd = mkdtempSync(join(tmpdir(), 'pixi-audio-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'assets', 'sounds'), { recursive: true });
  const wav = 'assets/sounds/coin 1.WAV';
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=600:duration=1', wav], { cwd });
  const convert = () => execFileSync(process.execPath, [script, '--rate', 'source'], { cwd, encoding: 'utf8' });
  const decode = file => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 's16le', '-'], { cwd });
  const original = decode(wav);
  convert();
  const dir = join(cwd, 'generated-audio/sounds');
  const files = readdirSync(dir).map(name => join(dir, name));
  assert.equal(files.length, 1);
  assert.deepEqual(decode(wav), original);
  assert.deepEqual(decode(files.find(name => name.endsWith('.flac'))), original);
  const times = () => files.map(file => statSync(file).mtimeMs);
  const before = times();
  assert.match(convert(), /cache hits 1/);
  assert.deepEqual(times(), before);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=800:duration=1', wav], { cwd });
  assert.match(convert(), /cache hits 0/);
  const updated = readdirSync(dir).map(name => join(dir, name)).find(path => !files.includes(path));
  assert.deepEqual(decode(updated), decode(wav));
});

test('auto chooses compact FLAC by signal and preserves a replacement with high frequencies', { skip: !available }, t => {
  const cwd = mkdtempSync(join(tmpdir(), 'pixi-effects-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = name => execFileSync(process.execPath, [fileURLToPath(new URL('../../../scripts/' + name + '.mjs', import.meta.url))], { cwd });
  run('sounds');
  // Simulate replacing a built-in effect with an unrelated high-frequency recording.
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=11000:duration=0.1',
    'assets/sounds/coin.wav'], { cwd });
  copyFileSync(join(cwd, 'assets/sounds/jump.wav'), join(cwd, 'assets/sounds/custom.wav'));
  run('audio');
  const dir = join(cwd, 'generated-audio/sounds');
  const variants = readdirSync(dir);
  const compact = variants.filter(file => file.endsWith('.16k.flac'));
  assert.equal(compact.length, 3);
  const coin = variants.find(name => name.startsWith('coin.'));
  const decode = path => execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 's16le', '-'], { cwd });
  assert.deepEqual(decode(join(dir, coin)), decode('assets/sounds/coin.wav'));
  assert.ok(!compact.some(file => file.startsWith('coin.')));
  for (const name of compact) {
    const file = join(dir, name);
    const rate = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=sample_rate', '-of', 'csv=p=0', file], { encoding: 'utf8' });
    assert.equal(rate.trim(), '16000');
    const original = 'assets/sounds/' + name.split('.')[0] + '.wav';
    const reference = execFileSync('ffmpeg', ['-v', 'error', '-i', original, '-af',
      'aresample=16000:filter_size=64:dither_method=none', '-f', 's16le', '-'], { cwd });
    assert.deepEqual(execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 's16le', '-']), reference);
  }
});

test('folder conversion handles nested sources, duplicate stems, cache and errors independently', { skip: !available }, t => {
  const cwd = mkdtempSync(join(tmpdir(), 'pixi-folder-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'in', 'music ♫ 1'), { recursive: true });
  const base = 'in/music ♫ 1/same';
  for (const suffix of ['.WAV', '.flac', '.aiff']) {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=12000:duration=0.25',
      '-ac', '2', base + suffix], { cwd });
  }
  writeFileSync(join(cwd, 'in', 'skip.txt'), 'skip');
  const run = () => spawnSync(process.execPath, [script, 'in', '-o', 'in/results'], { cwd, encoding: 'utf8' });
  assert.equal(run().status, 0);
  const dir = join(cwd, 'in/results/music ♫ 1');
  const files = readdirSync(dir);
  assert.equal(files.length, 3);
  for (const name of files) {
    const channels = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=sample_rate,channels',
      '-of', 'csv=p=0', join(dir, name)], { encoding: 'utf8' });
    assert.equal(channels.trim(), '44100,2');
  }
  writeFileSync(join(cwd, 'in', 'broken.wav'), 'invalid');
  const failed = run();
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /broken.wav/);
  assert.match(failed.stdout, /cache hits 3, errors 1/);
  assert.deepEqual(readdirSync(dir), files);
  assert.deepEqual(readdirSync(join(cwd, 'in/results')), ['music ♫ 1']);
  execFileSync(process.execPath, [script, base + '.WAV', '--rate', '16000', '--out', 'single'], { cwd });
  assert.match(readdirSync(join(cwd, 'single')).join(','), /^same\.WAV\.[a-f0-9]+\.16k\.flac$/);
});

test('optional MP3 build and single-file FLAC conversion accept the same recording', { skip: !lame }, t => {
  const cwd = mkdtempSync(join(tmpdir(), 'pixi-mp3-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'assets'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=9000:duration=0.25', 'assets/test.wav'], { cwd });
  const module = new URL('../../../scripts/audio.mjs', import.meta.url).href;
  const mp3 = execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { gameAudio } from ${JSON.stringify(module)}; console.log(gameAudio('assets/test.wav', 'mp3'))`],
    { cwd, encoding: 'utf8' }).trim();
  assert.match(mp3, /\.mp3$/);
  execFileSync(process.execPath, [script, mp3, '--out', 'result'], { cwd });
  const [file] = readdirSync(join(cwd, 'result'));
  assert.match(file, /\.flac$/);
  assert.ok(execFileSync('ffmpeg', ['-v', 'error', '-i', join('result', file), '-f', 's16le', '-'], { cwd }).length > 0);
});

test('sub-millisecond clicks never turn into empty FLACs or get reprocessed from nested output', { skip: !available }, t => {
  const cwd = mkdtempSync(join(tmpdir(), 'pixi-click-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'assets'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=600:duration=0.0007', 'assets/tick.wav'], { cwd });
  for (const dir of ['first', 'second']) {
    const out = join('assets', dir);
    const report = execFileSync(process.execPath, [script, '--out', out, '--rate', '16000'], { cwd, encoding: 'utf8' });
    assert.match(report, /Processed 1,/);
    const [file] = readdirSync(join(cwd, out));
    assert.ok(execFileSync('ffmpeg', ['-v', 'error', '-i', join(out, file), '-f', 's16le', '-'], { cwd }).length > 0);
  }
});
