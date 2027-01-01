import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { brotliCompress, brotliDecompress, constants } from 'node:zlib';
import { mp3Frame, mp3Layout } from './mp3-layout.mjs';

const compress = promisify(brotliCompress);
const decompress = promisify(brotliDecompress);
const digest = data => createHash('sha256').update(data).digest();
const signature = Buffer.from('BRP1');
const invalid = 'Invalid or damaged MP3 archive.';
const limit = 64 * 1024 ** 2;

export function isArchive(data) {
  return data.subarray(0, signature.length).equals(signature);
}

export async function packMp3(data, layout) {
  const { frames, prefix } = layout;
  const stride = Math.ceil(frames / 8);
  const width = mp3Frame(data.readUInt32BE(prefix)).headerBytes;
  const planes = Buffer.alloc(width * 8 * stride);
  const payload = [];
  let pos = prefix;
  for (let i = 0; i < frames; i++) {
    const { headerBytes, size } = mp3Frame(data.readUInt32BE(pos));
    if (headerBytes !== width) throw new Error('MP3 archive requires consistent frame headers.');
    for (let bit = 0; bit < width * 8; bit++) {
      const value = (data[pos + (bit >> 3)] >> (7 - bit % 8)) & 1;
      planes[bit * stride + (i >> 3)] |= value << (7 - i % 8);
    }
    payload.push(data.subarray(pos + width, pos + size));
    pos += size;
  }
  const meta = Buffer.alloc(9);
  meta.writeUInt32BE(prefix);
  meta.writeUInt32BE(frames, 4);
  meta[8] = width;
  const block = Buffer.concat([meta, data.subarray(0, prefix), planes, ...payload, data.subarray(pos)]);
  const packed = await compress(block, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } });
  return Buffer.concat([signature, digest(data), packed]);
}

export async function unpackMp3(archive) {
  const block = await decompress(archive.subarray(36), { maxOutputLength: limit + 64 }).catch(() => {
    throw new Error(invalid);
  });
  if (block.length < 9) throw new Error(invalid);
  const prefix = block.readUInt32BE();
  const frames = block.readUInt32BE(4);
  const width = block[8];
  const stride = Math.ceil(frames / 8);
  const offset = 9 + prefix;
  let pos = offset + width * 8 * stride;
  if (!frames || frames > 30000 || ![21, 23, 36, 38].includes(width) || pos > block.length) {
    throw new Error(invalid);
  }
  const parts = [block.subarray(9, offset)];
  for (let i = 0; i < frames; i++) {
    const header = Buffer.alloc(width);
    for (let bit = 0; bit < width * 8; bit++) {
      const value = (block[offset + bit * stride + (i >> 3)] >> (7 - i % 8)) & 1;
      header[bit >> 3] |= value << (7 - bit % 8);
    }
    const frame = mp3Frame(header.readUInt32BE());
    if (!frame || frame.headerBytes !== width || pos + frame.size - width > block.length) throw new Error(invalid);
    const end = pos + frame.size - width;
    parts.push(header, block.subarray(pos, end));
    pos = end;
  }
  parts.push(block.subarray(pos));
  const result = Buffer.concat(parts);
  if (result.length > limit || !digest(result).equals(archive.subarray(4, 36)) || !mp3Layout(result)) {
    throw new Error(invalid);
  }
  return result;
}
