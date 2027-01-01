# Asset Registry

An independent metadata registry for PixiStream. It has no PixiJS runtime dependency and does not load resources, count references, or unload assets. Create one instance and share it between the components that need the same registry.

```ts
import { AssetRegistry } from '@pixi-stream/asset-registry';

const registry = new AssetRegistry();
registry.register({ id: 'background', src: '/assets/background.png', type: 'texture' });
registry.register({ id: 'level-1', src: '/assets/level-1.json', type: 'json' });

registry.has('background'); // true
registry.get('background');
// { id: 'background', src: '/assets/background.png', type: 'texture', state: 'registered' }
registry.getAll(); // descriptors in registration order

// Record state reported by another component; this does not start a load.
registry.setState('background', 'loading');
registry.setState('background', 'loaded');
registry.unregister('background'); // true
```

`AssetRegistration` contains `id`, `src` (a URL or resource path), and `type`. These must be nonempty strings. `AssetType` is an application-defined string, so custom resource categories are supported. `AssetDescriptor` adds an `AssetState`: `registered`, `loading`, `loaded`, or `error`. New registrations always start at `registered`.

| Method | Behavior |
| --- | --- |
| `register(asset)` | Returns the descriptor. Repeating the same ID, source and type returns the existing descriptor without resetting its state. A different source or type under that ID throws. |
| `unregister(id)` | Removes the entry and returns whether it existed. Runs registered removal guards before deleting an existing entry. |
| `get(id)` | Returns a descriptor, or `undefined` for an unknown ID. |
| `has(id)` | Returns whether the ID exists. |
| `getAll()` | Returns a new array containing all descriptors in registration order. |
| `setState(id, state)` | Returns an updated descriptor. An unknown ID or invalid state throws. All four states can be assigned explicitly; no loading transition policy is enforced. |

Descriptors are frozen snapshots. Changes to the registration input or returned arrays cannot modify the registry. After `setState()`, call `get()` or `getAll()` again to obtain the current state; previously returned snapshots retain their old state. Removing and re-registering an ID creates a new entry at `registered`. Different IDs may reference the same URL.

Tests live in `packages/tests/asset-registry` and run through the package's public exports with `bun run test` from the repository root.

Reference counting is provided separately by `@pixi-stream/reference-counting`. `addUnregisterGuard(guard)` registers a callback that may throw to prevent removal; this keeps removal policies outside the metadata registry.
