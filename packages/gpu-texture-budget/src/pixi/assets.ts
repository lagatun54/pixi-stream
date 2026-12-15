import { Assets } from 'pixi.js';
import type { AssetDescriptor } from '@pixi-stream/asset-registry';

export async function load(asset: AssetDescriptor) {
  if (/\.ktx(?:[?#]|$)/i.test(asset.src)) await import('pixi.js/ktx');
  return Assets.load({ src: asset.src, ...(asset.data ? { data: asset.data } : {}) });
}

export const unload = (src: string) => Assets.unload(src);
