import { PixiStream, type AssetLoadAdapter } from '@pixi-stream/asset-loader';
import { Assets } from 'pixi.js';
import type { Scene3DSource } from '@pixi/3d';
import type { FileInfo } from './addressables';

export const modelAdapter = {
  async load({ src }) {
    await import('@pixi/3d');
    return Assets.load<Scene3DSource>({ src, parser: 'glb' });
  },
  async unload({ src }) {
    await Assets.unload(src);
  },
} satisfies AssetLoadAdapter;

export function registerModel(stream: PixiStream, file: Pick<FileInfo, 'path' | 'url'>) {
  stream.register({ id: file.path, src: file.url, type: 'model' });
}

export function createModelStream(files: Pick<FileInfo, 'path' | 'url'>[], adapter: AssetLoadAdapter = modelAdapter) {
  const stream = new PixiStream({ adapter });
  for (const file of files) registerModel(stream, file);
  return stream;
}
