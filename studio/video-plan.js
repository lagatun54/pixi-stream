const profiles = {
  light:    { resolution: 480, fps: 24, bitsPerPixel: 0.075 },
  balanced: { resolution: 720, fps: 30, bitsPerPixel: 0.085 },
  quality:  { resolution: 1080, fps: 30, bitsPerPixel: 0.11 },
};
const longSide = { 240: 426, 360: 640, 480: 854, 540: 960, 720: 1280, 1080: 1920, 1440: 2560, 2160: 3840 };
const formats = { avc: 'mp4', hevc: 'mp4', vp8: 'webm', vp9: 'webm', av1: 'webm' };
const minRate = 32_000;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function videoPlan(source, preset, device = {}, options = {}) {
  const { width, height, fps, bytes, duration } = source;
  check([width, height, fps, bytes, duration].every(n => Number.isFinite(n) && n > 0)
    && Math.min(width, height) >= 2, 'Invalid video dimensions or duration.');
  if (preset === 'auto') {
    preset = device.hardwareConcurrency <= 4 || device.deviceMemory <= 4 ? 'light' : 'balanced';
  }
  check(Object.hasOwn(profiles, preset), 'Invalid profile.');
  const profile = profiles[preset];
  const {
    resolution = profile.resolution, fps: cap = profile.fps, keyInterval = 5, codec = 'auto',
    mode = 'auto', kbps, quality, mib, audio = 'auto', mono = false, start = 0, end = duration,
  } = options;
  check(codec === 'auto' || Object.hasOwn(formats, codec), 'Invalid video codec.');
  check(Number.isInteger(resolution) && Object.hasOwn(longSide, resolution), 'Invalid resolution.');
  check(Number.isInteger(cap) && cap >= 1 && cap <= 60, 'Choose a frame rate from 1 to 60.');
  check(Number.isInteger(keyInterval) && keyInterval >= 1 && keyInterval <= 30, 'Keyframes must be 1–30 seconds apart.');
  check(['auto', 'mute', 32, 48, 64, 96, 128, 192, 256].includes(audio), 'Invalid audio bitrate.');
  check(Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start < end && end <= duration,
    'Choose a start and end within the video, with start before end.');
  const seconds = end - start;
  const scale = Math.min(1, longSide[resolution] / Math.max(width, height), resolution / Math.min(width, height));
  const even = side => Math.max(2, 2 * Math.min(Math.floor(side / 2), Math.round(side * scale / 2)));
  const w = even(width), h = even(height);
  const rate = Math.min(fps, cap);
  // Size targets need a known audio budget. Otherwise compatible tracks can be copied.
  const sound = !source.audio ? 'mute' : audio === 'auto' && (mode === 'size' || mono) ? 96 : audio;
  const audioRate = sound === 'mute' ? 0 : sound === 'auto' ? 128_000 : sound * 1000;
  let encoding, limit;
  if (mode === 'auto') {
    const budget = bytes * 8 / duration * 0.85 - audioRate;
    const target = w * h * rate * profile.bitsPerPixel;
    encoding = { bitrate: Math.round(Math.max(100_000, target * 0.45, Math.min(target, budget))) };
  } else if (mode === 'size') {
    check(Number.isFinite(mib) && mib >= 0.05 && mib <= 128, 'Set a size limit from 0.05 to 128 MiB.');
    limit = Math.floor(mib * 1024 ** 2);
    // Allow headroom for muxing, rate-control variance and short clips.
    const budget = Math.min(limit * 0.94 - 4096, bytes * 0.85);
    const bitrate = Math.floor(budget * 8 / seconds) - audioRate;
    check(bitrate >= minRate, 'Size limit too small. Shorten the clip or reduce audio bitrate.');
    encoding = { bitrate: Math.min(50_000_000, bitrate), bitrateMode: 'variable' };
  } else if (mode === 'quality') {
    check(Number.isInteger(quality) && quality >= 0 && quality <= 100, 'Choose quality from 0 to 100.');
    encoding = { quality: quality / 100 };
  } else {
    check(mode === 'variable' || mode === 'constant', 'Invalid bitrate mode.');
    check(Number.isInteger(kbps) && kbps >= 32 && kbps <= 50_000, 'Set video bitrate from 32 to 50,000 kbps.');
    encoding = { bitrate: kbps * 1000, bitrateMode: mode };
  }
  return {
    preset, width: w, height: h, fps: rate, keyInterval, codec, encoding, bitrate: encoding.bitrate,
    audio: sound, mono, start, end, duration: seconds, limit,
  };
}

export async function compressVideo(source, preset, device, encode, options = {}) {
  const first = videoPlan(source, preset, device, options);
  const light = videoPlan(source, 'light', device, options);
  const codec = first.codec === 'auto' ? 'avc' : first.codec;
  const attempts = [];
  if (first.preset !== 'light') attempts.push({ ...first, codec });
  attempts.push({ ...light, codec });
  if (first.codec === 'auto') attempts.push({ ...light, codec: 'vp8' });

  let failure;
  for (const attempt of attempts) {
    const plan = { ...attempt, format: formats[attempt.codec] };
    for (let pass = 1; pass <= 3; pass++) {
      let data;
      try {
        data = await encode({ ...plan, pass });
        check(data.byteLength, 'The encoder returned an empty file.');
      } catch (error) {
        if (pass > 1) throw error;
        failure = error;
        break;
      }
      if (!plan.limit || data.byteLength <= plan.limit) {
        return data.byteLength < source.bytes ? { ...plan, data } : null;
      }
      const lower = Math.floor(plan.bitrate * plan.limit / data.byteLength * 0.9);
      check(pass < 3 && lower >= minRate, 'Could not meet the size limit. Try a shorter clip or lower resolution.');
      plan.bitrate = lower;
      plan.encoding = { ...plan.encoding, bitrate: lower };
    }
  }
  throw failure;
}
