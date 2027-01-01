# Reference Counting

Independent reference counting over an existing `AssetRegistry`. No PixiJS runtime dependency, resource loading or texture destruction.

```ts
import { AssetRegistry } from '@pixi-stream/asset-registry';
import { ReferenceCounter } from '@pixi-stream/reference-counting';

const registry = new AssetRegistry();
registry.register({ id: 'background', src: '/assets/background.png', type: 'texture' });
registry.setState('background', 'loaded');

const rc = new ReferenceCounter(registry);
rc.acquire('background'); // refCount: 1
rc.acquire('background'); // refCount: 2
rc.release('background'); // refCount: 1
rc.release('background'); // refCount: 0
rc.canUnload('background'); // true
```

`AssetEntry` extends registry metadata with readonly `refCount`, initially zero. Metadata remains in `AssetRegistry`; counts belong to this package. RC snapshots are frozen and retain their previous values.

| Method | Behavior |
| --- | --- |
| `acquire(id)` | Adds one reference in any state; returns an updated `AssetEntry`. Unknown IDs throw. |
| `release(id)` | Removes one reference; returns an updated `AssetEntry`. Unknown IDs and zero counts throw without changing data. |
| `getRefCount(id)` | Returns the count; unknown IDs throw. |
| `canUnload(id)` | True only for loaded assets with zero references; unknown IDs return false. Does not unload anything. |
| `getReferencedAssets()` | New array of snapshots with active references, in registration order, regardless of state. |
| `get(id)` | Current RC snapshot or undefined. |
| `getAll()` | New array of all RC snapshots in registration order. |
| `unregister(id)` | Delegates to the registry; active references block removal. |

Creating a counter installs a removal guard in the registry. Direct `registry.unregister(id)` calls also throw while references are active. Re-registration and state changes preserve counts. After all references are released, removal and re-registration start at zero. Counters over the same registry share counts; different registries and different IDs have independent counts, even when URLs match.

Run `bun run test` from the repository root. Tests are in `packages/tests/reference-counting`.
