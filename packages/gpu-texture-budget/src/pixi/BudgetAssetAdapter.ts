import { Texture } from 'pixi.js';
import { load, unload } from '#pixi-io';
import type { AssetDescriptor } from '@pixi-stream/asset-registry';
import { TextureBudget, type TextureLike } from '../index.js';

// Structural I/O contract keeps the budget package independent of the loader.
interface AssetLoadAdapter {
  load(asset: AssetDescriptor): Promise<unknown>;
  unload?(asset: AssetDescriptor, resource: unknown): Promise<void>;
  unloadGpu?(asset: AssetDescriptor, resource: unknown): Promise<void>;
}

export const pixiAssetLoadAdapter: AssetLoadAdapter = {
  async load(asset) {
    const texture = await load(asset);
    if (texture instanceof Texture && texture.source.uploadMethodId === 'compressed') {
      // BC data already contains whole 4x4 blocks. WebGL needs their padded
      // dimensions for upload, while the sprite must keep the original frame.
      const source = texture.source;
      const { pixelWidth, pixelHeight, resolution } = source;
      if (source.format.startsWith('bc') && source.mipLevelCount === 1 && (pixelWidth % 4 || pixelHeight % 4)) {
        texture.noFrame = false;
        source.resize(Math.ceil(pixelWidth / 4) * 4 / resolution, Math.ceil(pixelHeight / 4) * 4 / resolution);
      }
    }
    return texture;
  },
  unload: asset => unload(asset.src),
  unloadGpu: async (_asset, resource) => {
    if (!(resource instanceof Texture)) throw new TypeError('GPU-only unloading requires a Texture');
    resource.source.unload();
  },
};

/** Adds memory accounting to the common loader, without owning cache or references. */
export class BudgetAssetAdapter implements AssetLoadAdapter {
  // A tracking token per ID lets different IDs share the same Texture/source safely in the budget.
  private readonly tracked = new Map<string, { src: string; token: TextureLike }>();

  constructor(
    readonly budget: TextureBudget,
    private readonly delegate: AssetLoadAdapter = pixiAssetLoadAdapter,
  ) {
    if (!delegate.unload) throw new Error('Budget adapter requires an unloadable asset adapter');
  }

  async load(asset: AssetDescriptor): Promise<unknown> {
    const request = asset.type === 'texture' ? {
      ...asset,
      data: { format: 'rgba8unorm', mipLevelCount: 1, autoGenerateMipmaps: false, ...asset.data },
    } : asset;
    const resource = await this.delegate.load(request);
    if (resource instanceof Texture) {
      const token = { source: resource.source };
      try {
        this.budget.registerTexture(token);
      } catch (error) {
        await this.delegate.unload!(request, resource);
        throw error;
      }
      this.tracked.set(asset.id, { src: asset.src, token });
    }
    return resource;
  }

  async unload(asset: AssetDescriptor, resource: unknown): Promise<void> {
    await this.delegate.unload!(asset, resource);
    for (const [id, tracked] of this.tracked) {
      if (tracked.src !== asset.src) continue;
      this.budget.unregisterTexture(tracked.token);
      this.tracked.delete(id);
    }
  }

  async unloadGpu(asset: AssetDescriptor, resource: unknown): Promise<void> {
    if (!this.delegate.unloadGpu) throw new Error('Asset adapter does not support GPU-only unloading');
    // The cached image/source remains allocated, so keep its estimated storage in the budget.
    await this.delegate.unloadGpu(asset, resource);
  }
}
