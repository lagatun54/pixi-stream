import type { AssetDescriptor } from '@pixi-stream/asset-registry';

/** Immutable metadata and reference-count snapshot. */
export interface AssetEntry extends AssetDescriptor {
  readonly refCount: number;
}
