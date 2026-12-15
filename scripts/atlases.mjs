import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib';

const compress = data => zstdCompressSync(data, { params: { [constants.ZSTD_c_compressionLevel]: 19 } });
const hash = data => createHash('sha256').update(data).digest('hex').slice(0, 16);

function save(file, bytes) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = file + '.' + process.pid + '.tmp';
  writeFileSync(temp, bytes);
  renameSync(temp, file);
}

export function compressDecoders() {
  for (const name of ['bc7', 'astc', 'rgba8_srgb_v2']) {
    const file = 'uastc_' + name + '.wasm';
    const out = join('generated-textures', file + '.zst');
    const data = compress(readFileSync(join('src/vendor/uastc', file)));
    if (!existsSync(out) || !readFileSync(out).equals(data)) save(out, data);
  }
}

// Only repack files from our Basis encoder. Preserve the DFD, align each row to
// a 4x4 block, and never decode or requantize the UASTC data.
function makeStrip(items) {
  const width = Math.max(...items.map(item => item.width));
  const height = items.reduce((sum, item) => sum + item.rows * 4, 0);
  const stride = width * 4;
  const raw = Buffer.alloc(stride * height / 4);
  let y = 0;
  for (const { data, width: w, rows } of items) {
    const blocks = zstdDecompressSync(data.subarray(184));
    if (blocks.length !== rows * w * 4) throw new Error('Invalid UASTC strip dimensions');
    for (let row = 0; row < rows; row++, y++) {
      const start = row * w * 4;
      blocks.copy(raw, y * stride, start, start + w * 4);
      // Fill unused columns with a valid block from the same texture.
      if (w < width) raw.fill(blocks.subarray(0, 16), y * stride + w * 4, (y + 1) * stride);
    }
  }
  const header = Buffer.from(items[0].data.subarray(0, 184));
  const level = compress(raw);
  header.writeUInt32LE(width, 20);
  header.writeUInt32LE(height, 24);
  header.writeBigUInt64LE(BigInt(level.length), 88);
  header.writeBigUInt64LE(BigInt(raw.length), 96);
  return Buffer.concat([header, level]);
}

export function packTextures(files, stages) {
  const groups = new Map();
  for (const { name, data } of files) {
    const width = data.readUInt32LE(20), height = data.readUInt32LE(24);
    if (width > 256 || height > 256 || width % 4 || data.readUInt32LE(44) !== 2
      || data.readBigUInt64LE(80) !== 184n || data.readUInt32LE(48) !== 104) continue;
    const id = name.slice(0, -5);
    const stage = stages.findIndex(list => list.includes(id));
    const key = (stage >= 0 ? 'stage' + stage : 'dir:' + dirname(name)) + ':' + data.subarray(104, 148).toString('hex');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ name, data, width, height, rows: Math.ceil(height / 4) });
  }

  const frames = new Map();
  for (const group of groups.values()) {
    group.sort((a, b) => a.width - b.width);
    // At most 256 KiB of uncompressed blocks per strip.
    for (let start = 0; start < group.length;) {
      const items = [];
      let rows = 0;
      while (start < group.length) {
        const next = group[start];
        const height = (rows + next.rows) * 4;
        if (height > 8192 || height * next.width > 256 * 1024) break;
        const item = group[start++];
        items.push(item);
        rows += item.rows;
      }
      if (items.length < 2) continue;
      const key = hash(Buffer.concat([Buffer.from('strip-v1'), ...items.map(item => item.data)]));
      const file = join('generated-textures', 'strips', key + '.ktx2');
      if (!existsSync(file)) save(file, makeStrip(items));
      if (statSync(file).size >= items.reduce((sum, item) => sum + item.data.length, 0)) continue;
      let y = 0;
      for (const { name, width, height, rows } of items) {
        frames.set(name, { file, y, width, height });
        y += rows * 4;
      }
    }
  }
  return frames;
}
