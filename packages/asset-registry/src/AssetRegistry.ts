import type { AssetDescriptor, AssetRegistration, AssetState } from './AssetDescriptor.js';

function nonemptyString(value: string, name: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${name} must be a nonempty string`);
  }
}

/** Stores resource metadata without loading or unloading resources. */
export class AssetRegistry {
  private readonly entries = new Map<string, AssetDescriptor>();
  private readonly unregisterGuards = new Set<(asset: AssetDescriptor) => void>();

  /** Re-registering identical metadata preserves the existing state. */
  register(asset: AssetRegistration): AssetDescriptor {
    const { id, src, type, data } = asset;
    nonemptyString(id, 'id');
    nonemptyString(src, 'src');
    nonemptyString(type, 'type');
    if (data !== undefined && (data === null || typeof data !== 'object' || Array.isArray(data))) {
      throw new TypeError('data must be an options object');
    }

    const existing = this.entries.get(id);
    if (existing) {
      const keys = Object.keys(data ?? {});
      if (existing.src !== src || existing.type !== type
        || keys.length !== Object.keys(existing.data ?? {}).length
        || keys.some(key => !Object.hasOwn(existing.data ?? {}, key) || !Object.is(existing.data?.[key], data?.[key]))) {
        throw new Error(`Asset "${id}" is already registered with a different src, type or data`);
      }
      return existing;
    }

    const descriptor: AssetDescriptor = Object.freeze({
      id, src, type, ...(data === undefined ? {} : { data: Object.freeze({ ...data }) }), state: 'registered',
    });
    this.entries.set(id, descriptor);
    return descriptor;
  }

  /** Adds a policy checked before an existing entry is removed. Guards may throw to veto removal. */
  addUnregisterGuard(guard: (asset: AssetDescriptor) => void): void {
    this.unregisterGuards.add(guard);
  }

  /** Removes metadata only. Returns false for unknown IDs; runs guards before removal. */
  unregister(id: string): boolean {
    const existing = this.entries.get(id);
    if (!existing) return false;
    for (const guard of this.unregisterGuards) guard(existing);
    return this.entries.delete(id);
  }

  get(id: string): AssetDescriptor | undefined {
    return this.entries.get(id);
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  /** Returns a new array of snapshots in registration order. */
  getAll(): AssetDescriptor[] {
    return [...this.entries.values()];
  }

  /** Records a caller-reported state; does not perform or enforce loading steps. */
  setState(id: string, state: AssetState): AssetDescriptor {
    const existing = this.requireEntry(id);
    if (state !== 'registered' && state !== 'loading' && state !== 'loaded' && state !== 'error') {
      throw new TypeError(`Invalid asset state: ${String(state)}`);
    }
    const descriptor: AssetDescriptor = Object.freeze({ ...existing, state });
    this.entries.set(id, descriptor);
    return descriptor;
  }

  private requireEntry(id: string): AssetDescriptor {
    const existing = this.entries.get(id);
    if (!existing) throw new Error(`Asset "${id}" is not registered`);
    return existing;
  }
}
