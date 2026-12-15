import {
  createTexture, ExtensionType, getSupportedCompressedTextureFormats,
  type LoaderParser, type Texture,
} from 'pixi.js';
import type { Decoded, Target } from './uastc';
import { ktx2Source } from './ktx2Source';
import { forceCanvas } from './renderer';

type Request = { resolve(result: Decoded): void; reject(error: Error): void };
const pending = new Map<number, Request>();
let sequence = 0;
let worker: Worker | undefined;
let target: Promise<Target> | undefined;

async function selectTarget(): Promise<Target> {
  if (forceCanvas) return 'rgba8unorm';
  const formats = await getSupportedCompressedTextureFormats();
  if (formats.includes('bc7-rgba-unorm')) return 'bc7-rgba-unorm';
  if (formats.includes('astc-4x4-unorm')) return 'astc-4x4-unorm';
  return 'rgba8unorm';
}

function launch() {
  const decoder = new Worker(new URL('./uastc.worker.ts', import.meta.url), { type: 'module' });
  decoder.onmessage = ({ data }) => {
    const request = pending.get(data.id);
    pending.delete(data.id);
    if (data.error) request?.reject(new Error(data.error));
    else request?.resolve(data.result);
  };
  decoder.onerror = event => {
    decoder.terminate();
    worker = undefined;
    for (const request of pending.values()) request.reject(new Error(event.message));
    pending.clear();
  };
  return decoder;
}

export const compactKtx2: LoaderParser<Texture> = {
  id: 'ktx2',
  extension: { type: ExtensionType.LoadParser, name: 'loadCompactKTX2' },
  test: url => /\.ktx2(?:[?#]|$)/i.test(url),
  async load(url, asset, loader) {
    const format = await (target ??= selectTarget());
    const decoder = worker ??= launch();
    const id = ++sequence;
    const result = await new Promise<Decoded>((resolve, reject) => {
      decoder.postMessage({ id, url, target: format });
      pending.set(id, { resolve, reject });
    });
    const source = ktx2Source(result, asset?.data?.resolution ?? 1);
    return createTexture(source, loader!, url);
  },
  unload(texture) { texture.destroy(true); },
};
