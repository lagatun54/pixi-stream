import { PixiStream, pixiAssetLoadAdapter } from '@pixi-stream/asset-loader';
import { Texture } from 'pixi.js';
import files, { remote } from 'virtual:game-assets';
import { fetchGroup, type FileInfo } from './addressables';
import { showCatalogUnavailable, trackAddressableFiles, trackAddressableLoad } from './addressablesPanel';

export { initial, decor, colors } from './textureGroups';

const textures = new Map<string, { png?: FileInfo; ktx?: FileInfo; ktx2?: FileInfo }>();
export const sounds = new Map<string, string[]>();

export const textureIds: string[] = [];

function register(manager: PixiStream, files: FileInfo[]) {
  const added = new Set<string>();
  for (const file of files) {
    const id = file.path.slice(0, file.path.lastIndexOf('.'));
    const ext = file.path.slice(id.length + 1).toLowerCase();
    if (ext === 'png' || ext === 'ktx' || ext === 'ktx2') {
      const variants = textures.get(id) ?? {};
      variants[ext] = file;
      textures.set(id, variants);
      added.add(id);
    } else {
      const variants = sounds.get(id) ?? [];
      variants.push(file.url);
      sounds.set(id, variants);
    }
  }
  for (const id of added) {
    const { ktx2, ktx, png } = textures.get(id)!;
    manager.register({ id, src: (ktx2 ?? ktx ?? png!).url, type: 'texture', data: { scaleMode: 'nearest' } });
    textureIds.push(id);
  }
  trackAddressableFiles(files);
}

export async function loadGroups(manager: PixiStream) {
  const results = await Promise.allSettled((remote ?? []).map(async group => {
    try {
      register(manager, await fetchGroup(group));
    } catch (error) {
      showCatalogUnavailable(group.group);
      if (group.required) throw error;
      console.warn('Asset group unavailable: ' + group.group, error);
    }
  }));
  textureIds.sort();
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
}

export function createManager(maxMemoryBytes: number): PixiStream {
  const fallback = new Map<string, string>();
  const manager = new PixiStream({
    maxMemoryBytes,
    adapter: {
      ...pixiAssetLoadAdapter,
      async load(asset) {
        const { png, ktx, ktx2 } = textures.get(asset.id)!;
        const loadTexture = (src: string) => trackAddressableLoad(src, async () => {
          const texture = await pixiAssetLoadAdapter.load({ ...asset, src });
          if (!(texture instanceof Texture)) throw new Error('Missing texture: ' + asset.id);
          texture.source.scaleMode = 'nearest';
          return texture;
        });
        try {
          return await loadTexture(fallback.get(asset.id) ?? asset.src);
        } catch (error) {
          if ((!ktx && !ktx2) || !png || fallback.has(asset.id)) throw error;
          console.warn('KTX unavailable. Using PNG.', asset.id, error);
          fallback.set(asset.id, png.url);
          return loadTexture(png.url);
        }
      },
      unload(asset, resource) {
        return pixiAssetLoadAdapter.unload!({ ...asset, src: fallback.get(asset.id) ?? asset.src }, resource);
      },
    },
  });
  register(manager, files);
  return manager;
}

