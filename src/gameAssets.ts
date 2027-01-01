import { PixiStream, pixiAssetLoadAdapter } from '@pixi-stream/asset-loader';
import { modelAdapter, registerModel } from './models';
import { Texture } from 'pixi.js';
import { textureLoader } from '@pixi-stream/gpu-texture-budget/texture-loader';
import files, { assetMode, fullDecoder, remote } from 'virtual:game-assets';
import { fetchGroup, type FileInfo } from './addressables';
import { bundleSource, showBundle, showCatalogUnavailable, trackAddressableFiles, trackAddressableLoad } from './addressablesPanel';

export { initial, decor, colors } from './textureGroups';

const textures = new Map<string, { raster?: FileInfo; ktx?: FileInfo; ktx2?: FileInfo }>();
export const sounds = new Map<string, string[]>();

export const modelIds: string[] = [];
export const textureIds: string[] = [];

function register(manager: PixiStream, files: FileInfo[]) {
  const added = new Set<string>();
  for (const file of files) {
    const id = file.path.slice(0, file.path.lastIndexOf('.'));
    const ext = file.path.slice(id.length + 1).toLowerCase();
    if (ext === 'glb') {
      registerModel(manager, file);
      if (!modelIds.includes(file.path)) modelIds.push(file.path);
    } else if (ext === 'png' || ext === 'jpg' || ext === 'avif' || ext === 'webp' || ext === 'ktx' || ext === 'ktx2') {
      const variants = textures.get(id) ?? {};
      variants[ext === 'png' || ext === 'jpg' || ext === 'avif' || ext === 'webp' ? 'raster' : ext] = file;
      textures.set(id, variants);
      added.add(id);
    } else {
      const variants = sounds.get(id) ?? [];
      variants.push(file.url);
      sounds.set(id, variants);
    }
  }
  for (const id of added) {
    const { ktx2, ktx, raster } = textures.get(id)!;
    const file = ktx2 ?? ktx ?? raster!;
    manager.register({ id, src: file.url, type: 'texture', data: { scaleMode: 'nearest', resolution: file.resolution ?? 1 } });
    textureIds.push(id);
  }
  trackAddressableFiles(files);
}

export async function loadGroups(manager: PixiStream) {
  let remaining = (entries: FileInfo[]) => entries;
  let groups = remote ?? [];
  if (bundleSource !== null) {
    const { readBundle, withoutOverrides } = await import('./gameBundle');
    let response: Response;
    if (typeof bundleSource === 'string') {
      const url = new URL(bundleSource, location.href);
      if (!bundleSource || url.origin !== location.origin || !/^https?:$/.test(url.protocol)) {
        throw new Error('Expected a same-origin bundle URL');
      }
      response = await fetch(url, { mode: 'same-origin', signal: AbortSignal.timeout(30000) });
    } else response = new Response(bundleSource);
    const bundle = await readBundle(response, assetMode, fullDecoder);
    window.addEventListener('pagehide', event => { if (!event.persisted) bundle.dispose(); });
    // Pixi ignores fragments for extension detection. Test the original object
    // name but leave the blob URL intact for loading, caching and unloading.
    const parsers = textureLoader.parsers;
    parsers.splice(0, parsers.length, ...parsers.map<typeof parsers[number]>(parser => ({
      ...parser,
      test: (url, ...args) => parser.test?.(url.startsWith('blob:') ? url.slice(url.indexOf('#') + 1) : url, ...args) ?? false,
    })));
    remaining = entries => withoutOverrides(entries, bundle.files);
    groups = groups.filter(group => !group.paths?.length || withoutOverrides(group.paths.map(path => ({ path })), bundle.files).length);
    register(manager, bundle.files);
    showBundle(bundle.name, bundle.files.length, bundle.size);
  }
  register(manager, remaining(files));
  const results = await Promise.allSettled(groups.map(async group => {
    try {
      register(manager, remaining(await fetchGroup(group)));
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
        if (asset.type === 'model') return trackAddressableLoad(asset.src, () => modelAdapter.load(asset));
        const { raster, ktx, ktx2 } = textures.get(asset.id)!;
        const loadTexture = (src: string) => trackAddressableLoad(src, async () => {
          const texture = await pixiAssetLoadAdapter.load({ ...asset, src });
          if (!(texture instanceof Texture)) throw new Error('Missing texture: ' + asset.id);
          texture.source.scaleMode = 'nearest';
          return texture;
        });
        try {
          return await loadTexture(fallback.get(asset.id) ?? asset.src);
        } catch (error) {
          if ((!ktx && !ktx2) || !raster || fallback.has(asset.id)) throw error;
          console.warn('KTX unavailable. Using raster image.', asset.id, error);
          fallback.set(asset.id, raster.url);
          return loadTexture(raster.url);
        }
      },
      unload(asset, resource) {
        if (asset.type === 'model') return modelAdapter.unload(asset);
        return pixiAssetLoadAdapter.unload!({ ...asset, src: fallback.get(asset.id) ?? asset.src }, resource);
      },
    },
  });
  return manager;
}

