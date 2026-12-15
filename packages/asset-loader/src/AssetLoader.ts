import { pixiAssetLoadAdapter } from '@pixi-stream/gpu-texture-budget/pixi';
import { Texture } from 'pixi.js';
import { AssetRegistry, type AssetDescriptor } from '@pixi-stream/asset-registry';
import { ReferenceCounter, type AssetEntry } from '@pixi-stream/reference-counting';
import { TextureBudget, type TextureLike, type MemoryStatistics, estimateSource } from '@pixi-stream/gpu-texture-budget';
import { DiagnosticsEmitter, type DiagnosticsOptions, type AssetInfo, type StreamStatistics, type PotentialLeak, type DiagnosticsEvents, type DiagnosticsListener } from './Diagnostics.js';

export interface AssetLoaderOptions {
  debug?: boolean;
  diagnostics?: DiagnosticsOptions;
  maxMemoryBytes?: number;
}

export interface UnloadCandidate extends AssetEntry {
  readonly lastUsed: number;
}

/** Injectable I/O boundary; resource type detection is delegated to PixiJS. */
export interface AssetLoadAdapter {
  load(asset: AssetDescriptor): Promise<unknown>;
  unload?(asset: AssetDescriptor, resource: unknown): Promise<void>;
  unloadGpu?(asset: AssetDescriptor, resource: unknown): Promise<void>;
}

export interface AssetUnloadOptions {
  /** 'gpu' retains the source and cache; 'all' destroys the asset. Defaults to 'all'. */
  target?: 'gpu' | 'all';
}

export { pixiAssetLoadAdapter };

interface LoadEntry {
  descriptor: AssetDescriptor;
  promise: Promise<unknown>;
  resource?: unknown;
  token?: TextureLike;
  lastUsed: number;
  useOrder: number;
}

type Lifecycle = { -readonly [K in LifecycleKey]: AssetInfo[K] };
type LifecycleKey = 'loadStartedAt' | 'loadedAt' | 'loadDurationMs' | 'lastAcquiredAt' | 'lastReleasedAt' | 'unloadedAt' | 'heldSince' | 'lastUsed';
const emptyLifecycle = (): Lifecycle => ({ loadStartedAt: null, loadedAt: null, loadDurationMs: null,
  lastAcquiredAt: null, lastReleasedAt: null, unloadedAt: null, heldSince: null, lastUsed: null });

interface LoaderContext {
  debug: boolean;
  leakThresholdMs: number;
  lifecycle: WeakMap<AssetDescriptor, Lifecycle>;
  events: DiagnosticsEmitter;
  budgetExceeded: boolean;
  adapter: AssetLoadAdapter;
  entries: Map<string, LoadEntry>;
  acquisitions: Map<string, number>;
  unloading: Map<string, UnloadOperation>;
  budget: TextureBudget;
  useOrder: number;
  collection?: Promise<void>;
  collectionRequested?: boolean;
}

interface UnloadOperation {
  target: 'gpu' | 'all';
  promise: Promise<boolean>;
}

// Loaders over the same registry share both I/O and pending ownership protection.
const contexts = new WeakMap<AssetRegistry, LoaderContext>();

/** Lazy resource loading. Only successful acquire calls create references. */
export class AssetLoader {
  readonly references: ReferenceCounter;
  private readonly context: LoaderContext;

  constructor(
    readonly registry: AssetRegistry,
    adapter: AssetLoadAdapter = pixiAssetLoadAdapter,
    options: AssetLoaderOptions = {},
  ) {
    const threshold = options.diagnostics?.leakThresholdMs;
    if (threshold !== undefined && (!Number.isFinite(threshold) || threshold < 0)) {
      throw new RangeError('leakThresholdMs must be nonnegative and finite');
    }
    this.references = new ReferenceCounter(registry);
    let context = contexts.get(registry);
    if (context && context.adapter !== adapter) {
      throw new Error('Loaders sharing a registry must use the same asset adapter');
    }
    if (context && options.maxMemoryBytes !== undefined
      && context.budget.getStatistics().limitBytes !== options.maxMemoryBytes) {
      throw new Error('Loaders sharing a registry must use the same memory budget');
    }
    if (context && ((options.debug !== undefined && options.debug !== context.debug)
      || (threshold !== undefined && threshold !== context.leakThresholdMs))) {
      throw new Error('Loaders sharing a registry must use the same diagnostics options');
    }
    if (!context) {
      context = { debug: options.debug ?? false, leakThresholdMs: threshold ?? 60_000,
        lifecycle: new WeakMap(), events: new DiagnosticsEmitter(), budgetExceeded: false,
        adapter, entries: new Map(), acquisitions: new Map(), unloading: new Map(),
        budget: new TextureBudget(options.maxMemoryBytes), useOrder: 0 };
      contexts.set(registry, context);
      const shared = context;
      registry.addUnregisterGuard(asset => {
        if (shared.entries.get(asset.id)?.descriptor.state === 'loading'
          || (shared.acquisitions.get(asset.id) ?? 0) > 0 || shared.unloading.has(asset.src)) {
          throw new Error(`Asset "${asset.id}" cannot be unregistered while loading or acquiring or unloading`);
        }
        if (shared.entries.get(asset.id)?.descriptor === asset && asset.state === 'loaded') {
          throw new Error(`Asset "${asset.id}" must be unloaded before unregistering`);
        }
      });
    }
    this.context = context;
  }

  /** Returns the same Promise for concurrent loads; does not create a reference. */
  load<T = unknown>(id: string): Promise<T> {
    const asset = this.registry.get(id);
    if (!asset) return Promise.reject(new Error(`Asset "${id}" is not registered`));
    const unloading = this.context.unloading.get(asset.src);
    if (unloading) return unloading.promise.then(() => this.load<T>(id));
    const existing = this.context.entries.get(id);
    if (existing && (existing.descriptor.state === 'loading' || existing.descriptor === asset)) {
      return existing.promise as Promise<T>;
    }
    for (const entry of this.context.entries.values()) {
      const other = entry.descriptor;
      if (other.src !== asset.src) continue;
      const keys = Object.keys(asset.data ?? {});
      if (other.type !== asset.type || keys.length !== Object.keys(other.data ?? {}).length
        || keys.some(key => !Object.hasOwn(other.data ?? {}, key) || !Object.is(other.data?.[key], asset.data?.[key]))) {
        return Promise.reject(new Error(`Source "${asset.src}" is already loading or loaded with different options`));
      }
    }

    const descriptor = this.setState(id, 'loading');
    if (this.context.debug) this.lifecycle(id).loadStartedAt = Date.now();
    // Defer I/O until the shared Promise is stored, also converting synchronous throws to rejections.
    const entry: LoadEntry = {
      descriptor,
      lastUsed: Date.now(),
      useOrder: ++this.context.useOrder,
      promise: Promise.resolve().then(() => this.context.adapter.load(descriptor)).then(
        async resource => {
          if (resource instanceof Texture) {
            const token = { source: resource.source };
            try {
              this.context.budget.registerTexture(token);
            } catch (error) {
              await this.context.adapter.unload?.(descriptor, resource);
              throw error;
            }
            entry.token = token;
          }
          entry.resource = resource;
          entry.descriptor = this.setState(id, 'loaded');
          entry.lastUsed = Date.now();
          this.lifecycle(id).lastUsed = entry.lastUsed;
          if (this.context.debug) {
            const lifecycle = this.lifecycle(id);
            lifecycle.loadedAt = entry.lastUsed;
            lifecycle.loadDurationMs = Math.max(0, entry.lastUsed - lifecycle.loadStartedAt!);
          }
          this.scheduleCollection();
          this.context.events.emit('assetLoaded', this.getAssetInfo(id)!, this.context.debug);
          return resource;
        },
      ).catch(error => {
        this.setState(id, 'error');
        this.context.entries.delete(id);
        throw error;
      }),
    };
    this.context.entries.set(id, entry);
    return entry.promise as Promise<T>;
  }

  /** Each successful call adds one reference; failures add none. */
  async acquire<T = unknown>(id: string): Promise<T> {
    if (!this.registry.has(id)) throw new Error(`Asset "${id}" is not registered`);
    const pending = this.context.acquisitions;
    pending.set(id, (pending.get(id) ?? 0) + 1);
    try {
      const resource = await this.load<T>(id);
      const first = this.references.getRefCount(id) === 0;
      this.references.acquire(id);
      const entry = this.context.entries.get(id)!;
      entry.lastUsed = Date.now();
      this.lifecycle(id).lastUsed = entry.lastUsed;
      entry.useOrder = ++this.context.useOrder;
      if (this.context.debug) {
        const lifecycle = this.lifecycle(id);
        lifecycle.lastAcquiredAt = entry.lastUsed;
        if (first) lifecycle.heldSince = entry.lastUsed;
      }
      return resource;
    } finally {
      const count = pending.get(id)!;
      if (count === 1) pending.delete(id);
      else pending.set(id, count - 1);
    }
  }

  /** Releases an existing reference; pending acquisitions cannot be released early. */
  release(id: string): AssetEntry {
    const entry = this.references.release(id);
    if (this.context.debug) {
      const lifecycle = this.lifecycle(id);
      lifecycle.lastReleasedAt = Date.now();
      if (entry.refCount === 0) lifecycle.heldSince = null;
    }
    if (entry.refCount === 0) this.scheduleCollection();
    return entry;
  }

  getMemoryStats(): MemoryStatistics {
    return this.context.budget.getStatistics();
  }

  /** Resize the shared texture cache without revoking active references. */
  setMemoryLimit(bytes: number): void {
    this.context.budget.setLimit(bytes);
    this.scheduleCollection();
  }

  getStats(): Readonly<StreamStatistics> {
    const assets = this.references.getAll();
    return Object.freeze({ ...this.getMemoryStats(),
      loadedResourceCount: [...this.context.entries.values()].filter(entry => entry.descriptor.state === 'loaded').length,
      activeReferences: assets.reduce((total, asset) => total + asset.refCount, 0) });
  }

  getAssetInfo(id: string): AssetInfo | undefined {
    const asset = this.references.get(id);
    if (!asset) return undefined;
    const entry = this.context.entries.get(id);
    let estimatedBytes: number | null = 0;
    if (entry?.descriptor.state === 'loaded') {
      const source = entry.token?.source;
      estimatedBytes = source ? estimateSource(source, true) : null;
    }
    return Object.freeze({ ...asset, estimatedBytes,
      ...(this.context.lifecycle.get(this.registry.get(id)!) ?? emptyLifecycle()) });
  }

  /** Explicit scan only. Reports long continuous ownership, without unloading or collecting. */
  findPotentialLeaks(): PotentialLeak[] {
    if (!this.context.debug) return [];
    const now = Date.now();
    const leaks: PotentialLeak[] = [];
    for (const asset of this.references.getReferencedAssets()) {
      const info = this.getAssetInfo(asset.id)!;
      if (info.heldSince === null) continue;
      const heldForMs = Math.max(0, now - info.heldSince);
      if (heldForMs <= this.context.leakThresholdMs) continue;
      const leak = Object.freeze({ ...info, heldForMs });
      leaks.push(leak);
    }
    for (const leak of leaks) {
      this.context.events.emit('potentialLeak', leak, true);
      console.warn(`[PixiStream] Potential leak: "${leak.id}" held for ${leak.heldForMs} ms`);
    }
    return leaks;
  }

  on<K extends keyof DiagnosticsEvents>(event: K, listener: DiagnosticsListener<K>): this {
    this.context.events.on(event, listener);
    return this;
  }

  off<K extends keyof DiagnosticsEvents>(event: K, listener: DiagnosticsListener<K>): this {
    this.context.events.off(event, listener);
    return this;
  }

  private lifecycle(id: string): Lifecycle {
    const descriptor = this.registry.get(id)!;
    let lifecycle = this.context.lifecycle.get(descriptor);
    if (!lifecycle) this.context.lifecycle.set(descriptor, lifecycle = emptyLifecycle());
    return lifecycle;
  }

  private setState(id: string, state: AssetDescriptor['state']): AssetDescriptor {
    const lifecycle = this.context.lifecycle.get(this.registry.get(id)!);
    const descriptor = this.registry.setState(id, state);
    if (lifecycle) this.context.lifecycle.set(descriptor, lifecycle);
    return descriptor;
  }

  private reportBudget(): void {
    const memory = this.getMemoryStats();
    const newlyExceeded = memory.exceeded && !this.context.budgetExceeded;
    this.context.budgetExceeded = memory.exceeded;
    if (newlyExceeded) {
      const stats = this.getStats();
      this.context.events.emit('budgetExceeded', stats, this.context.debug);
      if (this.context.debug) console.warn(`[PixiStream] Memory budget exceeded: ${stats.usedBytes} / ${stats.limitBytes} bytes`);
    }
  }

  /** Idle loaded entries, oldest acquisition first; ties use a monotonic sequence. */
  getUnloadCandidates(): UnloadCandidate[] {
    return [...this.context.entries.values()]
      .filter(entry => this.canUnload(entry.descriptor.id))
      .sort((a, b) => a.useOrder - b.useOrder)
      .map(entry => Object.freeze({ ...this.references.get(entry.descriptor.id)!, lastUsed: entry.lastUsed }));
  }

  /** Runs at controlled lifecycle points, never on the render ticker. */
  collect(): Promise<void> {
    if (this.context.collection) return this.context.collection;
    const operation = Promise.resolve().then(async () => {
      this.reportBudget();
      const errors: unknown[] = [];
      // Recompute LRU after every await: references and acquisitions can change.
      const attempted = new Set<string>();
      while (this.getMemoryStats().exceeded) {
        const candidate = this.getUnloadCandidates().find(entry => !attempted.has(entry.id));
        if (!candidate) break;
        attempted.add(candidate.id);
        try { await this.unload(candidate.id); }
        catch (error) { errors.push(error); }
      }
      if (errors.length) throw new AggregateError(errors, 'Asset collection failed');
    }).finally(() => {
      this.context.collection = undefined;
      if (this.context.collectionRequested) {
        this.context.collectionRequested = false;
        this.scheduleCollection();
      }
    });
    this.context.collection = operation;
    return operation;
  }

  private scheduleCollection(): void {
    this.reportBudget();
    // Automatic failures preserve entries. Explicit collect/unload lets callers retry
    // and observe errors without turning a synchronous release into a rejection.
    if (this.getMemoryStats().exceeded) {
      if (this.context.collection) this.context.collectionRequested = true;
      void this.collect().catch(() => {});
    }
  }

  canUnload(id: string, options: AssetUnloadOptions = {}): boolean {
    const asset = this.registry.get(id);
    return !!asset && this.references.canUnload(id)
      && this.relatedSources(asset).every(src =>
        !this.context.unloading.has(src) && this.sourceIsIdle(src));
  }

  /** Reads the loaded resource without taking a reference or starting I/O. */
  getResource<T = unknown>(id: string): T | undefined {
    const entry = this.context.entries.get(id);
    return entry?.descriptor.state === 'loaded' && entry.descriptor === this.registry.get(id)
      ? entry.resource as T : undefined;
  }

  private sourceIsIdle(src: string): boolean {
    return this.registry.getAll().filter(asset => asset.src === src).every(asset =>
      asset.state !== 'loading' && this.references.getRefCount(asset.id) === 0
      && (this.context.acquisitions.get(asset.id) ?? 0) === 0);
  }

  private relatedSources(asset: AssetDescriptor): string[] {
    const sources = new Set([asset.src]);
    const resource = this.context.entries.get(asset.id)?.resource;
    // Destruction and GPU eviction both affect textures sharing a source across URLs.
    if (resource instanceof Texture) {
      for (const entry of this.context.entries.values()) {
        if (entry.resource instanceof Texture && entry.resource.source === resource.source) {
          sources.add(entry.descriptor.src);
        }
      }
    }
    return [...sources];
  }

  /** Unloads only idle resources. Failure keeps the cached resource available for retry. */
  unload(id: string, options: AssetUnloadOptions = {}): Promise<boolean> {
    const target = options.target ?? 'all';
    if (target !== 'gpu' && target !== 'all') {
      return Promise.reject(new TypeError('Unload target must be gpu or all'));
    }
    const asset = this.registry.get(id);
    if (!asset) return Promise.reject(new Error(`Asset "${id}" is not registered`));
    const pending = this.context.unloading.get(asset.src);
    if (pending) {
      // Full eviction requested during GPU eviction must not be silently downgraded.
      return target === 'all' && pending.target === 'gpu'
        ? pending.promise.then(() => this.unload(id, options)) : pending.promise;
    }
    if (!this.canUnload(id, options)) return Promise.resolve(false);
    const entry = this.context.entries.get(id);
    if (!entry || entry.descriptor !== asset) return Promise.resolve(false);
    const unload = target === 'gpu' ? this.context.adapter.unloadGpu : this.context.adapter.unload;
    if (!unload) return Promise.reject(new Error(`Asset adapter does not support ${target} unloading`));
    // PixiJS caches by source: invalidate every idle alias after one physical unload.
    const sources = this.relatedSources(asset);
    const operation = entry.promise.then(async resource => {
      if (target === 'gpu') {
        await unload.call(this.context.adapter, asset, resource);
        for (const alias of this.context.entries.values()) {
          if (!sources.includes(alias.descriptor.src)) continue;
          if (this.context.debug) this.lifecycle(alias.descriptor.id).unloadedAt = Date.now();
          this.context.events.emit('assetUnloaded', Object.freeze({ ...this.getAssetInfo(alias.descriptor.id)!, target }), this.context.debug);
        }
      } else {
        for (const src of sources) {
          const aliases = [...this.context.entries.values()].filter(other => other.descriptor.src === src);
          if (!aliases.length) continue;
          await unload.call(this.context.adapter, aliases[0].descriptor, aliases[0].resource);
          for (const alias of aliases) {
            if (alias.token) this.context.budget.unregisterTexture(alias.token);
            this.context.entries.delete(alias.descriptor.id);
            const id = alias.descriptor.id;
            this.setState(id, 'registered');
            if (this.context.debug) this.lifecycle(id).unloadedAt = Date.now();
          }
          this.reportBudget();
          for (const alias of aliases) {
            this.context.events.emit('assetUnloaded', Object.freeze({ ...this.getAssetInfo(alias.descriptor.id)!, target }), this.context.debug);
          }
        }
      }
      return true;
    }).finally(() => {
      for (const src of sources) this.context.unloading.delete(src);
    });
    const shared = { target, promise: operation };
    for (const src of sources) this.context.unloading.set(src, shared);
    return operation;
  }
}
