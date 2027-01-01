import bc7 from '../generated-textures/uastc_bc7.wasm.zst?url';
import astc from '../generated-textures/uastc_astc.wasm.zst?url';
import rgba from '../generated-textures/uastc_rgba8_srgb_v2.wasm.zst?url';
import { decompress } from 'fzstd';
import { createDecoder, unpack, type Target } from './uastc';

const modules = { 'bc7-rgba-unorm': bc7, 'astc-4x4-unorm': astc, rgba8unorm: rgba };
let decoder: ReturnType<typeof createDecoder> | undefined;

async function download(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + url);
  return response.arrayBuffer();
}

// Share in-flight requests and keep the last two strips in CPU memory.
const strips = new Map<string, Promise<ReturnType<typeof unpack>>>();
function loadStrip(url: string) {
  let pending = strips.get(url);
  if (!pending) {
    pending = download(url).then(bytes => unpack(new Uint8Array(bytes)));
    pending.catch(() => { if (strips.get(url) === pending) strips.delete(url); });
  }
  strips.delete(url);
  strips.set(url, pending);
  if (strips.size > 2) strips.delete(strips.keys().next().value!);
  return pending;
}

self.onmessage = async ({ data }: MessageEvent<{ id: number; target: Target; url: string }>) => {
  const { id, target, url } = data;
  try {
    decoder ??= download(modules[target]).then(bytes => createDecoder(target, decompress(new Uint8Array(bytes)).slice().buffer))
      .catch(error => { decoder = undefined; throw error; });
    const [path, frame] = url.split(/#(?=\d+,)/);
    const [decode, file] = await Promise.all([decoder, frame ? loadStrip(path) : download(path).then(bytes => new Uint8Array(bytes))]);
    const result = decode(file, frame?.split(',').map(Number));
    postMessage({ id, result }, { transfer: [result.pixels.buffer] });
  } catch (error) {
    postMessage({ id, error: String(error) });
  }
};
