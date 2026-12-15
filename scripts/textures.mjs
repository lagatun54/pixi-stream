import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';

const require = createRequire(import.meta.url);
const encoder = require('@gpu-tex-enc/basis/package.json');
const options = ['-ktx2', '-uastc', '-uastc_level', '2'];

export function encodeKtx2(png) {
  const binary = encoder.bin['basisu-' + process.platform + '-' + process.arch];
  if (!binary) throw new Error('Basis Universal unavailable for this platform');
  const hash = createHash('sha256').update(encoder.version).update(options.join(' '))
    .update(readFileSync(png)).digest('hex').slice(0, 16);
  const output = join('generated-textures', relative('assets', png) + '.' + hash + '.ktx2');
  if (!existsSync(output)) {
    mkdirSync(dirname(output), { recursive: true });
    const temp = output + '.' + process.pid + '.tmp.ktx2';
    const exe = join(dirname(require.resolve('@gpu-tex-enc/basis')), binary);
    execFileSync(exe, [...options, '-file', png, '-output_file', temp], { stdio: ['ignore', 'pipe', 'inherit'] });
    renameSync(temp, output);
  }
  return output;
}
