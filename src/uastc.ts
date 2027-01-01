import { decompress } from 'fzstd';

export type Target = 'bc7-rgba-unorm' | 'astc-4x4-unorm' | 'rgba8unorm';
const signature = [171, 75, 84, 88, 32, 50, 48, 187, 13, 10, 26, 10];

// This is the single-level, 2D sRGB UASTC profile produced by scripts/textures.mjs.
// Use the same check in Vite and at runtime, before allocating decoder memory.
export function readUastc(file: Uint8Array) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const u64 = (offset: number) => Number(view.getBigUint64(offset, true));
  if (file.length < 104 || signature.some((byte, i) => byte !== file[i])) {
    throw new Error('Invalid KTX2 header');
  }
  const width = u32(20), height = u32(24), compression = u32(44);
  const dfd = u32(48), dfdLength = u32(52);
  if (u32(12) !== 0 || u32(16) !== 1 || !width || !height || width > 8192 || height > 8192
    || u32(28) || u32(32) || u32(36) !== 1 || u32(40) !== 1 || (compression !== 0 && compression !== 2)
    || dfd < 104 || dfdLength < 44 || dfd + dfdLength > file.length
    || file[dfd + 12] !== 166 || file[dfd + 14] !== 2 || file[dfd + 15] !== 0) {
    throw new Error('Unsupported KTX2 profile');
  }
  const blocks = Math.ceil(width / 4) * Math.ceil(height / 4);
  const offset = u64(80), length = u64(88);
  if (offset < dfd + dfdLength || !length || offset + length > file.length
    || u64(96) !== blocks * 16 || (!compression && length !== blocks * 16)) {
    throw new Error('Invalid KTX2 level');
  }
  return { width, height, blocks, compression, level: file.subarray(offset, offset + length) };
}

export function unpack(file: Uint8Array) {
  const { width, height, blocks, compression, level } = readUastc(file);
  const data = compression ? decompress(level) : level;
  if (data.length !== blocks * 16) throw new Error('Invalid UASTC block count');
  return { width, height, data };
}

export async function createDecoder(target: Target, binary: ArrayBuffer) {
  // The Khronos modules reserve page zero. BC7 and ASTC overwrite their input.
  const page = 65536;
  const memory = new WebAssembly.Memory({ initial: 2 });
  const { instance } = await WebAssembly.instantiate(binary, { env: { memory } });
  const rgba = target === 'rgba8unorm';
  const run = instance.exports[rgba ? 'decode' : 'transcode'];
  if (typeof run !== 'function') throw new Error('Invalid UASTC module');

  return (file: Uint8Array | ReturnType<typeof unpack>, frame?: number[]) => {
    const sheet = file instanceof Uint8Array ? unpack(file) : file;
    const [y, width, height, x = 0] = frame ?? [0, sheet.width, sheet.height];
    if (frame && (![3, 4].includes(frame.length) || x < 0 || x % 4 || !frame.every(Number.isInteger) || y < 0 || y % 4
      || width < 1 || height < 1 || x + width > sheet.width || y + height > sheet.height)) {
      throw new Error('Invalid KTX2 frame');
    }
    const rowBytes = Math.ceil(width / 4) * 16;
    const stride = Math.ceil(sheet.width / 4) * 16;
    const blocks = Math.ceil(width / 4) * Math.ceil(height / 4);
    const inputBytes = blocks * 16;
    const outputBytes = rgba ? width * height * 4 : inputBytes;
    const outputStart = rgba ? page + inputBytes : page;
    const end = outputStart + (rgba ? width * Math.ceil(height / 4) * 16 : outputBytes);
    if (end > memory.buffer.byteLength) memory.grow(Math.ceil((end - memory.buffer.byteLength) / page));

    const input = new Uint8Array(memory.buffer, page, inputBytes);
    for (let dest = 0, src = y / 4 * stride + x * 4; dest < inputBytes; dest += rowBytes, src += stride) {
      input.set(sheet.data.subarray(src, src + rowBytes), dest);
    }
    const status = rgba ? run(width, height) : run(blocks);
    if (status !== 0) throw new Error('UASTC transcoding failed');
    // Detach the result from the reused scratch space before the next request.
    const pixels = new Uint8Array(memory.buffer.slice(outputStart, outputStart + outputBytes));
    return { width, height, format: target, pixels };
  };
}

export type Decoded = ReturnType<Awaited<ReturnType<typeof createDecoder>>>;
