import type { DiagnosticsEvents, DiagnosticsListener, AssetInfo, StreamStatistics, PotentialLeak } from './Diagnostics.js';
import { AssetRegistry, type AssetDescriptor, type AssetRegistration } from '@pixi-stream/asset-registry';
import type { AssetEntry } from '@pixi-stream/reference-counting';
import { AssetLoader, type AssetLoadAdapter, type AssetUnloadOptions, type AssetLoaderOptions, type UnloadCandidate } from './AssetLoader.js';
import type { MemoryStatistics } from '@pixi-stream/gpu-texture-budget';

export interface PixiStreamOptions extends AssetLoaderOptions {
  registry?: AssetRegistry;
  adapter?: AssetLoadAdapter;
}

/** Facade connecting registration, lazy loading and reference counting. */
export class PixiStream {
  readonly registry: AssetRegistry;
  readonly loader: AssetLoader;

  constructor(options: PixiStreamOptions = {}) {
    this.registry = options.registry ?? new AssetRegistry();
    this.loader = new AssetLoader(this.registry, options.adapter, options);
  }

  register(asset: AssetRegistration): AssetDescriptor {
    return this.registry.register(asset);
  }

  unregister(id: string): boolean {
    return this.registry.unregister(id);
  }

  load<T = unknown>(id: string): Promise<T> {
    return this.loader.load<T>(id);
  }

  acquire<T = unknown>(id: string): Promise<T> {
    return this.loader.acquire<T>(id);
  }

  release(id: string): AssetEntry {
    return this.loader.release(id);
  }

  get(id: string): AssetEntry | undefined {
    return this.loader.references.get(id);
  }

  getAll(): AssetEntry[] {
    return this.loader.references.getAll();
  }

  getRefCount(id: string): number {
    return this.loader.references.getRefCount(id);
  }

  canUnload(id: string, options: AssetUnloadOptions = {}): boolean {
    return this.loader.canUnload(id, options);
  }

  unload(id: string, options: AssetUnloadOptions = {}): Promise<boolean> {
    return this.loader.unload(id, options);
  }

  getResource<T = unknown>(id: string): T | undefined {
    return this.loader.getResource<T>(id);
  }

  collect(): Promise<void> {
    return this.loader.collect();
  }

  getUnloadCandidates(): UnloadCandidate[] {
    return this.loader.getUnloadCandidates();
  }

  getStats(): Readonly<StreamStatistics> {
    return this.loader.getStats();
  }

  getAssetInfo(id: string): AssetInfo | undefined {
    return this.loader.getAssetInfo(id);
  }

  findPotentialLeaks(): PotentialLeak[] {
    return this.loader.findPotentialLeaks();
  }

  on<K extends keyof DiagnosticsEvents>(event: K, listener: DiagnosticsListener<K>): this {
    this.loader.on(event, listener);
    return this;
  }

  off<K extends keyof DiagnosticsEvents>(event: K, listener: DiagnosticsListener<K>): this {
    this.loader.off(event, listener);
    return this;
  }

  getMemoryStats(): MemoryStatistics {
    return this.loader.getMemoryStats();
  }

  setMemoryLimit(bytes: number): void {
    this.loader.setMemoryLimit(bytes);
  }
}
