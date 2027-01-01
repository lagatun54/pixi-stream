import { mp3Frame, mp3Layout } from './mp3-layout.mjs';

// MPEG-1 Layer III uses 1152 samples per frame. The decoder adds 529 samples
// to the encoder delay recorded in the Xing/LAME gapless fields.
const samples = 1152;
const decoderDelay = 529;

export function trimMp3(data, start, end, leading) {
  const layout = mp3Layout(data);
  if (!layout?.index) return;
  const header = Buffer.from(data.subarray(layout.prefix, layout.prefix + layout.index));
  const index = mp3Frame(header.readUInt32BE()).headerBytes;
  if (header.readUInt32BE(index + 4) !== 15 || index + 156 > header.length) return;
  const offsets = [layout.prefix + layout.index];
  for (let i = 1; i < layout.frames; i++) {
    const pos = offsets.at(-1);
    offsets.push(pos + mp3Frame(data.readUInt32BE(pos)).size);
  }
  // Keep up to four frames for the bit reservoir and synthesis filter history.
  const first = Math.max(0, Math.ceil((start + leading - decoderDelay - 4095) / samples));
  const last = Math.ceil((end + leading) / samples);
  if (last >= offsets.length) return;
  const delay = start + leading - first * samples - decoderDelay;
  const padding = last * samples - end - leading + decoderDelay;
  if (delay < 0 || delay > 4095 || padding > 4095) return;
  const audio = Buffer.from(data.subarray(offsets[first], offsets[last]));
  if (first) {
    // Preserve the main data needed by later frames. Silence only the hidden
    // preroll frames whose reservoir references point outside the clip.
    let available = 0;
    for (let i = first; i < Math.floor((start + leading) / samples); i++) {
      const pos = offsets[i] - offsets[first];
      const frame = mp3Frame(audio.readUInt32BE(pos));
      if (!(audio[pos + 1] & 1)) return;
      if ((audio.readUInt16BE(pos + 4) >>> 7) > available) {
        audio.fill(0, pos + 4, pos + frame.headerBytes);
        audio.writeUInt16BE(Math.min(available, 511) << 7, pos + 4);
      }
      available += frame.size - frame.headerBytes;
    }
  }
  const bytes = header.length + audio.length;
  header.writeUInt32BE(last - first, index + 8);
  header.writeUInt32BE(bytes, index + 12);
  for (let i = 0; i < 100; i++) {
    const frame = first + Math.floor((last - first) * i / 100);
    const pos = header.length + offsets[frame] - offsets[first];
    header[index + 16 + i] = Math.min(255, Math.floor(256 * pos / bytes));
  }
  const lame = index + 120;
  header.writeUIntBE((delay << 12) | padding, lame + 21, 3);
  header.writeUInt32BE(bytes, lame + 28);
  // The original audio and tag checksums no longer describe this excerpt.
  header.fill(0, lame + 32, lame + 36);
  return Buffer.concat([header, audio]);
}
