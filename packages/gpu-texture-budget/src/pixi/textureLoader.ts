import { Loader } from 'pixi.js';
import type { AssetDescriptor } from '@pixi-stream/asset-registry';

// Opt-in for games that know their texture formats and URLs at build time.
export const textureLoader = new Loader();
export const load = ({ src, data }: AssetDescriptor) => textureLoader.load({ src, data });
export const unload = (src: string) => textureLoader.unload(src);
