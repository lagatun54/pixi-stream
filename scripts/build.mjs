import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { archiveGame, gzipBuild } from './gzip.mjs';
import { build } from 'vite';

const report = {};
const javascript = {};
const modes = process.argv.includes('--compare') ? ['ktx2-flac', 'png-mp3'] : ['ktx2-flac'];
for (const mode of modes) {
  let textures = 0;
  let dir;
  await build({ mode, logLevel: 'warn', plugins: [{
    name: 'measure-game-build',
    configResolved(config) { dir = config.build.outDir; },
    moduleParsed({ meta }) {
      if (meta.gameTextures !== undefined) textures = meta.gameTextures;
    },
  }] });
  const chunks = [];
  const gzip = gzipBuild(mode);
  const sizes = { textures, textureFiles: 0, textureBytes: 0, audio: 0, audioBytes: 0, models: 0, modelBytes: 0, transcoderBytes: 0, otherBytes: 0, totalBytes: 0, gzipBytes: 0 };
  for (const name of readdirSync(dir, { recursive: true })) {
    const file = statSync(join(dir, name));
    if (!file.isFile()) continue;
    sizes.totalBytes += file.size;
    if (/\.(html|js|css|txt|wasm)$/.test(name)) {
      const code = readFileSync(join(dir, name));
      const gzipBytes = await gzip.compress(name, code);
      sizes.gzipBytes += gzipBytes;
      if (name.endsWith('.js')) chunks.push({
        name, bytes: file.size, gzipBytes,
        brotliBytes: brotliCompressSync(code).length,
      });
    } else sizes.gzipBytes += file.size;
    if (/\.(png|jpg|webp|avif|ktx2?)$/.test(name)) {
      sizes.textureFiles++;
      sizes.textureBytes += file.size;
    } else if (/\.(flac|mp3)$/.test(name)) {
      sizes.audio++;
      sizes.audioBytes += file.size;
    } else if (name.endsWith('.glb')) {
      sizes.models++;
      sizes.modelBytes += file.size;
    } else if (/(libktx-|uastc[_.]).*\.(js|wasm|zst)$/.test(name)) sizes.transcoderBytes += file.size;
    else sizes.otherBytes += file.size;
  }
  gzip.finish();
  report[mode] = sizes;
  javascript[mode] = chunks.sort((a, b) => b.bytes - a.bytes);
}
console.table(report);
mkdirSync('.build', { recursive: true });
writeFileSync('.build/sizes.json', JSON.stringify(report, null, 2) + '\n');
writeFileSync('.build/javascript.json', JSON.stringify(javascript, null, 2) + '\n');

if (process.argv.includes('--archive')) {
  const archive = '.build/brick-quest.tar.gz';
  await archiveGame('dist', archive);
  console.log(archive, statSync(archive).size, 'B');
}
