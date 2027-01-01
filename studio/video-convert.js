import {
  BufferTarget, Conversion, FlacOutputFormat, Mp3OutputFormat, Mp4OutputFormat, Output, WavOutputFormat, WebMOutputFormat,
} from 'mediabunny';

const maxOutput = 128 * 1024 ** 2;
const formats = {
  mp4: () => new Mp4OutputFormat({ fastStart: false }),
  webm: () => new WebMOutputFormat(),
  mp3: () => new Mp3OutputFormat(),
  flac: () => new FlacOutputFormat(),
  wav: () => new WavOutputFormat(),
};

export async function convert(input, format, options, progress) {
  const target = new BufferTarget();
  const output = new Output({ target, format: formats[format]() });
  const conversion = await Conversion.init({ input, output, tracks: 'primary', showWarnings: false, tags: {}, ...options });
  if (!conversion.isValid || conversion.discardedTracks.some(track => track.reason !== 'discarded_by_user')) {
    await conversion.cancel();
    throw new Error(options.copy ? 'This track cannot be copied to the output format.'
      : 'Cannot encode these tracks with the selected settings. Try Auto codec or another browser.');
  }
  let tooLarge = false;
  target.on('write', ({ end }) => {
    if (end > maxOutput && !tooLarge) {
      tooLarge = true;
      void conversion.cancel().catch(() => {});
    }
  });
  let percent = 0;
  conversion.onProgress = fraction => {
    const next = Math.min(99, Math.floor(fraction * 100));
    if (next <= percent) return;
    percent = next;
    progress(percent);
  };
  try {
    await conversion.execute();
  } catch (error) {
    if (!tooLarge) throw error;
  }
  if (tooLarge) throw new Error('Output exceeds 128 MiB. Try a shorter clip.');
  return target.buffer;
}

export async function exportTrack(input, task, progress) {
  const video = await input.getPrimaryVideoTrack();
  const audio = await input.getPrimaryAudioTrack();
  if (!video) throw new Error('Select a file with a video track.');
  if (!audio) throw new Error('This video has no audio track.');
  const extract = task === 'extract';
  const codec = await (extract ? audio : video).getCodec();
  let format, mime;
  if (extract) {
    if (codec === 'aac') format = 'mp4';
    else if (['opus', 'vorbis'].includes(codec)) format = 'webm';
    else if (codec === 'mp3' || codec === 'flac') format = codec;
    else if (codec?.startsWith('pcm-')) format = 'wav';
    else throw new Error('This audio codec cannot be extracted without transcoding.');
    mime = format === 'mp3' ? 'audio/mpeg' : 'audio/' + format;
  } else {
    format = ['vp8', 'vp9', 'av1'].includes(codec) ? 'webm' : 'mp4';
    mime = 'video/' + format;
  }
  const data = await convert(input, format, {
    copy: { mode: 'forced', shiftTolerance: Infinity },
    video: { discard: extract }, audio: { discard: !extract },
  }, progress);
  if (!data.byteLength) throw new Error('The selected track is empty.');
  const extension = extract && format === 'mp4' ? 'm4a' : format;
  return { data, task, extension, mime, codec };
}
