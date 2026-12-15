# PixiStream Asset Loader

PixiStream loads assets through PixiJS v8, tracks ownership, and evicts unused textures under a configurable memory budget.

## Install in another project

Use an ESM project with PixiJS `^8.21.0`. Place the standalone archive in your project and run the following command from that directory.

```sh
npm install ./pixi-stream-asset-loader-0.1.0.tgz "pixi.js@^8.21.0"
```

Keep the archive alongside your lockfile for future installs. It includes TypeScript declarations and the registry, reference counting, and texture budget packages. Your app supplies PixiJS. To build the archive from the PixiStream repository, run `npm ci` and `npm run pack:library`, then copy the file from `.build/library/`.

## Load in stages

Start with the [complete Vite and PixiJS example](GETTING_STARTED.md). It covers registration, startup, background loading and scene cleanup.

Startup stages run in order. IDs within a stage load concurrently. Each successful ID takes one reference per run, even across overlapping stages. A required failure waits for pending acquisitions, releases the run's references and rejects. Set `required: false` on a stage to continue and inspect its errors in the returned `failures` map. A stage with `prepare: async () => { ... }` can await external work such as decoding audio. The caller owns cleanup of that work. An optional third argument to `loadStartupAssets` receives `{ message, ready, total }` for the unique asset IDs across startup.

The background queue loads one ID at a time, continues on errors and returns a map of failed IDs to errors. It holds zero references. When the player needs the bonus, use `await manager.acquire<Texture>('bonus')` to reuse a pending or cached load, then release it after use. Registered IDs omitted from both lists load on demand.

## Manage individual assets

```ts
import { PixiStream } from '@pixi-stream/asset-loader';
import type { Texture } from 'pixi.js';

const manager = new PixiStream({ maxMemoryBytes: 128 * 1024 * 1024 });
manager.register({ id: 'level-1', src: '/assets/level-1.png', type: 'texture' });

const texture = await manager.acquire<Texture>('level-1');
const texture2 = await manager.acquire<Texture>('level-1');
// texture === texture2; two successful acquisitions hold two references.
manager.release('level-1');
manager.release('level-1');
```

Registration stores metadata only. The first `load(id)` or `acquire(id)` starts
`Assets.load({ src, data })` when parser options are supplied, or `Assets.load({ src })` otherwise. PixiJS detects the resource format from the source;
`type` remains application-defined registry metadata. Resources are `unknown`
by default; the optional generic declares the expected result type.

`load(id)` takes no reference. Concurrent loads return the same Promise, and
successful results remain cached until manual or budget-driven eviction.
Each successful `acquire(id)` adds exactly one reference, which the caller must
release. A failed acquire adds none. `release(id)` is synchronous and rejects
over-release; a pending acquire cannot be released before it succeeds.

States change automatically: `registered → loading → loaded`, or `loading → error`.
The original loading error is propagated to every waiting consumer. Call `load`
or `acquire` again to retry; concurrent retries share one new Promise.

```ts
try {
  await manager.acquire('level-1');
} catch (error) {
  // After correcting the failure, retry explicitly:
  await manager.acquire('level-1');
}
manager.release('level-1');
```

`unload(id)` explicitly unloads an idle cached resource and resets its state to
`registered`. It returns `false` while loading/acquiring or holding references.
Concurrent unloads share a Promise. Loads requested during unloading wait for it
and then load again. A failed unload preserves cache and state and can be retried;
waiting acquisitions reject without creating references.

Both eviction levels use the same method and reference protection.

```ts
await manager.acquire('level-1');
manager.release('level-1');
await manager.unload('level-1', { target: 'gpu' });
// Texture/source and the loaded state stay cached. A later acquire reuses
// the same Texture; PixiJS uploads it again when it is rendered.

await manager.unload('level-1'); // default target: 'all'
// Calls Assets.unload, clears the manager cache and resets state to registered.
```

GPU eviction calls `texture.source.unload()` only. Full eviction calls
`Assets.unload()` only: PixiJS texture destruction already frees its GPU data.
Neither mode releases consumer references. Both refuse active/pending owners.
Both modes check other loaded textures sharing a TextureSource, even under
different URLs. Full eviction unloads every related URL and invalidates its aliases. Full eviction requested during GPU eviction waits and
then performs the full operation; it is never downgraded to GPU-only eviction.
A GPU request during full eviction joins the full operation. Calls waiting on a
failed eviction reject without taking a reference; the operation can be retried.
GPU-only eviction requires a Texture and an adapter with `unloadGpu` support;
unsupported assets/adapters reject without clearing cache or changing state.

The texture budget estimates cached texture source storage, not actual GPU
residency or process RAM. It stays unchanged after GPU-only eviction because the
image/source remains cached. Only full eviction removes the budget entry. Browser
and GPU memory are not interchangeable, and actual browser RAM reclamation follows
its resource management and garbage collection.

PixiJS caches by source. If multiple IDs share a source, every alias must be idle
before unloading; one physical unload invalidates all their cached entries. Shared
sources must use the same type and parser options. `canUnload(id)` includes these
source protections. Separate registries do not coordinate the global PixiJS cache.

`getResource<T>(id)` reads a loaded resource synchronously without I/O or a new
reference. Only use that resource while holding an acquired reference. Registry
removal is protected during loading, acquiring, unloading and active references,
including when called directly on `manager.registry`. Unload cached resources
before unregistering them. `release` makes an asset eligible for asynchronous budget collection. Loading
states should be managed through the loader.

Optional registration `data` forwards parser options, such as texture `scaleMode`,
to PixiJS. The options object is copied and shallow-frozen. Nested objects must
remain immutable and use the same identity when registering again.

## Memory budget and LRU collection

Memory accounting is built into `AssetLoader` and `PixiStream`. Configure
`maxMemoryBytes` on `PixiStream`, or pass `{ maxMemoryBytes }` as the third
`AssetLoader` constructor argument. The default limit is `Number.MAX_SAFE_INTEGER`.
Limits must be nonnegative safe integers; zero is valid.

`setMemoryLimit(bytes)` changes the shared limit at runtime and schedules LRU
collection if necessary. Use `await manager.collect()` to wait for eviction.
Active references remain protected even if they alone exceed the new limit.

```ts
const manager = new PixiStream({ maxMemoryBytes: 128 * 1024 * 1024 });
manager.register({ id: 'level-1', src: '/assets/level-1.png', type: 'texture' });
await manager.acquire('level-1');
manager.release('level-1');
await manager.collect();
console.log(manager.getMemoryStats());
console.log(manager.getUnloadCandidates());
await manager.unload('level-1');
```

Successful Texture loads contribute their physical TextureSource size once,
including when several IDs or Texture objects share it. JSON and other non-Texture
results contribute no bytes. Single-level RGBA8/BGRA8 2D images use four bytes
per pixel. For Pixi compressed sources, the budget sums the byte lengths of
all uploaded mip levels. Unsupported layouts reject loading and request cleanup.
The default adapter registers Pixi's KTX parser on the first `.ktx` request.
For KTX2, register `pixi.js/ktx2` and set local transcoder URLs with
`setKTXTranscoderPath` before loading. The demo uses a dedicated worker for single-level sRGB UASTC, selecting the standard PixiJS loader at build time for other KTX2 profiles. This estimates managed source storage, rather than measuring GPU residency.

Every successful `acquire` updates `lastUsed` (Unix milliseconds). A monotonic
sequence orders acquisitions even when the clock returns equal values or moves
backward. `getUnloadCandidates()` returns immutable snapshots of loaded, idle
resources in LRU order, excluding pending acquisitions, active aliases and
resources already unloading. Never use a resource after releasing its last reference.

Automatic full collection is scheduled after a successful load or the last
release if the budget is exceeded. `release` does not destroy anything synchronously.
There is no frame-based polling. `collect()` awaits the current collection or starts
one, unloading oldest candidates sequentially until usage is within the limit or
no candidates remain. It retains idle resources when already within the limit.
Active resources may therefore keep usage above the limit. Collection rechecks
ownership after each asynchronous unload; acquisition during eviction waits and
then reloads. Lifecycle changes during collection request another check.

Statistics expose `usedBytes`, `limitBytes`, `usagePercent`, `exceeded` and
`sourceCount`. Full unload removes tracking and returns entries to `registered`;
GPU-only eviction preserves the estimate because the source remains cached.
Collection failures retain resources when the adapter has not destroyed them,
continue with other candidates, and reject explicit `collect()` with an
`AggregateError`. Automatic failures are caught to avoid unhandled rejections;
use explicit `collect()` or `unload()` to observe errors and retry.

Loaders sharing a registry share budget, LRU and collection. Omitting the limit
reuses the existing one; explicitly specifying a different limit rejects construction.
`BudgetAssetAdapter` remains available for callers maintaining a separate external
budget, but it is no longer required for manager accounting or automatic cleanup.

For an existing registry use `new AssetLoader(registry)`. Its `load`, `acquire`,
`release`, `unload`, `getResource` and `canUnload` methods have the same behavior. `loader.references`
provides the existing Reference Counter diagnostics. Multiple loaders over the
same registry share loading Promises, cache and reference counts. For custom I/O
or tests pass an `AssetLoadAdapter` as the second constructor argument, or use
`new PixiStream({ registry, adapter })`; shared loaders must use the same adapter
object. Custom adapters may implement `unloadGpu` for GPU-only eviction and omit `unload` for load-only use; explicit unloading then rejects. Independent registries have independent manager state; the default
adapter additionally benefits from PixiJS's global cache.

Build and test from the repository root with `npm run build` and `npm test`.

## Diagnostics and potential leaks

The programmatic API is available on both `PixiStream` and `AssetLoader`. No overlay,
timer or render ticker is installed. Diagnostics never collect, release or unload
resources. Existing automatic budget collection still runs at its usual lifecycle points.

```ts
const manager = new PixiStream({
  maxMemoryBytes: 128 * 1024 * 1024,
  debug: true,
  diagnostics: { leakThresholdMs: 60_000 },
});
manager.register({ id: 'level-1', src: '/assets/level-1.png', type: 'texture' });
await manager.acquire('level-1');

console.log(manager.getStats());
console.log(manager.getAssetInfo('level-1'));
const onLeak = (asset: import('@pixi-stream/asset-loader').PotentialLeak) => {
  console.warn('Potential leak:', asset.id, asset.heldForMs);
};
manager.on('potentialLeak', onLeak);
console.log(manager.findPotentialLeaks()); // explicit scan when needed
manager.off('potentialLeak', onLeak);
```

`getStats()` returns an immutable snapshot containing the existing memory fields
(`usedBytes`, `limitBytes`, `usagePercent`, `exceeded`, `sourceCount`), plus
`loadedResourceCount` (loaded IDs, including aliases and non-texture assets) and
`activeReferences` (total unreleased successful acquisitions). Pending acquisitions
are excluded. Shared texture sources contribute memory only once. These bytes
estimate cached texture storage, not actual process RAM or GPU residency.

`getAssetInfo(id)` returns `undefined` for an unknown ID, otherwise an immutable
snapshot with registry metadata, state, `refCount`, `estimatedBytes` and `lastUsed`.
Each loaded texture reports the estimate of its whole source, so alias estimates
must not be summed. Non-texture sizes are unknown (`null`); assets that are not loaded report `0`. `lastUsed` records the last successful load or acquisition,
remains available after unloading, and is `null` before first successful use.

`debug` defaults to `false`. Basic statistics and load/unload/budget events work
in either mode. Debug enables warnings, leak scanning and detailed lifecycle fields:
`loadStartedAt`, `loadedAt`, `loadDurationMs`, `lastAcquiredAt`, `lastReleasedAt`,
`unloadedAt` and `heldSince`. Timestamps are Unix milliseconds; absent observations
and detailed fields with debug disabled are `null`. Load duration is elapsed
milliseconds clamped to zero on a backward clock adjustment. Fields describe the
latest observed operations; failed loading/unloading does not record successful
completion. Unloading preserves history until unregistering; a newly registered ID
starts fresh. GPU-only eviction records `unloadedAt` but retains loaded state and
source size. Direct changes through `loader.references` or `registry.setState`
bypass loader lifecycle tracking; use the manager methods to obtain complete history.

`findPotentialLeaks()` returns immutable asset snapshots extended with `heldForMs`
when `refCount > 0` has persisted **longer than** `leakThresholdMs` (default 60,000).
The threshold must be finite and nonnegative. The ownership period starts at the
first successful acquire, survives further acquires and partial releases, and
resets when the last reference is released. Each explicit scan emits `potentialLeak`
and a debug warning for every result. Long ownership is only a possible leak,
since an asset may intentionally stay acquired. With debug disabled the result is `[]`.

Subscribe with `on(event, listener)` and remove the same callback with
`off(event, listener)`; both methods return the manager for chaining. Event payloads:

- `budgetExceeded`: a statistics snapshot when usage crosses above the budget,
  detected on load, last release or explicit collection. Repeated checks during
  the same excess do not repeat the event. Reads do not emit events; resizing a
  texture is noticed on the next lifecycle check or explicit `collect()`.
- `assetLoaded`: an asset snapshot after a successful load, once per loaded ID;
  concurrent acquisitions and cache hits do not emit additional load events.
- `assetUnloaded`: an asset snapshot plus `target: 'gpu' | 'all'`, emitted for
  every affected alias after successful eviction. Full eviction reports
  `state: 'registered'`; GPU eviction reports `state: 'loaded'`.
- `potentialLeak`: a potential leak snapshot, emitted during an explicit debug scan.

Callbacks run synchronously; their exceptions are caught so a diagnostic subscriber
cannot turn successful resource I/O into a failure. Debug logs subscriber exceptions.
Snapshots are shallow-frozen, matching the existing metadata convention.

Managers sharing a registry share history, events, debug mode and leak threshold.
Omitting diagnostic options inherits the existing configuration; explicitly
conflicting options reject construction. Remove subscriptions when their consumer
is no longer needed. Diagnostic history uses weak descriptor keys and does not
keep unregistered assets or their resources alive.
