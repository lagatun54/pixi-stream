import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { S3Client } from '@aws-sdk/client-s3';
import { fetchGroup } from '../src/addressables.ts';
import { decor } from '../src/textureGroups.ts';
import { buildGroups as buildWithSettings, destination, publish } from './addressables.mjs';
import { addressablesSettings, loadAddressablesSettings, saveAddressablesSettings } from './addressables-settings.mjs';

const buildGroups = (mode, groups, out) => buildWithSettings(mode, groups, out, { atlases: {}, sounds: {} });
const mode = 'ktx2-flac';
const target = destination('s3://game-example/brick/v1/');
function output(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pixi-groups-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('standalone group keeps stable addresses, content hashes and atlas frames', async t => {
  const out = output(t);
  const [bundle] = buildGroups(mode, ['decor'], out);
  assert.deepEqual(readdirSync(join(out, mode)), ['decor']);
  const catalog = JSON.parse(readFileSync(join(bundle.dir, 'catalog.json')));
  const [key, manifest] = bundle.keys;
  assert.equal(manifest, 'catalog.json');
  const atlas = readFileSync(join(bundle.dir, key));
  const hash = createHash('sha256').update(atlas).digest('hex');
  assert.equal(key, hash.slice(0, 32) + '.ktx2');
  const url = 'https://cdn.example/brick/v1/ktx2-flac/decor/catalog.json';
  t.mock.method(globalThis, 'fetch', async (src, options) => {
    assert.equal(src, url);
    assert.equal(options.cache, 'no-cache');
    return Response.json(catalog);
  });
  const remote = { group: 'decor', mode, url, fullDecoder: false };
  const files = await fetchGroup(remote);
  assert.deepEqual(files.map(f => f.path).sort(), Object.values(decor).map(id => id + '.ktx2').sort());
  assert.equal(new Set(files.map(f => f.url)).size, files.length);
  for (const file of files) {
    assert.ok(file.url.startsWith(new URL(key, url).href + '#'));
    assert.equal(file.fileBytes, atlas.length);
  }
  const [, again] = buildGroups(mode, ['core', 'decor'], out);
  assert.deepEqual(again.catalogData, bundle.catalogData);
  const [png] = buildGroups('png-mp3', ['decor'], out);
  for (const file of JSON.parse(png.catalogData).files) {
    assert.ok(file.url.endsWith('.png'));
    assert.equal(file.fileBytes, readFileSync(join(png.dir, file.url)).length);
  }

  catalog.files[0].fileBytes = -1;
  await assert.rejects(fetchGroup(remote), /Invalid catalog entry/);
  delete catalog.files[0].fileBytes;
  assert.equal((await fetchGroup(remote))[0].fileBytes, undefined);

  catalog.files[0].url = 'https://other.example/file.ktx2';
  await assert.rejects(fetchGroup(remote), /Invalid catalog entry/);
  await assert.rejects(fetchGroup({ ...remote, group: 'core' }), /Incompatible catalog/);
});

test('replacing a file changes its URL and preserves other groups and old versions', t => {
  const cwd = process.cwd();
  const out = output(t);
  const crate = readFileSync('assets/' + decor.crate + '.png');
  const stone = readFileSync('assets/' + decor.stone + '.png');
  process.chdir(out);
  try {
    mkdirSync('assets/Default/Special', { recursive: true });
    const path = 'assets/' + decor.crate + '.png';
    writeFileSync(path, crate);
    writeFileSync('assets/other.png', stone);
    const [before, other] = buildGroups('png-mp3', ['decor', 'extras']);
    writeFileSync(path, stone);
    const [after] = buildGroups('png-mp3', ['decor']);
    assert.equal(JSON.parse(before.catalogData).files[0].path, JSON.parse(after.catalogData).files[0].path);
    assert.notEqual(before.keys[0], after.keys[0]);
    assert.deepEqual(readFileSync(join(before.dir, before.keys[0])), crate);
    assert.deepEqual(readFileSync(join(after.dir, after.keys[0])), stone);
    assert.deepEqual(readFileSync(join(other.dir, 'catalog.json')), other.catalogData);
  } finally { process.chdir(cwd); }
});

test('rejects invalid groups, paths and empty selections', () => {
  for (const names of [[], ['absent'], ['../core'], ['constructor']]) {
    assert.throws(() => buildGroups(mode, names), /groups?:/);
  }
  for (const uri of ['https://example.com', 's3://bucket/../game', 's3://bucket//game', '']) {
    assert.throws(() => destination(uri), /--to/);
  }
});

test('editor settings can be saved, overridden by the environment and switched back to bundled assets', t => {
  const path = join(output(t), '.addressables.local.json');
  assert.deepEqual(loadAddressablesSettings(path, {}), { url: '', remoteGroups: [], fromEnvironment: false });

  const saved = addressablesSettings(['sounds', 'decor'], ' https://cdn.example/brick/v1/ ');
  saveAddressablesSettings(path, saved);
  assert.deepEqual(loadAddressablesSettings(path, {}), { ...saved, fromEnvironment: false });
  assert.deepEqual(saved.remoteGroups, ['decor', 'sounds']);
  assert.deepEqual(loadAddressablesSettings(path, {
    VITE_ADDRESSABLES_URL: 'https://other.example/assets',
    VITE_ADDRESSABLES_GROUPS: 'colors',
  }), {
    url: 'https://other.example/assets', remoteGroups: ['colors'], fromEnvironment: true,
  });
  const allRemote = loadAddressablesSettings(path, { VITE_ADDRESSABLES_URL: saved.url });
  assert.deepEqual(allRemote.remoteGroups, ['core', 'decor', 'colors', 'sounds', 'extras']);
  assert.equal(allRemote.fromEnvironment, true);

  saveAddressablesSettings(path, addressablesSettings([], saved.url));
  assert.deepEqual(loadAddressablesSettings(path, {}), { url: '', remoteGroups: [], fromEnvironment: false });
});

test('editor rejects unknown groups, missing URLs and URL credentials or suffixes', () => {
  assert.throws(() => addressablesSettings(['unknown'], target.bucket), /Unknown group/);
  assert.throws(() => addressablesSettings(['core'], ''), /require a catalog base URL/);
  for (const url of ['//cdn.example', 'https:cdn.example', 'https://user@cdn.example', 'https://cdn.example/?', 'https://cdn.example/#']) {
    assert.throws(() => addressablesSettings(['core'], url), /Use an HTTP\(S\) URL/);
  }
});

// Exercise SDK serialization and error handling without a bucket or network access.
function mockS3(t, status) {
  const requests = [];
  const client = new S3Client({
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    region: 'us-east-1', maxAttempts: 1,
    requestHandler: { async handle(request) {
      requests.push(request);
      const statusCode = requests.length === 1 ? status : 200;
      return { response: { statusCode, headers: {}, body: Readable.from([]) } };
    } },
  });
  t.after(() => client.destroy());
  return { client, requests };
}

test('S3 publishes only referenced objects, accepts existing hashes and updates the catalog last', async t => {
  const [bundle] = buildGroups(mode, ['decor'], output(t));
  writeFileSync(join(bundle.dir, 'stale.ktx2'), 'old');
  const { client, requests } = mockS3(t, 412);
  await publish([bundle], target, client);
  assert.deepEqual(requests.map(r => r.path), bundle.keys.map(key => '/brick/v1/ktx2-flac/decor/' + key));
  const [atlas, catalog] = requests;
  assert.equal(atlas.method, 'PUT');
  assert.equal(atlas.headers['if-none-match'], '*');
  assert.equal(atlas.headers['content-type'], 'image/ktx2');
  assert.match(atlas.headers['cache-control'], /immutable/);
  assert.equal(catalog.headers['if-none-match'], undefined);
  assert.equal(catalog.headers['cache-control'], 'no-cache');
  assert.equal(catalog.headers['content-type'], 'application/json');
  assert.deepEqual(catalog.body, bundle.catalogData);
});

test('a failed object upload leaves the previous catalog intact', async t => {
  const bundles = buildGroups(mode, ['decor'], output(t));
  const { client, requests } = mockS3(t, 403);
  await assert.rejects(publish(bundles, target, client), e => e.$metadata.httpStatusCode === 403);
  assert.equal(requests.length, 1);
  assert.match(requests[0].path, /\.ktx2$/);
});
