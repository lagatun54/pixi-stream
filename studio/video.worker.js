import { BlobSource, BufferSource, Input, MP4, QTFF, Quality, WEBM } from 'mediabunny';
import { compressVideo } from './video-plan.js';
import { convert, exportTrack } from './video-convert.js';

async function encode(input, source, plan) {
  const { format, width, height, fps, start, end, mono } = plan;
  const mp4 = format === 'mp4';
  const audioCodec = mp4 ? 'aac' : 'opus';
  postMessage({ plan, progress: 0 });
  const trim = start > 0 || end < source.duration
    ? { start: source.offset + start, end: source.offset + end } : undefined;
  const copyAudio = plan.audio === 'auto' && source.audio === audioCodec && !trim;
  // Conversion checks WebCodecs support for the requested dimensions and codecs.
  return convert(input, format, {
    trim,
    video: {
      codec: plan.codec, width, height, fit: 'contain', allowTransformationMetadata: false,
      keyFrameInterval: plan.keyInterval,
      frameRate: fps < source.fps ? fps : undefined, quality: new Quality(plan.encoding),
      hardwareAcceleration: plan.preset !== 'light' && mp4 ? 'prefer-hardware' : 'no-preference',
    },
    audio: plan.audio === 'mute' ? { discard: true } : copyAudio ? { codec: audioCodec } : {
      codec: audioCodec, quality: new Quality({ bitrate: plan.audio === 'auto' ? 96_000 : plan.audio * 1000 }),
      sampleRate: 48000, numberOfChannels: mono ? 1 : Math.min(2, source.channels),
    },
  }, progress => postMessage({ plan, progress }));
}

async function measure(result) {
  const input = new Input({ source: new BufferSource(result.data), formats: [MP4, WEBM] });
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    if (!video || (result.audio !== 'mute' && !audio)) throw new Error('Missing output track.');
    const stats = await video.computePacketStats();
    if (!stats.packetCount) throw new Error('No video frames in the selected range.');
    result.videoKbps = Math.round(stats.averageBitrate / 1000);
    result.fps = stats.averagePacketRate;
  } finally {
    input.dispose();
  }
}

async function run(file, preset, options, task) {
  const input = new Input({ source: new BlobSource(file, { maxCacheSize: 4 * 1024 ** 2 }), formats: [MP4, QTFF, WEBM] });
  try {
    if (task === 'silent' || task === 'extract') {
      return await exportTrack(input, task, progress => postMessage({ progress }));
    }
    if (!self.VideoEncoder || !self.VideoDecoder) {
      throw new Error('WebCodecs is unavailable. Open Studio on localhost in a browser with video encoding support.');
    }
    const video = await input.getPrimaryVideoTrack();
    if (!video || !await video.canDecode()) throw new Error('This browser cannot decode the video track.');
    const audio = await input.getPrimaryAudioTrack();
    const offset = Math.max(0, await video.getFirstTimestamp());
    const source = {
      bytes: file.size, duration: await video.computeDuration() - offset, offset,
      width: await video.getDisplayWidth(), height: await video.getDisplayHeight(),
      fps: (await video.computePacketStats(120)).averagePacketRate,
      audio: audio ? await audio.getCodec() ?? 'unknown' : null, channels: await audio?.getNumberOfChannels() ?? 2,
    };
    return await compressVideo(source, preset, navigator, plan => encode(input, source, plan), options);
  } finally {
    input.dispose();
  }
}

self.onmessage = async ({ data: { file, preset, options, task } }) => {
  try {
    const result = await run(file, preset, options, task);
    if (result && !result.task) await measure(result);
    postMessage({ result }, result ? [result.data] : []);
  } catch (error) {
    postMessage({ error: error.message || 'Could not compress this video.' });
  }
};
