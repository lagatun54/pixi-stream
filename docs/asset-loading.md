# Brick Quest asset loading

Brick Quest declares what it needs before play and what to preload afterward in one place, much like registering services in a DI container. The plan uses asset IDs, and the Addressables catalog resolves each ID to its bundled or remote file. [Asset loading plan](../src/assetLoadPlan.ts)

For another PixiJS app, use the public `loadStartupAssets` and `preloadBackgroundAssets` functions. Brick Quest maps its sound stage to a `prepare` callback and supplies its own catalog and progress UI. [Standalone installation and example](../packages/asset-loader/GETTING_STARTED.md)

## Default loading order

| Phase | What loads | When the game advances |
| --- | --- | --- |
| Prepare | Vite's bundled catalog entries are registered. PixiJS initializes the renderer while the game fetches and validates the configured remote catalogs. | The startup stages begin once the renderer and catalog checks finish. |
| Startup | Starting platform, player character, and coin box → all sound effects → dirt, stone, and crate. Assets within a stage can load together. | The game waits for each stage to finish before starting the next. After the final stage, it mounts the level, renders the first frame, and enables controls. |
| Background | Red → yellow → green platform textures. One asset finishes or fails before the queue starts the next. | The player can use the controls throughout the queue. |
| On demand | **+ New color** acquires a color texture. **Decor** acquires the selected texture. **+ Brick** reuses the starting platform texture. | An action that changes textures pauses play until it finishes. Sound effects play from the decoded buffers prepared at startup. |

During startup, blue bricks in the miniature follow texture progress and gold pickups follow sound progress. The two counters show assets ready to use across all startup stages. The current level requests six textures and ships with three sound effects.

## Configure the loading plan

Edit `assetLoadPlan` using asset IDs relative to `assets/` with the file extension removed. [Existing scene and platform IDs](../src/textureGroups.ts)

| Entry | How to configure it |
| --- | --- |
| `startup` | List stages in execution order. Each stage's `message` appears on the loading screen while it runs. |
| `kind: 'textures'` | List texture IDs in `assets`. Set `required: true` for textures the scene needs to render. Set `required: false` for textures the scene can omit. Both kinds finish before play begins. |
| `kind: 'sounds'` | Fetches and decodes all registered sounds in one required stage. Move this entry to change when audio loads. |
| `background` | List texture IDs in the order they should preload after the first frame. Use `[]` to disable background preloading. |

This example adds the exclamation box to the end of the background queue, after the platform colors.

```ts
background: [...colors, 'Default/Special/extra_box_exclamation'],
```

The box can still be selected in **Decor** while the queue runs. If its preload is in progress, the selection shares that request. If the texture is already cached, selection reuses it. If the queue has yet to reach it, the selection starts loading it immediately.

To move a texture into startup, add its ID to the `assets` array of the appropriate texture stage. Keep the hero, starting brick, and coin box in a required startup stage because the first frame uses all three. To change where a texture is served from, configure its Addressables group. The same asset ID works with both build profiles. [Addressables and S3](addressables.md)

## Cache and memory

Startup textures and textures used by the scene are acquired with a reference through `manager.acquire(id)`. For example, selecting a different decoration releases the previous prop's texture after the swap. The background queue uses `manager.load(id)` to populate the same cache without taking a reference. PixiStream can evict unused textures under memory pressure. If a preloaded texture has been evicted, the action loads it again when needed.

## Reading Addressables

Expand **Addressables** to see each group's source, progress, and timing. **Bundled** means the game serves the files. **Remote** links to the group's catalog at the configured base URL. For source configuration and publishing, see [Addressables and S3](addressables.md).

| Status | Meaning |
| --- | --- |
| **Loading catalog…** | The game is fetching or validating the remote catalog. |
| **Not loaded** | The group is registered and its files are waiting to be requested. |
| **Loading files…** | At least one previously unloaded file is being prepared. |
| **Last loaded** | Some of the group's files are ready. The remaining files can be requested later. |
| **Loaded** | Every registered file in the group has been loaded at least once in this page session. |
| **Catalog unavailable** or **Load failed** | The catalog or an asset request failed. The effect on gameplay depends on whether the asset is required. |

The startup bars count logical textures and sounds. Addressables counts unique file URLs within each group. Several sprites can come from one KTX2 atlas, so six ready textures can correspond to just a few files. Reusing or unloading an asset leaves the session's loaded-file count unchanged.

For example, `1 / 3 files · 3.84 KiB` means the game has loaded one of the group's three files, with a combined stored size of 3.84 KiB so far. The scene memory card separately estimates the texture and sprite data currently held by the game. In older catalogs, `≥` marks a known minimum and `— KiB` means the file sizes were unavailable.

A timestamp such as `Loaded · +0.42 s` measures when the group's latest new file became ready, with page navigation as time zero. It includes any time before the game requested that file and the time it took to prepare it.

## Failure and retry

- **Required startup assets** include the starting platform, player character, coin box, discovered sound effects, and any remote catalog containing them. A failure keeps gameplay stopped and shows **Retry**. Retry reloads the page and starts a fresh loading session.
- **Startup scenery** is optional. The game attempts to load dirt, stone, and the crate before play and skips any unavailable objects. An unavailable optional catalog also allows startup to continue.
- **Background colors** are cached without holding a reference, so the memory budget can evict them. If a preload fails, the queue continues and the game retries the texture when selected.
- **Colors and replacement decorations** can fail after startup. The game resumes and reports the error beside the controls. A failed texture request leaves the previous decoration in place. Select the texture again to retry.

If a remote catalog is unavailable, open its link in Addressables and check the base URL, permissions, and build profile directory (`ktx2-flac/` or `png-mp3/`). If it opens directly but the game still fails to read it, check the browser's Network and Console panels for the catalog response and cross-origin access errors. Check the asset requests separately when the catalog succeeds.

## Where to make changes

| File | Responsibility |
| --- | --- |
| [`src/textureGroups.ts`](../src/textureGroups.ts) | Starting textures, scenery, and available platform colors. |
| [`src/assetLoadPlan.ts`](../src/assetLoadPlan.ts) | Declares the startup stages in order, which textures are required, and the sequential background queue. |
| [`src/levelLoader.ts`](../src/levelLoader.ts) | Runs the loading plan and reports startup progress for textures and sounds. |
| [`src/gameFlow.ts`](../src/gameFlow.ts) | Tracks startup, play, and failure. Allows one optional load at a time and resumes play when it settles. |
| [`src/main.ts`](../src/main.ts) | Connects the flow to the UI, PixiJS ticker, input controls, and first frame. Uses `loadWhilePaused` for asset changes that need a pause. |
| [`index.html`](../index.html) and [`src/style.css`](../src/style.css) | Loading screen, miniature, and motion. The `data-loader-piece` attribute connects a piece to texture or sound progress. Reduced-motion mode keeps the progress feedback and removes the assembly and reveal animations. |
| [`src/gameAssets.ts`](../src/gameAssets.ts) and [`src/sounds.ts`](../src/sounds.ts) | Register and load textures through PixiStream. A dedicated PixiJS loader decodes audio through Web Audio and keeps the buffers for playback. |
| [`src/addressableGroups.ts`](../src/addressableGroups.ts), [`vite.config.ts`](../vite.config.ts), and [`src/addressablesPanel.ts`](../src/addressablesPanel.ts) | Define asset groups, choose bundled or remote sources, and track file counts, sizes, and readiness. |

## Verify locally

After installing the project dependencies, start Vite with bundled assets to verify the default plan independently of any saved remote catalog settings. Open the loopback URL printed by Vite. [Project setup](brick-quest.md#run-locally)

```sh
VITE_ADDRESSABLES_URL= VITE_ADDRESSABLES_GROUPS= bun run dev --host 127.0.0.1
```

1. In the browser's Network panel, disable the cache, enable network throttling, and reload. Check that the loader progresses from **Building the first platforms…** to **Preparing sound effects…** to **Adding scenery…**.
2. Expand **Addressables** after the level appears. With the default plan, `colors` loads after startup and `extras` stays at zero until you choose an extra texture. The KTX2 build can load all three platform colors from one atlas, so the file count can show `1 / 1`.
3. Use **+ New color**, then choose **Items · exclamation box** in **Decor**. A cached color is available immediately. With a slow texture request, the short loading status appears beside the controls and play resumes when the request settles.
4. Use **Play** on a startup sound and check that the sound group's file count stays the same.
5. Run `bun run test` for automated coverage of stage order, progress, failure recovery, and background loads. [Game flow tests](../scripts/game-flow.test.mjs)
