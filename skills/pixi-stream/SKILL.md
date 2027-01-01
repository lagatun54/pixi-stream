---
name: pixi-stream
description: Integrate PixiStream into PixiJS v8 projects, plan startup and background loading, manage scene ownership, and diagnose texture memory or asset loading failures. Use for pixi-stream and @pixi-stream/asset-loader.
---

# PixiStream

Inspect the project's package manager, PixiJS version, scene lifecycle and existing imports. Reuse its shared manager. For a new npm integration install `npm install pixi-stream "pixi.js@^8.21.0"` or use the equivalent command for the project's package manager. Preserve existing local archive imports from `@pixi-stream/asset-loader`.

Read README.md and GETTING_STARTED.md beside the installed package's package.json for API details and a Vite example. In the PixiStream repository use packages/asset-loader/ and follow AGENTS.md. Studio and Brick Quest are separate applications.

## Scene lifecycle

- Register each stable ID once with its real URL and type. Registration does no I/O. Use a single shared manager across scenes.
- Use `loadStartupAssets(manager, stages)` for sequential stages with parallel assets. Check optional failures. A required failure rolls back this run. Track the returned acquired IDs and release each once on teardown.
- Use `preloadBackgroundAssets(manager, ids)` or `manager.load(id)` for caching only. Inspect the background failure map. Acquire before using a cached asset.
- Each successful acquire needs one release. If a scene closes while awaiting an acquire, release the late success immediately. Never release a rejected acquisition.
- Remove sprites before releasing their textures. Keep shared textures and sources intact. A release can leave a cached resource.

```ts
import { Sprite, type Container, type Texture } from 'pixi.js';
import { PixiStream } from 'pixi-stream';

const manager = new PixiStream({ maxMemoryBytes: 64 * 1024 * 1024 });
manager.register({ id: 'hero', src: '/hero.png', type: 'texture' });

async function mountHero(stage: Container) {
  const texture = await manager.acquire<Texture>('hero');
  try {
    const sprite = stage.addChild(new Sprite(texture));
    return () => {
      sprite.destroy();
      manager.release('hero');
    };
  } catch (error) {
    manager.release('hero');
    throw error;
  }
}
```

Call the returned cleanup once, including when the scene has already closed by the time the promise resolves.

## Verify

Run the app's typecheck and build. Exercise two consumers of one ID, remove one and verify the other still renders. Test a failed request and retry. Compare ownership before and after scene teardown. The budget counts shared texture sources once. Active textures may exceed the limit. Check idle eviction after asynchronous cleanup.
