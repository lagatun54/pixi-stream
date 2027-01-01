import { bundleBlockBytes, bundleHeaderBytes, bundleObjectKey, bundleSignature, bundleVersion, maxBundleBytes } from '../src/bundleFormat.ts';

// Encode one independent LZ4 block. Keep five final literals and start the
// last match at least twelve bytes before the end for reference decoders.
function compressBlock(source, positions) {
  const size = source.length;
  if (size < 13) return source;
  positions.fill(-1);
  const input = new DataView(source.buffer, source.byteOffset, size);
  const output = new Uint8Array(size + Math.floor(size / 255) + 16);
  let written = 0;
  let anchor = 0;
  let cursor = 0;

  function writeLength(length) {
    while (length >= 255) {
      output[written++] = 255;
      length -= 255;
    }
    output[written++] = length;
  }

  function writeLiterals(token, end) {
    const length = end - anchor;
    output[written++] = (Math.min(length, 15) << 4) | token;
    if (length >= 15) writeLength(length - 15);
    output.set(source.subarray(anchor, end), written);
    written += length;
  }

  while (cursor <= size - 12) {
    const value = input.getUint32(cursor, true);
    const hash = Math.imul(value, 0x9e3779b1) >>> 16;
    const candidate = positions[hash];
    positions[hash] = cursor;
    const distance = cursor - candidate;
    if (candidate < 0 || distance > 65535 || input.getUint32(candidate, true) !== value) {
      cursor++;
      continue;
    }

    let length = 4;
    while (cursor + length < size - 5 && source[candidate + length] === source[cursor + length]) length++;
    writeLiterals(Math.min(length - 4, 15), cursor);
    output[written++] = distance & 255;
    output[written++] = distance >>> 8;
    if (length >= 19) writeLength(length - 19);
    cursor += length;
    anchor = cursor;
  }
  writeLiterals(0, size);
  return written < size ? output.slice(0, written) : source;
}

export function encodePixiBundle(catalog, objects) {
  const manifest = new TextEncoder().encode(JSON.stringify(catalog));
  const keys = new Set(catalog.files.map(file => bundleObjectKey(file.url)));
  const sources = [...keys].map(key => objects.get(key));
  const decodedSize = sources.reduce((size, source) => size + source.length, manifest.length);
  if (decodedSize > maxBundleBytes) throw new Error('Bundle exceeds 256 MiB');

  const blocks = [];
  const positions = new Int32Array(65536);
  for (const source of sources) {
    for (let offset = 0; offset < source.length; offset += bundleBlockBytes) {
      blocks.push(compressBlock(source.subarray(offset, offset + bundleBlockBytes), positions));
    }
  }
  const tableOffset = bundleHeaderBytes + manifest.length;
  const dataOffset = tableOffset + 4 * blocks.length;
  const storedSize = blocks.reduce((size, block) => size + block.length, dataOffset);
  if (storedSize > maxBundleBytes) throw new Error('Bundle exceeds 256 MiB');

  const data = new Uint8Array(storedSize);
  const header = new DataView(data.buffer);
  data.set(bundleSignature);
  data[bundleSignature.length] = bundleVersion;
  header.setUint32(8, manifest.length, true);
  data.set(manifest, bundleHeaderBytes);
  let offset = dataOffset;
  for (const [index, block] of blocks.entries()) {
    header.setUint32(tableOffset + index * 4, block.length, true);
    data.set(block, offset);
    offset += block.length;
  }
  return data;
}
