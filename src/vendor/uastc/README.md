# Khronos Basis Universal Transcoders

These unmodified WebAssembly binaries are from the `wasm/` directory of
[`@babylonjs/ktx2decoder` 9.39.0](https://registry.npmjs.org/@babylonjs/ktx2decoder/-/ktx2decoder-9.39.0.tgz).
Only the UASTC to BC7, ASTC and sRGB RGBA8 modules are used. See [NOTICE](NOTICE.md)
and [Apache 2.0](license.md). Keeping the three binaries here avoids installing
the Babylon.js engine. Vite emits each module separately with a content hash.

SHA-256

```text
6846c972b4a52d938866f43896fd2b2450052da807cdd1285e898be80614d612  uastc_astc.wasm
be442ab8c0cbf734ded98e6ad38112aaba23c83bfeecac4213ded54631fc4eef  uastc_bc7.wasm
1f4d2e8bfef4e31679b23d473e1c410c29f7e485a739e76c5b357628f4190874  uastc_rgba8_srgb_v2.wasm
```
