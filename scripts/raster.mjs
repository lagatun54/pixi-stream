import sharp from 'sharp';
import { mkdirSync, renameSync } from 'node:fs';

// One subprocess per batch keeps the synchronous catalog API used by Vite and the CLI.
const jobs = await Bun.stdin.json();
mkdirSync('generated-textures/strips', { recursive: true });
for (const { width, height, layers, file, format, quality, background, input, extrude } of jobs) {
  const temp = file + '.' + process.pid + '.tmp';
  if (input) {
    await sharp(input).resize(width, height, { fit: 'fill', kernel: 'nearest' }).png().toFile(temp);
    renameSync(temp, file);
    continue;
  }
  if (extrude) {
    for (const layer of layers) {
      layer.input = await sharp(layer.input).extend({
        top: extrude, bottom: extrude, left: extrude, right: extrude, extendWith: 'copy',
      }).png().toBuffer();
    }
  }
  const image = sharp({ create: { width, height, channels: 4, background: format === 'jpg' ? background : '#00000000' } });
  await image.composite(layers).toFormat(format === 'jpg' ? 'jpeg' : format,
    format === 'jpg' ? { quality, chromaSubsampling: '4:4:4' } : format === 'png' ? { compressionLevel: 9 } : { quality, lossless: quality === 100, effort: 4 }
  ).toFile(temp);
  renameSync(temp, file);
}
