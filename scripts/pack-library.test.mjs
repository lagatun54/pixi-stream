import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('npm and local archives expose the loader with bundled dependencies and agent guidance', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'pixi-stream-test-'));
  try {
    for (const [name, flags] of [['pixi-stream', ['--npm']], ['@pixi-stream/asset-loader', []]]) {
      const result = Bun.spawnSync([process.execPath, 'scripts/pack-library.mjs', ...flags], {
        env: { ...process.env, PIXI_STREAM_PACK_DIR: directory },
        stderr: 'inherit',
      });
      expect(result.success).toBe(true);
      const archive = result.stdout.toString().trim();
      expect(Bun.spawnSync(['tar', '-xf', archive, '-C', directory]).success).toBe(true);
      const root = join(directory, 'package');
      const manifest = await Bun.file(join(root, 'package.json')).json();
      expect(manifest.name).toBe(name);
      expect(manifest.dependencies).toBeUndefined();
      expect(manifest.peerDependencies['pixi.js']).toBe('^8.21.0');
      expect(await Bun.file(join(root, 'SKILL.md')).exists()).toBe(true);
      for (const file of Object.values(manifest.exports['.'])) {
        expect(await Bun.file(join(root, file)).exists()).toBe(true);
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
