const bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const rates = [44100, 48000, 32000];

export function mp3Frame(header) {
  if (header >>> 17 !== 0x7ffd) return;
  const kbps = bitrates[(header >>> 12) & 15];
  const rate = rates[(header >>> 10) & 3];
  if (!kbps || !rate) return;
  const size = Math.floor(144000 * kbps / rate) + ((header >>> 9) & 1);
  const channels = ((header >>> 6) & 3) === 3 ? 1 : 2;
  const headerBytes = (header & 0x10000 ? 4 : 6) + (channels === 1 ? 17 : 32);
  return { size, channels, headerBytes };
}

export function mp3Layout(data) {
  let offset = 0;
  let end = data.length;
  if (data.toString('ascii', 0, 3) === 'ID3') {
    if (end < 10 || data.subarray(6, 10).some(byte => byte >= 128)) return;
    offset = 10 + data.subarray(6, 10).reduce((size, byte) => size * 128 + byte, 0);
    if (data[3] === 4 && (data[5] & 16)) offset += 10;
  }
  if (end >= 128 && data.toString('ascii', end - 128, end - 125) === 'TAG') end -= 128;
  const prefix = offset;
  const tags = offset + data.length - end;
  let frames = 0;
  let headers = 0;
  let index = 0;
  let audio = 0;
  let payload = 0;
  let previousEnd = 0;
  while (offset + 4 <= end) {
    const header = data.readUInt32BE(offset);
    const frame = mp3Frame(header);
    if (!frame) return;
    const { size, channels } = frame;
    const side = offset + ((header & 0x10000) ? 4 : 6);
    const main = offset + frame.headerBytes;
    if (offset + size > end || main > offset + size) return;

    // Each granule/channel has a 59-bit record starting with part2_3_length.
    const reservoir = data.readUInt16BE(side) >>> 7;
    let bits = 0;
    for (let record = 0; record < channels * 2; record++) {
      const start = (channels === 1 ? 18 : 20) + record * 59;
      const word = data.readUIntBE(side + (start >>> 3), 3);
      bits += (word >>> (12 - (start & 7))) & 4095;
    }
    const marker = data.toString('ascii', main, main + 4);
    if (!frames && !bits && !reservoir && (marker === 'Info' || marker === 'Xing')) {
      index = size;
    } else {
      headers += main - offset;
      // Main data may start in a previous frame. Count each occupied byte once.
      const start = payload - reservoir;
      const occupied = Math.ceil(bits / 8);
      payload += offset + size - main;
      if (start < previousEnd || start + occupied > payload) return;
      previousEnd = start + occupied;
      audio += occupied;
    }
    frames++;
    offset += size;
  }
  if (offset === end && audio) return { frames, prefix, tags, index, headers, audio, spare: payload - audio };
}
