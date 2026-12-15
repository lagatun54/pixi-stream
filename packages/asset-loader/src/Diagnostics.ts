import type { AssetEntry } from '@pixi-stream/reference-counting';
import type { MemoryStatistics } from '@pixi-stream/gpu-texture-budget';

export interface DiagnosticsOptions {
  /** Nonnegative finite milliseconds; defaults to 60,000. */
  leakThresholdMs?: number;
}

export interface StreamStatistics extends MemoryStatistics {
  readonly loadedResourceCount: number;
  /** Total successful acquisitions that have not been released. */
  readonly activeReferences: number;
}

export interface AssetInfo extends AssetEntry {
  /** Cached texture source estimate; null for unknown non-texture sizes, 0 when not loaded. */
  readonly estimatedBytes: number | null;
  readonly lastUsed: number | null;
  /** Unix milliseconds. Detailed lifecycle fields are null when debug is disabled. */
  readonly loadStartedAt: number | null;
  readonly loadedAt: number | null;
  readonly loadDurationMs: number | null;
  readonly lastAcquiredAt: number | null;
  readonly lastReleasedAt: number | null;
  readonly unloadedAt: number | null;
  /** Start of the current uninterrupted period with refCount > 0. */
  readonly heldSince: number | null;
}

export interface PotentialLeak extends AssetInfo {
  readonly heldForMs: number;
}

export interface AssetUnloadedEvent extends AssetInfo {
  readonly target: 'gpu' | 'all';
}

export interface DiagnosticsEvents {
  budgetExceeded: Readonly<StreamStatistics>;
  assetLoaded: AssetInfo;
  assetUnloaded: AssetUnloadedEvent;
  potentialLeak: PotentialLeak;
}

export type DiagnosticsListener<K extends keyof DiagnosticsEvents> = (payload: DiagnosticsEvents[K]) => void;

/** Subscribers cannot interrupt resource lifecycle operations by throwing. */
export class DiagnosticsEmitter {
  private readonly listeners = new Map<keyof DiagnosticsEvents, Set<(payload: never) => void>>();

  on<K extends keyof DiagnosticsEvents>(event: K, listener: DiagnosticsListener<K>): void {
    let listeners = this.listeners.get(event);
    if (!listeners) this.listeners.set(event, listeners = new Set());
    listeners.add(listener as (payload: never) => void);
  }

  off<K extends keyof DiagnosticsEvents>(event: K, listener: DiagnosticsListener<K>): void {
    const listeners = this.listeners.get(event);
    listeners?.delete(listener as (payload: never) => void);
    if (listeners?.size === 0) this.listeners.delete(event);
  }

  emit<K extends keyof DiagnosticsEvents>(event: K, payload: DiagnosticsEvents[K], debug: boolean): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) {
      try { listener(payload as never); }
      catch (error) { if (debug) console.warn('[PixiStream] Diagnostics listener failed', error); }
    }
  }
}
