import { AssetRegistry, type AssetDescriptor } from '@pixi-stream/asset-registry';
import type { AssetEntry } from './AssetEntry.js';

// Managers over the same registry share ownership and one removal guard.
const countsByRegistry = new WeakMap<AssetRegistry, Map<string, number>>();

/** Reference counting over an existing registry; does not load or destroy resources. */
export class ReferenceCounter {
  private readonly counts: Map<string, number>;

  constructor(private readonly registry: AssetRegistry) {
    let counts = countsByRegistry.get(registry);
    if (!counts) {
      counts = new Map<string, number>();
      countsByRegistry.set(registry, counts);
      const sharedCounts = counts;
      registry.addUnregisterGuard(asset => {
        if ((sharedCounts.get(asset.id) ?? 0) > 0) {
          throw new Error(`Asset "${asset.id}" cannot be unregistered while it has active references`);
        }
      });
    }
    this.counts = counts;
  }

  acquire(id: string): AssetEntry {
    const asset = this.requireEntry(id);
    this.counts.set(id, (this.counts.get(id) ?? 0) + 1);
    return this.snapshot(asset);
  }

  release(id: string): AssetEntry {
    const asset = this.requireEntry(id);
    const count = this.counts.get(id) ?? 0;
    if (count === 0) {
      throw new Error(`Asset "${id}" cannot be released because its refCount is already zero`);
    }
    if (count === 1) this.counts.delete(id);
    else this.counts.set(id, count - 1);
    return this.snapshot(asset);
  }

  canUnload(id: string): boolean {
    return this.registry.get(id)?.state === 'loaded' && (this.counts.get(id) ?? 0) === 0;
  }

  getRefCount(id: string): number {
    this.requireEntry(id);
    return this.counts.get(id) ?? 0;
  }

  getReferencedAssets(): AssetEntry[] {
    return this.getAll().filter(asset => asset.refCount > 0);
  }

  get(id: string): AssetEntry | undefined {
    const asset = this.registry.get(id);
    return asset ? this.snapshot(asset) : undefined;
  }

  getAll(): AssetEntry[] {
    return this.registry.getAll().map(asset => this.snapshot(asset));
  }

  /** The underlying registry also enforces reference protection when called directly. */
  unregister(id: string): boolean {
    return this.registry.unregister(id);
  }

  private requireEntry(id: string): AssetDescriptor {
    const asset = this.registry.get(id);
    if (!asset) throw new Error(`Asset "${id}" is not registered`);
    return asset;
  }

  private snapshot(asset: AssetDescriptor): AssetEntry {
    return Object.freeze({ ...asset, refCount: this.counts.get(asset.id) ?? 0 });
  }
}
