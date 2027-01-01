// Run the WASM encoder outside the synchronous catalog builder. The model
// can only reference its own bytes, never other files from the build host.
import sharp from 'sharp';
import { readGlb, writeGlb } from './models.mjs';
import { pack } from 'gltfpack';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { readFileSync, writeFileSync } from 'node:fs';

const [mode, precision, triangles, quality, error] = process.argv.slice(2);
const input = readFileSync(0);
const args = ['-i', 'model.glb', '-o', 'packed.glb', '-kn', '-km', '-ke'];
const geometry = ['-vp', precision];
const simplify = Number(triangles) < 100;
if (simplify) {
  geometry.push('-si', String(Number(triangles) / 100), '-se', error, '-slb');
}

async function encode(flags) {
  let result;
  await pack([...args, ...flags], {
    read(path) { return path === 'model.glb' ? input : null; },
    write(path, bytes) {
      if (path === 'packed.glb') result = Buffer.from(bytes);
    },
  });
  if (!result) throw new Error('Could not compress the model.');
  return result;
}

const compression = mode === 'high' ? '-cc' : '-c';
let result = await encode([compression, ...geometry]);
// For small meshes the Meshopt buffer metadata can outweigh the compressed data.
// Bound the second pass by geometry size, even if the GLB has large images.
if (simplify && readGlb(result).json.buffers[1]?.byteLength <= 64 * 1024) {
  const quantized = await encode(geometry);
  if (quantized.length < result.length) result = quantized;
}
// A small detail can span less than one quantization step of the whole model.
// Retry with full precision before letting a collapsed face reach the renderer.
await MeshoptDecoder.ready;
if (hasCollapsedFaces(result)) {
  result = await encode([compression, '-noq']);
  if (hasCollapsedFaces(result)) result = input;
}
writeFileSync(1, result === input ? input : await compressImages(result, Number(quality)));

function hasCollapsedFaces(data) {
  const { json, bin } = readGlb(data);
  function attribute(index) {
    const accessor = json.accessors[index];
    const view = json.bufferViews[accessor.bufferView];
    const packed = view.extensions?.EXT_meshopt_compression;
    const range = packed ?? view;
    const start = range.byteOffset ?? 0;
    let bytes = bin.subarray(start, start + range.byteLength);
    if (packed) {
      const decoded = new Uint8Array(packed.count * packed.byteStride);
      MeshoptDecoder.decodeGltfBuffer(decoded, packed.count, packed.byteStride, bytes, packed.mode, packed.filter);
      bytes = decoded;
    }
    // gltfpack emits unsigned indices and either quantized or floating-point positions.
    const Type = accessor.componentType === 5126 ? Float32Array
      : accessor.componentType === 5125 ? Uint32Array : Uint16Array;
    const offset = accessor.byteOffset ?? 0;
    const length = (bytes.byteLength - offset) / Type.BYTES_PER_ELEMENT;
    const values = new Type(bytes.buffer, bytes.byteOffset + offset, length);
    const stride = view.byteStride ? view.byteStride / Type.BYTES_PER_ELEMENT : 3;
    return { values, stride, count: accessor.count };
  }
  for (const mesh of json.meshes) {
    for (const primitive of mesh.primitives) {
      if ((primitive.mode ?? 4) !== 4) continue;
      const { values: xyz, stride, count } = attribute(primitive.attributes.POSITION);
      const indices = primitive.indices === undefined ? null : attribute(primitive.indices);
      const length = indices?.count ?? count;
      for (let i = 0; i < length; i += 3) {
        const a = (indices ? indices.values[i] : i) * stride;
        const b = (indices ? indices.values[i + 1] : i + 1) * stride;
        const c = (indices ? indices.values[i + 2] : i + 2) * stride;
        const ux = xyz[b] - xyz[a], uy = xyz[b + 1] - xyz[a + 1], uz = xyz[b + 2] - xyz[a + 2];
        const vx = xyz[c] - xyz[a], vy = xyz[c + 1] - xyz[a + 1], vz = xyz[c + 2] - xyz[a + 2];
        const area = Math.abs(uy * vz - uz * vy) + Math.abs(uz * vx - ux * vz) + Math.abs(ux * vy - uy * vx);
        if (!Number.isFinite(area) || area === 0) return true;
      }
    }
  }
  return false;
}

// gltfpack's WASM build cannot encode WebP. Work on its packed buffer so
// unused images have already been removed and all views are disjoint.
async function compressImages(data, quality) {
  const { json, bin } = readGlb(data);
  if (!json.images?.length) return data;
  const replacements = new Map();
  for (const [index, image] of json.images.entries()) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(image.mimeType)) continue;
    const view = json.bufferViews[image.bufferView];
    if (view?.buffer !== 0) continue;
    const start = view.byteOffset ?? 0;
    const original = bin.subarray(start, start + view.byteLength);
    const webp = await sharp(original, { limitInputPixels: 8192 ** 2 })
      .webp({ quality, alphaQuality: 100 }).toBuffer();
    if (webp.length >= original.length) continue;
    replacements.set(view, webp);
    image.mimeType = 'image/webp';
    for (const texture of json.textures ?? []) {
      if (texture.source !== index) continue;
      texture.extensions ??= {};
      texture.extensions.EXT_texture_webp = { source: index };
      delete texture.source;
    }
  }
  if (!replacements.size) return data;
  for (const key of ['extensionsUsed', 'extensionsRequired']) {
    json[key] = [...new Set([...(json[key] ?? []), 'EXT_texture_webp'])];
  }

  // Meshopt offsets point into the physical BIN chunk. Its fallback
  // buffer uses independent offsets that must stay unchanged.
  const ranges = json.bufferViews.flatMap(view => [
    view, view.extensions?.EXT_meshopt_compression, view.extensions?.KHR_meshopt_compression,
  ]).filter(range => range?.buffer === 0);
  const parts = [];
  let length = 0;
  for (const range of ranges) {
    const start = range.byteOffset ?? 0;
    const bytes = replacements.get(range) ?? bin.subarray(start, start + range.byteLength);
    range.byteOffset = length;
    range.byteLength = bytes.length;
    const padding = Buffer.alloc((4 - bytes.length % 4) % 4);
    parts.push(bytes, padding);
    length += bytes.length + padding.length;
  }
  json.buffers[0].byteLength = length;
  const packed = writeGlb(json, parts, length);
  return packed.length < data.length ? packed : data;
}
