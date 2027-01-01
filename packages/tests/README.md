# Testing PixiStream

Run `bun install --frozen-lockfile` and `bun run test` from the repository root with Bun 1.5 or later, FFmpeg and ffprobe installed. The audio tests exercise FLAC and MP3 conversion. Use an FFmpeg build with the `asdr` filter and libmp3lame.

The private test workspace builds the library packages in dependency order and imports them through their public exports. The root command also checks the demo's loading flow, asset formats and build tools.

| Suite | Coverage |
| --- | --- |
| [Asset loader](asset-loader/) | Concurrent loads, retries, eviction, diagnostics, loading plans and media formats |
| [Registry](asset-registry/) | Registration, immutable metadata and guarded removal |
| [Reference counting](reference-counting/) | Shared ownership, release and unload eligibility |
| [Texture budget](gpu-texture-budget/) | Source memory estimates, shared textures and PixiJS integration |
| [Demo and build scripts](../../scripts/) | Startup order, gameplay pauses, Addressables, gzip and UASTC decoding |

## Run a focused check

After editing a library package, rebuild it before running a test file directly. This example checks startup rollback and a background request shared with an active consumer.

```sh
bun run build:library
bun test packages/tests/asset-loader/plan.test.mjs
```

To verify the distribution outside the workspace, run `bun run pack:library` and install the archive in a clean Vite project. [Standalone example](../asset-loader/GETTING_STARTED.md)
