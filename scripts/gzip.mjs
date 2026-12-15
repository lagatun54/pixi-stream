import { mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, extname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { gzipAsync } from '@gfx/zopfli';

export async function archiveGame(dir, archive) {
  const env = { ...process.env, COPYFILE_DISABLE: '1' };
  const files = readdirSync(dir, { recursive: true }).filter(name => statSync(join(dir, name)).isFile());
  const size = files.reduce((total, name) => total + statSync(join(dir, name)).size, 0);
  // Keep the entire tar stream in memory only for small builds.
  if (size > 8 * 1024 * 1024 || files.length > 1000) {
    execFileSync('tar', ['-czf', archive, '-C', dir, 'index.html', 'assets'], { env });
    return;
  }
  files.sort((a, b) => extname(a).localeCompare(extname(b)));
  const tar = execFileSync('tar', ['-cf', '-', '-C', dir, ...files], { env, maxBuffer: 16 * 1024 * 1024 });
  const result = await gzipAsync(tar, { numiterations: 15 });
  if (!gunzipSync(result).equals(tar)) throw new Error('Invalid gzip archive');
  writeFileSync(archive, result);
}

// The original files remain available for clients without gzip support.
export function gzipBuild(mode) {
  const root = join('.build', 'gzip', mode);
  mkdirSync(root, { recursive: true });
  const stale = new Set(readdirSync(root, { recursive: true })
    .filter(name => name.endsWith('.gz') && statSync(join(root, name)).isFile()));
  return {
    async compress(name, bytes) {
      const file = join(root, name + '.gz');
      let result;
      if (stale.has(name + '.gz')) {
        const previous = readFileSync(file);
        try {
          if (gunzipSync(previous).equals(bytes)) result = previous;
        } catch { /* Regenerate an incomplete cache entry. */ }
      }
      result ??= await gzipAsync(bytes, { numiterations: 15 });
      if (result.length >= bytes.length) return bytes.length;
      if (!gunzipSync(result).equals(bytes)) throw new Error('Invalid gzip for ' + name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, result);
      stale.delete(name + '.gz');
      return result.length;
    },
    finish() {
      for (const name of stale) unlinkSync(join(root, name));
    },
  };
}
