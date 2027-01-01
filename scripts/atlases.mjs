import { encodeKtx2 } from './textures.mjs';
import { execFileSync } from 'node:child_process';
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
function makeStrip(items, side) {
  const width = side || Math.max(...items.map(item => item.width));
  const height = side || items.at(-1).y + items.at(-1).rows * 4;
  const stride = width * 4;
  const raw = Buffer.alloc(stride * height / 4);
  for (const { data, width: w, rows, x = 0, y: top } of items) {
    let y = top / 4;
    const blocks = zstdDecompressSync(data.subarray(184));
    if (!x && !y) raw.fill(blocks.subarray(0, 16));
    const pitch = Math.ceil(w / 4) * 16;
    if (blocks.length !== rows * pitch) throw new Error('Invalid UASTC strip dimensions');
    for (let row = 0; row < rows; row++, y++) {
      const start = row * pitch;
      blocks.copy(raw, y * stride + x * 4, start, start + pitch);
      // Fill unused columns with a valid block from the same texture.
      if (!side && w < width) raw.fill(blocks.subarray(0, 16), y * stride + w * 4, (y + 1) * stride);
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

// Shelf packing in four-pixel steps keeps UASTC frames independently decodable.
export function squareSheets(items, side, padding = 0, alignment = 4) {
  const sheets = [];
  const advance = value => Math.ceil((value + padding) / alignment) * alignment;
  for (const item of items.slice().sort((a, b) => b.height - a.height || b.width - a.width)) {
    if (item.width > side || item.height > side) continue;
    let placed = false;
    for (const sheet of sheets) {
      let row = sheet.rows.find(r => r.height >= item.height && r.x + item.width <= side);
      if (!row && sheet.bottom + item.height <= side) {
        row = { x: 0, y: sheet.bottom, height: item.height };
        sheet.rows.push(row);
        sheet.bottom += advance(item.height);
      }
      if (!row) continue;
      sheet.frames.push({ ...item, x: row.x, y: row.y });
      row.x += advance(item.width);
      placed = true;
      break;
    }
    if (!placed) {
      const height = item.height;
      sheets.push({ rows: [{ x: advance(item.width), y: 0, height }], bottom: advance(height), frames: [{ ...item, x: 0, y: 0 }] });
    }
  }
  return sheets.map(sheet => sheet.frames);
}

export function packTextures(files, stages, side = 0, padding = 0) {
  const groups = new Map();
  for (const { name, data } of files) {
    const width = data.readUInt32LE(20), height = data.readUInt32LE(24);
    if ((!side && (width > 256 || height > 256 || width % 4)) || data.readUInt32LE(44) !== 2
      || data.readBigUInt64LE(80) !== 184n || data.readUInt32LE(48) !== 104) continue;
    const id = name.slice(0, -5);
    const stage = stages.findIndex(list => list.includes(id));
    const key = (side ? 'sheet' : stage >= 0 ? 'stage' + stage : 'dir:' + dirname(name)) + ':' + data.subarray(104, 148).toString('hex');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ name, data, width, height, rows: Math.ceil(height / 4) });
  }

  const frames = new Map();
  for (const group of groups.values()) {
    if (side) {
      for (const items of squareSheets(group, side, padding)) {
        const key = hash(Buffer.concat([Buffer.from('square-v1-' + side + (padding ? '-' + padding : '')), ...items.map(item => item.data)]));
        const file = join('generated-textures', 'strips', key + '.ktx2');
        if (!existsSync(file)) save(file, makeStrip(items, side));
        for (const { name, x, y, width, height } of items) frames.set(name, { file, x, y, width, height });
      }
      continue;
    }
    group.sort((a, b) => a.width - b.width);
    // At most 256 KiB of uncompressed blocks per strip.
    for (let start = 0; start < group.length;) {
      const items = [];
      let y = 0;
      while (start < group.length) {
        const next = group[start];
        const height = y + next.rows * 4;
        if (height > 8192 || height * next.width > 256 * 1024) break;
        const item = group[start++];
        items.push({ ...item, y });
        y += Math.ceil((item.height + padding) / 4) * 4;
      }
      if (items.length < 2) continue;
      const key = hash(Buffer.concat([Buffer.from('strip-v1' + (padding ? '-' + padding : '')), ...items.map(item => item.data)]));
      const file = join('generated-textures', 'strips', key + '.ktx2');
      if (!existsSync(file)) save(file, makeStrip(items));
      if (statSync(file).size >= items.reduce((sum, item) => sum + item.data.length, 0)) continue;
      for (const { name, width, height, y } of items) {
        frames.set(name, { file, y, width, height });
      }
    }
  }
  return frames;
}

export function resizeSources(sources, settings) {
  const jobs = [];
  const resized = sources.map(source => {
    const { group, original } = source;
    const scale = settings.atlases[group]?.scale ?? 100;
    if (scale === 100 || !(source.raster || (source.encode && source.format === '.ktx2'))) return source;
    const png = readFileSync(original);
    const dimension = offset => Math.max(1, Math.round(png.readUInt32BE(offset) * scale / 100));
    const file = join('generated-textures', 'strips', hash(png) + '-' + scale + '.png');
    if (!existsSync(file)) jobs.push({ file, input: original, width: dimension(16), height: dimension(20) });
    return { ...source, input: file };
  });
  if (jobs.length) execFileSync(process.execPath, ['scripts/raster.mjs'], { input: JSON.stringify(jobs) });
  return resized;
}

// Align the frame origin, leaving the replicated pixels outside the game frame.
export function sheetGeometry({ format, border, extrude, size, padding }, imported = false) {
  const alignment = format === 'ktx2' ? 4 : 1;
  const inset = Math.ceil((border + extrude) / alignment) * alignment;
  const available = (size || (imported ? 4096 : 512)) - inset - border - extrude;
  return { alignment, inset, available, gap: padding + 2 * extrude };
}

export function packRaster(sources, settings) {
  const entries = [], frames = new Map(), jobs = [], buckets = new Map();
  for (const { name, original, input = original, group, detached } of sources) {
    const config = settings.atlases[group];
    const png = readFileSync(input);
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    const entry = { name, group, file: input, bytes: width * height * 4 };
    entries.push(entry);
    const { available } = sheetGeometry(config, group.startsWith('Atlases/'));
    const pack = !detached && config.enabled && !config.excluded.includes(original) && width <= available && height <= available;
    const key = pack ? group : original;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ entry, original: input, width, height, digest: hash(png), pack });
  }
  for (const items of buckets.values()) {
    const { entry, pack } = items[0];
    const config = settings.atlases[entry.group];
    const { size, background, quality, border, extrude } = config;
    const imported = entry.group.startsWith('Atlases/');
    const { alignment, inset, available, gap } = sheetGeometry(config, imported);
    const ktx = config.format === 'ktx2';
    const format = ktx ? 'png' : config.format;
    const sheets = pack ? squareSheets(items, available, gap, alignment) : [[{ ...items[0], x: 0, y: 0 }]];
    for (const batch of sheets) {
      const atlas = pack && (imported || size || batch.length > 1 || border || extrude);
      if (!atlas && format === 'png') {
        if (ktx) batch[0].entry.file = encodeKtx2(batch[0].original);
        continue;
      }
      const offset = atlas ? inset : 0;
      const repeat = atlas ? extrude : 0;
      const margins = atlas ? inset + border + extrude : 0;
      const width = atlas && size ? size : margins + Math.max(...batch.map(i => i.x + i.width));
      const height = atlas && size ? size : margins + Math.max(...batch.map(i => i.y + i.height));
      const layers = batch.map(item => ({ input: item.original, left: item.x + offset - repeat, top: item.y + offset - repeat }));
      const key = hash(JSON.stringify(['raster-v3', format, background, quality, width, height, offset, repeat, batch.map(i => [i.digest, i.x, i.y])]));
      const file = join('generated-textures', 'strips', key + '.' + format);
      if (!existsSync(file)) jobs.push({ width, height, layers, file, format, quality, background, extrude: repeat });
      if (!atlas) batch[0].entry.file = file;
      else for (const item of batch) {
        frames.set(item.entry.name, {
          file, x: item.x + offset, y: item.y + offset, width: item.width, height: item.height,
          sheetWidth: width, sheetHeight: height, ...(ktx ? { preview: file } : {}),
        });
      }
    }
  }
  if (jobs.length) execFileSync(process.execPath, ['scripts/raster.mjs'], { input: JSON.stringify(jobs) });
  const encoded = new Map();
  for (const frame of frames.values()) {
    if (!frame.preview) continue;
    if (!encoded.has(frame.preview)) encoded.set(frame.preview, encodeKtx2(frame.preview));
    frame.file = encoded.get(frame.preview);
  }
  return { entries, frames };
}
