import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { acceptsGzip } from './gzip-preview.mjs';
import { gzipBuild } from './gzip.mjs';

test('gzip negotiation respects an explicit refusal even with a wildcard', () => {
  for (const header of [undefined, 'identity', 'br', 'gzip;q=0, *;q=1', '*;q=0.0']) {
    assert.equal(acceptsGzip(header), false);
  }
  for (const header of ['gzip', 'br, GZIP; q=0.7', '*', 'gzip;q=1, *;q=0']) {
    assert.equal(acceptsGzip(header), true);
  }
});

test('gzip cache reuses valid bytes, repairs damage, and prunes missing assets', async t => {
  const root = mkdtempSync(join(tmpdir(), 'pixi-gzip-'));
  const cwd = process.cwd();
  t.after(() => { process.chdir(cwd); rmSync(root, { recursive: true, force: true }); });
  process.chdir(root);
  const name = 'assets/game.js';
  const file = '.build/gzip/test/' + name + '.gz';
  const data = Buffer.from('const example = 42;\n'.repeat(100));
  const run = async bytes => {
    const build = gzipBuild('test');
    const size = await build.compress(name, bytes);
    build.finish();
    assert.equal(size, readFileSync(file).length);
    assert.deepEqual(gunzipSync(readFileSync(file)), bytes);
  };
  await run(data);
  await run(data);
  writeFileSync(file, 'invalid');
  await run(data);
  await run(Buffer.concat([data, data]));
  const empty = gzipBuild('test');
  assert.equal(await empty.compress('tiny.js', Buffer.from('1')), 1);
  empty.finish();
  assert.equal(existsSync(file), false);
  assert.equal(existsSync('.build/gzip/test/tiny.js.gz'), false);
});
