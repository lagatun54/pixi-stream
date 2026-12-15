# Use PixiStream in a PixiJS app

This example shows a player as soon as its texture is ready, then preloads a bonus texture in the background. The player can request the bonus at any time after startup. Removing the scene releases its texture references.

## Install

Use Node.js 22.22.3 or a compatible version for this Vite 7 example. Start in an empty directory containing `pixi-stream-asset-loader-0.1.0.tgz`. If you already have a Vite project, skip initialization and use its existing development tools.

```sh
npm init -y
npm install ./pixi-stream-asset-loader-0.1.0.tgz "pixi.js@^8.21.0"
npm install --save-dev vite@7 typescript@5.9
```

Keep the archive at the same relative path in your project so teammates and CI can run `npm ci`. To produce the archive from a PixiStream checkout, run `npm ci` and `npm run pack:library` at the repository root. The command writes the archive to `.build/library/`.

The package exports ES modules and TypeScript declarations. Import from `@pixi-stream/asset-loader`. The package includes its three internal dependencies. PixiJS is a peer dependency shared with your app.

## Create the example

Save two small PNG images as `public/hero.png` and `public/bonus.png`. Vite serves them at `/hero.png` and `/bonus.png`. You can replace these URLs with your own paths or CDN URLs.

Create `index.html` in the project root.

```html
<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>PixiStream example</title></head>
  <body>
    <p id="status" role="status">Starting…</p>
    <button id="action" disabled>Show bonus</button>
    <script type="module" src="/main.ts"></script>
  </body>
</html>
```

Create `main.ts` next to it.

```ts
import { Application, Sprite, type Texture } from 'pixi.js';
import {
  PixiStream, loadStartupAssets, preloadBackgroundAssets, type AssetLoadPlan,
} from '@pixi-stream/asset-loader';

const manager = new PixiStream({ maxMemoryBytes: 64 * 1024 * 1024 });
manager.register({ id: 'hero', src: '/hero.png', type: 'texture' });
manager.register({ id: 'bonus', src: '/bonus.png', type: 'texture' });

const plan: AssetLoadPlan = {
  startup: [{ message: 'Loading player', assets: ['hero'] }],
  background: ['bonus'],
};

const status = document.querySelector<HTMLElement>('#status')!;
const action = document.querySelector<HTMLButtonElement>('#action')!;

async function start() {
  const app = new Application();
  await app.init({ width: 360, height: 180, background: '#203045' });
  document.body.append(app.canvas);

  const { acquired } = await loadStartupAssets(manager, plan.startup, progress => {
    status.textContent = `${progress.message} ${progress.ready}/${progress.total}`;
  });
  const hero = app.stage.addChild(new Sprite(manager.getResource<Texture>('hero')!));
  hero.position.set(20, 40);
  app.render();
  status.textContent = 'Player ready';
  action.disabled = false;

  void preloadBackgroundAssets(manager, plan.background).then(failures => {
    for (const [id, error] of failures) console.warn(id, error);
  });

  action.onclick = async () => {
    action.disabled = true;
    let texture: Texture;
    try {
      texture = await manager.acquire<Texture>('bonus');
    } catch (error) {
      status.textContent = 'Bonus unavailable. Try again.';
      console.error(error);
      action.disabled = false;
      return;
    }
    const bonus = app.stage.addChild(new Sprite(texture));
    bonus.position.set(200, 40);
    status.textContent = 'Bonus ready';
    action.textContent = 'Leave scene';
    action.disabled = false;
    action.onclick = () => {
      action.disabled = true;
      app.destroy(true, { children: true });
      manager.release('bonus');
      for (const id of acquired) manager.release(id);
      status.textContent = `Active references: ${manager.getStats().activeReferences}`;
    };
  };
}

start().catch(error => {
  status.textContent = 'Startup failed. Check the console and reload.';
  console.error(error);
});
```

## Run and verify

```sh
npx tsc --noEmit --strict --target ES2022 --module ESNext --moduleResolution bundler main.ts
npx vite
```

1. Open Vite's local URL. **Player ready** appears after the first texture loads.
2. Click **Show bonus**. The second image appears. A pending preload and an acquisition of the same ID share one request.
3. Click **Leave scene**. The canvas disappears and the page reports **Active references: 0**. Idle resources remain eligible for reuse or eviction. Use `await manager.unload(id)` to explicitly evict an idle asset.

## Adapt the plan

| Goal | Change |
| --- | --- |
| Start several requests together | Put their IDs in one startup stage's `assets` array. |
| Wait for one group before starting another | Add a second stage to `startup`. Stages run in array order. |
| Continue if scenery is missing | Set `required: false` on its stage. Check the returned `failures` map and only create sprites for successful IDs. |
| Wait for an external task | Insert `{ prepare: async () => { await loadAudio() } }` using your own audio loader. Manage its cleanup in your app. |
| Preload textures after play begins | List IDs in `background` in priority order. The queue loads one at a time and returns a map of failures. |
| Fetch only when selected | Register the ID, omit it from both lists and call `acquire` when needed. |

Every successful `acquire` needs a matching `release`. Startup acquires one reference for each distinct successful ID per run. A required failure rolls back those references. Background loading uses `load` and leaves the reference count unchanged, so the memory budget can evict preloaded textures. Destroy sprites before releasing their textures. [Ownership and memory API](README.md)

## Troubleshooting

- **npm returns 404 for a PixiStream package.** Install from the standalone archive produced by `npm run pack:library`. A plain workspace archive can require separate registry downloads.
- **The browser reports a missing image.** Check the request URL in the Network panel. For this example, `public/hero.png` should open at `/hero.png`.
- **TypeScript cannot resolve the package.** Use a module resolver that reads package exports, such as `bundler` for Vite. Run `npm ls @pixi-stream/asset-loader pixi.js` in the consuming project to check the installation and PixiJS version.
