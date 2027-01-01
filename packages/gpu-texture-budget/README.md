# GPU Texture Budget

Estimates memory used by PixiStream-managed texture sources. The main entry point
contains the estimator and tracker. The `./pixi` entry point adds budget accounting
to the common asset loader through `BudgetAssetAdapter`. `PixiStream` now provides
its own accounting and automatic LRU cleanup with `maxMemoryBytes`, `collect()`
and `getMemoryStats()`; the adapter is optional for a separate external tracker.

## One manager for textures and other assets

```ts
import { PixiStream } from '@pixi-stream/asset-loader';
import { TextureBudget } from '@pixi-stream/gpu-texture-budget';
import { BudgetAssetAdapter } from '@pixi-stream/gpu-texture-budget/pixi';
import { Sprite, type Texture } from 'pixi.js';

const budget = new TextureBudget(64 * 1024 * 1024);
const manager = new PixiStream({ adapter: new BudgetAssetAdapter(budget) });
manager.register({
  id: 'brick', src: '/assets/brick.png', type: 'texture',
  data: { scaleMode: 'nearest' },
});
manager.register({ id: 'level', src: '/assets/level.json', type: 'json' });

const texture = await manager.acquire<Texture>('brick');
const sprite = new Sprite(texture);
const level = await manager.load('level'); // loading alone creates no reference
console.log(budget.getStatistics());

sprite.destroy();
manager.release('brick'); // resource stays cached
await manager.unload('brick'); // idle resource and its budget entry are removed
```

All resources share `AssetRegistry`, `AssetLoader` and `ReferenceCounter`.
`BudgetAssetAdapter` only configures ordinary image textures and tracks their
memory; it has no loading Promise cache or consumer reference counter. Non-texture
results such as JSON pass through without affecting the budget. Every successful
`acquire` requires a matching `release`; `unload` does not release references.
A failed unload preserves both the cache and budget, so `unload` can be retried.

For temporary GPU eviction use `await manager.unload(id, { target: 'gpu' })`.
The cached Texture and image source remain available. Subsequent acquisition
reuses that Texture and PixiJS uploads its pixels again when rendering requires
it. This does not reduce `usedBytes`: the budget estimates cached texture-source
storage, not GPU residency. Full `unload(id)` removes both cache and budget
tracking, while PixiJS destroys the texture and its source. For custom storage,
implement `unloadGpu` separately; the adapter never substitutes full destruction
for an unsupported GPU-only request.

Texture registrations accept PixiJS parser options in `data`. The adapter defaults
texture requests to `rgba8unorm`, one mip level and no automatic mipmaps. User
options override these defaults; unsupported layouts fail budget validation and
trigger cleanup. Shared texture sources are counted once. IDs sharing a source
can be unloaded together only when every owner has released it.

For tests or alternative storage, pass an `AssetLoadAdapter` as the second
argument to `BudgetAssetAdapter`; it must provide both `load` and `unload`.
Use one adapter instance per shared registry. Destroy sprites before unloading
their texture, and route managed resource operations through `PixiStream`.

The former `TextureAssetRegistry`, `PixiTextureLoader`, `PixiTextureUnloader` and
`TextureAssetAdapter` exports have been removed. Replace `loadTexture(url, options)`
with registration plus `acquire(id)`, and `unloadTexture(url)` with `release(id)`
followed by `unload(id)`.

## Estimator and manual tracker

The main entry point can also be used without the PixiJS asset manager:

```ts
import { TextureBudget, estimateTextureMemory } from '@pixi-stream/gpu-texture-budget';

estimateTextureMemory({ width: 1024, height: 1024, format: 'rgba8unorm' }); // 4 MiB

const budget = new TextureBudget(64 * 1024 * 1024);
budget.registerSource(texture.source);
const { usedBytes, limitBytes, usagePercent, exceeded } = budget.getStatistics();
budget.unregisterSource(texture.source);
```

`registerTexture` and `unregisterTexture` can track texture objects instead. Multiple texture objects sharing the same source are counted once. Repeated registration of the same object is idempotent. When using `BudgetAssetAdapter`, let the adapter own budget registration for managed textures.

The estimate uses `pixelWidth` and `pixelHeight`, because PixiJS `width` and `height` can be divided by the resolution. Statistics recalculate from current source dimensions on each query. A tracked source destroyed during asynchronous unloading keeps its estimate until the owner unregisters it; already destroyed sources cannot be registered. The estimate is `width × height × 4` bytes and covers one ordinary, uncompressed, single-sample 2D RGBA8/BGRA8 level (`rgba8`, `rgba8unorm`, `rgba8unorm-srgb`, `bgra8unorm`, or `bgra8unorm-srgb`). For Pixi compressed sources, the tracker totals the bytes in the mip buffers after transcoding. Other formats, uncompressed mipmaps, multisampling, layered/3D textures, render textures, and invalid sizes throw. Renderer allocations are outside this package's current scope. The result is an estimate of texture pixel storage, not a measurement of total GPU memory or residency.

## Tests in this repository

Tests live in the separate `packages/tests/gpu-texture-budget` section. Run `bun run test` from the repository root to build this package and run the tests against its public exports.

## Demo in this repository

Run `bun install --frozen-lockfile` and `bun run dev`, then open the local Vite page. The playable Brick Quest scene loads PNG or KTX2 textures from `assets/Default` through one `PixiStream` with a resizable cache. Arrow keys or A/D move the character; Space jumps; coin boxes can also be clicked. **+ Brick** creates another sprite sharing the blue brick texture. **+ New color** loads another texture source and creates a sprite. **− Unload color** destroys that sprite and releases the source. Collecting all coin boxes destroys their sprites and unloads their shared source.

The scene records a 30-second time series every 100 ms and immediately after object, asset, or limit changes. The package estimates texture storage. The demo adds a separate drawing-data estimate of 108 bytes per batched Sprite quad (4 vertices × 6 float32 slots plus 6 uint16 indices). The blue line and headline value show texture bytes plus this quad payload; the dashed orange line is the demo's combined limit; the green line is the number of live Sprite objects (right axis). The quad figure excludes JS object overhead and spare or pooled GPU buffers, so this remains an estimate rather than a measurement of all allocated memory.
