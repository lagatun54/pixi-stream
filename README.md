# ![PixiStream](docs/pixistream.png)

<p align="center">
  <strong>Asset loading and texture memory management for PixiJS v8</strong>
</p>

<p align="center">
  <a href="packages/asset-loader/GETTING_STARTED.md">Getting started</a> ·
  <a href="docs/getting-started-ru.md">Установка и запуск на русском</a> ·
  <a href="docs/studio-ru.md">Редактор ресурсов</a> ·
  <a href="docs/commands-ru.md">Справочник команд</a> ·
  <a href="packages/asset-loader/README.md">API reference</a> ·
  <a href="docs/brick-quest.md">Playable demo</a> ·
  <a href="docs/addressables.md">Addressables &amp; S3</a>
</p>

PixiStream lets you declare which assets a scene needs before its first frame, then load the rest in the background or on demand. Concurrent requests for the same ID share one load. When the texture cache exceeds its budget, PixiStream evicts the least recently used idle textures and protects assets still in use.

## Install

Install the library in your application.

```sh
npm install pixi-stream "pixi.js@^8.21.0"
```

Import from `pixi-stream`. To enable the [agent skill](skills/pixi-stream/SKILL.md), copy `node_modules/pixi-stream/SKILL.md` to `.agents/skills/pixi-stream/SKILL.md` in your project and restart your agent.

### Local archive

Build the standalone archive from the repository root with [Bun 1.5 or later](https://bun.com/docs/installation).

```sh
bun install --frozen-lockfile
bun run pack:library
```

Copy `.build/library/pixi-stream-asset-loader-0.1.0.tgz` into your app and run the following command there.

```sh
bun add ./pixi-stream-asset-loader-0.1.0.tgz "pixi.js@^8.21.0"
```

Use `@pixi-stream/asset-loader` as the import name with the local archive. The archive includes ES modules, TypeScript declarations and all three internal dependencies. PixiJS is shared with your app. Keep the archive alongside your lockfile for reproducible installs.

## Load a scene

This example uses an existing PixiJS stage and two PNGs. The hero appears first. The bonus starts loading as soon as the hero joins the scene.

```ts
import { Sprite, type Container, type Texture } from 'pixi.js';
import { PixiStream, loadStartupAssets, preloadBackgroundAssets } from 'pixi-stream';

const assets = new PixiStream({ maxMemoryBytes: 64 * 1024 * 1024 });
assets.register({ id: 'hero', src: '/hero.png', type: 'texture' });
assets.register({ id: 'bonus', src: '/bonus.png', type: 'texture' });

const plan = {
  startup: [{ assets: ['hero'] }],
  background: ['bonus'],
};

export async function enterScene(stage: Container) {
  const { acquired } = await loadStartupAssets(assets, plan.startup);
  const hero = stage.addChild(new Sprite(assets.getResource<Texture>('hero')!));

  void preloadBackgroundAssets(assets, plan.background).then(failures => {
    for (const [id, error] of failures) console.warn(id, error);
  });

  return function leaveScene() {
    hero.destroy();
    for (const id of acquired) assets.release(id);
  };
}
```

Call the returned `leaveScene` function when the scene ends. When a player requests the bonus, `await assets.acquire<Texture>('bonus')` reuses a pending or cached load. Each successful acquisition needs one matching `release`. [Full example with Vite and TypeScript](packages/asset-loader/GETTING_STARTED.md)

| When you need an asset | How to load it | Lifetime |
| --- | --- | --- |
| Before the first frame | `loadStartupAssets` runs stages in order and loads IDs within a stage together. | Holds one reference per successful ID. Required failures roll back the run. |
| Soon after startup | `preloadBackgroundAssets` loads one ID at a time. | Idle textures can be evicted to meet the budget. |
| On player input | `acquire` starts or joins a load. | Protected until the last owner calls `release`. |

## Try Brick Quest

The included platformer shows texture reuse and eviction in a live memory chart. Install FFmpeg and ffprobe for the demo, then run these commands from the repository root.

```sh
bun install --frozen-lockfile
bun run dev
```

Open the local URL printed by Vite. Try **+ Brick** to reuse a texture, **+ New color** to add a different one, then **− Unload color** to release it. Expand **Addressables** to see file sizes and load times.

[Demo setup and production builds](docs/brick-quest.md) · [Loading order and retries](docs/asset-loading.md) · [Remote catalogs and S3](docs/addressables.md)

## Packages

| Workspace | Responsibility |
| --- | --- |
| [`@pixi-stream/asset-loader`](packages/asset-loader/README.md) | Public API, loading plans, cache eviction and diagnostics |
| [`@pixi-stream/asset-registry`](packages/asset-registry/README.md) | Asset IDs, source URLs, parser options and loading state |
| [`@pixi-stream/reference-counting`](packages/reference-counting/README.md) | Shared ownership and safe removal |
| [`@pixi-stream/gpu-texture-budget`](packages/gpu-texture-budget/README.md) | Texture source memory estimates and PixiJS adapters |

## Development

Follow the [spec-driven workflow](specs/README.md) for behavior changes. Define acceptance criteria before implementation and link each requirement to a named test or a manual check.

| Command | Result |
| --- | --- |
| `bun run build:library` | Compile the four packages and their TypeScript declarations. |
| `bun run pack:npm` | Create the npm release archive in `.build/library/`. |
| `bun run pack:library` | Create the installable archive in `.build/library/`. |
| `bun run spec:check` | Validate requirement IDs and test links. |
| `bun run test` | Check specifications, build the packages and run the [test suites](packages/tests/README.md). |
| `bun run build` | Type-check the demo and build KTX2 + FLAC assets in `dist/`. |
| `bun run preview` | Serve the production build locally. |
| `bun run build:aot` | Compile the Brick Quest HTTP server to native code and embed the production build in one executable. |

The demo uses artwork from [Kenney Brick Pack](https://kenney.nl/assets/brick-pack) and [Khronos texture decoders](src/vendor/uastc/README.md).
