# Brick Quest

Use the playable demo to watch how texture ownership, cache eviction and background loading affect a scene. [Loading order](asset-loading.md) · [Addressables and S3](addressables.md) · [PixiStream](../README.md)

## Run locally

Development and production builds require Bun 1.5 or later, FFmpeg, and ffprobe. Automatic sample rate selection uses FFmpeg's `asdr` filter. The optional MP3 build requires libmp3lame.
Bun installs the Basis Universal encoder with the other dependencies.

```sh
bun install --frozen-lockfile
bun run dev
```

Move with the arrow keys or **A** and **D**. Press **Space** to jump. Click a coin box to collect it directly. Use **+ Brick** to add a sprite that shares a texture, then **+ New color** to use a different texture. Watch the memory chart while you unload the color or reduce the budget.

## Build and preview

`bun run build` clears `dist/` and builds the game with KTX2 and optimized FLAC. To deploy, publish `dist/index.html` and the entire `dist/assets/` directory, including the decoder licenses. The size report is written to `.build/sizes.json`. Run `bun run preview` to serve the production build.

`bun run build:compare` also builds a PNG and MP3 VBR V0 version in `.build/png-mp3` for comparison and for browsers without FLAC support. Run `bun run preview:png` to preview it.

### Standalone AOT server

```sh
bun run build:aot
./.build/brick-quest
```

Open `http://127.0.0.1:4173`. Set `HOST` and `PORT` to change the listening address. On Windows, run `.build/brick-quest.exe`.

The experimental [Bun AOT compiler](https://bun.com/docs/compiler/aot) compiles the HTTP server to machine code for the build machine's OS and architecture. The executable contains the Bun runtime and the browser build, including precompressed files. You can move it to another machine with the same OS and architecture and run it without installing Bun or Node.js. Any Addressables groups configured as remote are still fetched from their catalog URLs.

In the size report, `totalBytes` is the sum of all file sizes before HTTP compression. `gzipBytes` counts the compressed sizes of gzipped files and the original sizes of files served as-is. Both totals include all renderers. `textures` counts local textures in the catalog, and `textureFiles` counts the files after packing. `transcoderBytes` totals the standalone decoder files. The main JavaScript bundle, including the PixiJS integration code, and license files count toward `otherBytes`.

## Gzip

`bun run build` writes precompressed files to `.build/gzip/ktx2-flac/`. The comparison build uses `.build/gzip/png-mp3/`. Zopfli runs at build time. The script decompresses the result to verify it and reuses cached results for unchanged files. Textures, audio, and Zstandard files are served as-is.

`bun run preview` serves precompressed files with `Content-Encoding: gzip` when the client accepts gzip. To deploy on Nginx, copy the contents of `.build/gzip/ktx2-flac/` over a copy of `dist/`, preserving the originals and directory structure. Enable `gzip_static on;` and `gzip_vary on;` in the site configuration. If your hosting service compresses responses, publish `dist/` on its own.

To package the game as a single file, run `bun run build:gzip`. This requires `tar` and creates `.build/brick-quest.tar.gz` from the original files without the duplicate `.gz` files. Extract the archive and serve its contents over HTTP.

## JavaScript size

After the build, `.build/javascript.json` lists the minified, gzip, and Brotli sizes for each JavaScript file. The report measures compression per file and includes the decoder code. The browser loads only its chosen renderer, so the sum of all rows exceeds the startup transfer size. Enable Brotli or gzip on the game server to reduce transfer size.

The game uses `skipExtensionImports` and explicitly imports PixiJS events. Vite excludes two dynamic imports for the standard extension bundles. If you add features such as filters, import the corresponding extension in the app. After upgrading PixiJS, check whether `browserAll` and `webworkerAll` have returned to the build.

With the `pixi-stream-textures` build condition, PixiStream uses `Loader` with format handlers selected from the catalog. The game gets asset URLs from Vite and the configured remote catalogs. The catalog registers the appropriate handlers for PNG, KTX, and KTX2. The demo loads sound through a dedicated PixiJS `Loader` with a Web Audio parser, then plays the decoded buffers through Web Audio. With the default build conditions, the PixiStream packages use the standard `Assets` API and support other asset types.

## Canvas 2D

PixiJS automatically selects Canvas 2D when WebGL and WebGPU are unavailable. To force Canvas 2D for testing, start `bun run preview` and add `?renderer=canvas` to the game URL, for example `http://localhost:4173/?renderer=canvas`.

In the main build, a Web Worker decodes sprites from the same KTX2 atlases to RGBA8. PixiJS receives the pixel array through `BufferImageSource`. The build can use these atlases without PNG duplicates. Canvas 2D uses four bytes per pixel, so the same memory budget may hold fewer textures than it would with BC7 or ASTC.

## KTX2 atlases

The [atlas builder](../scripts/atlases.mjs) packs small PNG textures into vertical atlases by [loading stage](../src/textureGroups.ts) and groups the rest by directory. It copies UASTC blocks with four-pixel alignment and compresses them together with Zstandard without re-encoding the images. If an atlas is at least as large as the individual files combined, the build keeps the individual files. Prebuilt KTX2 files in `assets` also remain standalone.

The starting sprites use one atlas. Decorations and platform variants have separate atlases. The part of a sprite URL after `#` specifies the vertical offset, width, and height. The Web Worker combines requests, keeps the two most recently decompressed atlases in memory up to 256 KiB each, and sends only the selected texture to the GPU. Each sprite retains an independent lifetime in the PixiStream cache. Changing a sprite updates its atlas hash.

## KTX2 decoding

The game uses a [compact loader](../src/loadKtx2.ts) for single-mip-level UASTC 4×4 sRGB textures. One Web Worker decompresses Zstandard data and reuses WebAssembly memory. On first use, the browser loads one of the [Khronos modules](../src/vendor/uastc/README.md) based on the GPU formats it supports.

| Format | WASM module | Zstandard size in the build | Texture storage |
| --- | ---: | ---: | --- |
| BC7 | 14,650 B | 4,972 B | 16 bytes per 4×4 block |
| ASTC | 12,212 B | 4,113 B | 16 bytes per 4×4 block |
| RGBA8 | 24,158 B | 4,748 B | 4 bytes per pixel |

Serve `.zst` files as binary data. The Web Worker decompresses the module.

RGBA8 provides a compatible fallback when BC7 and ASTC are unavailable and uses more memory. If any KTX2 file falls outside the supported profile, Vite uses the standard PixiJS loader with a local libktx for the entire build. The size report reflects this choice. The PNG build omits the UASTC modules.

## Asset loading

Edit `src/assetLoadPlan.ts` to set the startup order and the sequential background queue. The guide explains how to change the plan, read the Addressables counters, and verify loading in the browser. [Loading plan](../src/assetLoadPlan.ts) · [Brick Quest loading guide](asset-loading.md)

- The limit shown in the UI includes sprite data. PixiStream uses the remaining budget for textures and evicts sources that have gone unused the longest. In-use textures are protected and can exceed the limit. The chart excludes audio, JS memory, and GPU overhead.
- For files with content hashes in their names, you can serve `Cache-Control: public, max-age=31536000, immutable`, as Vite Preview does. Keep revalidation enabled for HTML.

## Adding assets

Put textures and sounds in `assets` and rebuild. The build uses a prebuilt KTX2 file when one shares the same name as a source texture. Derived files are cached in `generated-textures` and `generated-audio` based on the source contents and encoding settings.

## Audio conversion

Vite automatically prepares FLAC files from audio in `assets` during development and builds. For standalone conversion, run the [audio tool](../scripts/audio.mjs) from the project root.

```sh
bun run audio
bun run audio "./game sounds" --out ./flac
bun run audio assets/sounds/coin.wav --out ./flac --rate source
bun run audio --help
```

With no arguments, the tool scans `assets` recursively and writes the results to `generated-audio`. When scanning directories, it recognizes WAV, AIFF, FLAC, MP3, AAC, M4A, OGG, Opus, and the other extensions listed in the help output. FFmpeg detects the format of a file passed directly. The tool uses the first audio track in the container.

| `--rate` value | How the sample rate is selected |
| --- | --- |
| `auto` (default) | For recordings above 16 kHz, the tool tests resampling to 16 kHz and back. It chooses the compact profile if every channel has a signal-to-distortion ratio of at least 70 dB. It keeps the original sample rate if the score is lower or the analysis is unavailable. |
| `source` | Keeps the original sample rate. Use it for music or recordings where preserving high frequencies matters. |
| `16000` | Downsamples recordings above 16 kHz to 16 kHz without a distortion check. Recordings at or below 16 kHz keep their original sample rate. |

The compact profile uses 16-bit PCM. Keeping the original sample rate preserves up to 24 bits. Downsampling changes the signal and limits bandwidth to 8 kHz. Analysis across the whole recording can miss brief high-frequency sounds. Converting MP3 or AAC to FLAC may increase file size without recovering lost details.

The tool verifies the sample rate, channel count, and decoded FLAC hash against the prepared PCM. It preserves the original files and retains the directory structure and source extension in the output path. When the source or settings change, it creates a file with a new hash. The build includes only the current files. If a directory contains multiple files with the same base name, the game prefers WAV, then FLAC, then AIFF. The standalone tool converts all variants.

If a file fails, the tool continues processing the rest and exits with a nonzero status. Its summary reports processed files, cache hits, errors, and the total size before and after conversion.

Running `bun scripts/sounds.mjs` regenerates and overwrites the game's three source WAV files.

### 3D crystal

On WebGL 2, Brick Quest displays a rotating crystal above the middle coin box. It uses `Models/crystal.glb` from the `extras` group. Rebuild that catalog after changing the model in Studio. Canvas mode and older catalogs without the model keep the 2D level.

Use **+ Crystal** to add up to three crystals. Jump into one to select it and increment **Touches**. Land and jump again for another touch. Clicking or tapping selects a crystal without earning a touch. The selected crystal appears larger. **Remove** removes the selection and keeps the model cached. **Unload all** clears the crystals and releases the shared model. **Load** brings back the first crystal.
