import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { BufferSource, Input, MP4 } from 'mediabunny';
import { exportTrack } from '../studio/video-convert.js';

const ffmpeg = spawnSync('ffmpeg', ['-encoders'], { encoding: 'utf8' });
const skip = ffmpeg.status !== 0 || !ffmpeg.stdout.includes('libx264');
function movie(audio = true) {
  return execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=128x72:duration=1',
    ...(audio ? ['-f', 'lavfi', '-i', 'sine=frequency=450:duration=1', '-c:a', 'aac'] : []),
    '-c:v', 'libx264', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', '-']);
}

async function split(bytes, mode) {
  const input = new Input({ source: new BufferSource(bytes), formats: [MP4] });
  try {
    return await exportTrack(input, mode, () => {});
  } finally { input.dispose(); }
}

function packets(bytes, type) {
  return execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-map', '0:' + type, '-c', 'copy', '-f', 'hash', '-'],
    { input: new Uint8Array(bytes), encoding: 'utf8' });
}

test('track export preserves video or AAC packets and drops the other track', { skip }, async () => {
  const file = movie();
  for (const [mode, format, type] of [['silent', 'mp4', 'v'], ['extract', 'm4a', 'a']]) {
    const { data, extension } = await split(file, mode);
    assert.equal(extension, format);
    const output = new Input({ source: new BufferSource(data), formats: [MP4] });
    try {
      assert.equal((await output.getTracks()).length, 1);
      assert.equal(packets(data, type), packets(file, type));
    } finally { output.dispose(); }
  }
});

test('track export explains when there is no audio to remove or extract', { skip }, async () => {
  const file = movie(false);
  for (const mode of ['silent', 'extract']) await assert.rejects(split(file, mode), /no audio track/);
});
