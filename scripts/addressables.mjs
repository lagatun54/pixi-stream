import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { groups } from '../src/addressableGroups.ts';
import { prepareAssets, scanAssets, selectGroups } from './game-assets.mjs';

const types = {
  '.ktx2': 'image/ktx2', '.ktx': 'image/ktx', '.png': 'image/png',
  '.flac': 'audio/flac', '.mp3': 'audio/mpeg', '.json': 'application/json',
};

export function buildGroups(mode, names, out = '.build/addressables') {
  if (!['ktx2-flac', 'png-mp3'].includes(mode)) throw new Error('Unknown mode: ' + mode);
  const selected = selectGroups(names);
  const sources = scanAssets(mode);
  return [...selected].map(group => {
    const { entries, frames, fullDecoder } = prepareAssets(sources.filter(source => source.group === group));
    if (!entries.length) throw new Error('Empty group: ' + group);
    const dir = join(out, mode, group);
    mkdirSync(dir, { recursive: true });
    const objects = new Map();
    const files = entries.map(({ name, file, bytes }) => {
      const frame = frames.get(name);
      const source = frame?.file ?? file;
      if (!objects.has(source)) {
        const data = readFileSync(source);
        const key = createHash('sha256').update(data).digest('hex').slice(0, 32) + extname(name);
        writeFileSync(join(dir, key), data);
        objects.set(source, { key, fileBytes: data.length });
      }
      const { key, fileBytes } = objects.get(source);
      const suffix = frame ? `#${frame.y},${frame.width},${frame.height}` : '';
      return { path: name, url: key + suffix, bytes, fileBytes };
    });
    const catalogData = Buffer.from(JSON.stringify({ version: 1, mode, group, fullDecoder, files }) + '\n');
    const temp = join(dir, 'catalog.' + process.pid + '.tmp');
    writeFileSync(temp, catalogData);
    renameSync(temp, join(dir, 'catalog.json'));
    const keys = new Set([...objects.values()].map(({ key }) => key));
    return { dir, catalogData, prefix: mode + '/' + group, keys: [...keys, 'catalog.json'] };
  });
}

export function destination(uri) {
  const match = /^s3:\/\/([a-z0-9][a-z0-9.-]*)(?:\/([\w./-]*))?$/.exec(uri ?? '');
  const prefix = match?.[2]?.replace(/\/$/, '') ?? '';
  if (!match || prefix.split('/').some(part => part === '.' || part === '..') || prefix.includes('//') || prefix.startsWith('/')) {
    throw new Error('Specify --to s3://bucket/prefix');
  }
  return { bucket: match[1], prefix };
}

export async function publish(bundles, target, client) {
  const { PutObjectCommand } = client ? await import('@aws-sdk/client-s3') : {};
  for (const { dir, catalogData, prefix, keys } of bundles) {
    // The catalog is the commit point. Never enumerate stale files or delete old releases.
    for (const name of keys) {
      const key = [target.prefix, prefix, name].filter(Boolean).join('/');
      const catalog = name === 'catalog.json';
      const url = `s3://${target.bucket}/${key}`;
      if (!client) {
        console.log('[dry-run]', url);
        continue;
      }
      try {
        await client.send(new PutObjectCommand({
          Bucket: target.bucket, Key: key, Body: catalog ? catalogData : readFileSync(join(dir, name)),
          ContentType: types[extname(name)],
          CacheControl: catalog ? 'no-cache' : 'public, max-age=31536000, immutable',
          ...(!catalog && { IfNoneMatch: '*' }),
        }));
        console.log('Uploaded', url);
      } catch (error) {
        if (catalog || error.$metadata?.httpStatusCode !== 412) throw error;
        console.log('Already exists', url);
      }
    }
  }
}

async function main() {
  const { values, positionals: [action, ...names] } = parseArgs({ allowPositionals: true, options: {
    mode: { type: 'string', default: 'ktx2-flac' }, all: { type: 'boolean' },
    to: { type: 'string' }, 'dry-run': { type: 'boolean' },
  } });
  if (values.all && names.length) throw new Error('Specify group names or --all');
  if (action !== 'build' && action !== 'upload') throw new Error('Expected build or upload');
  const target = action === 'upload' ? destination(values.to) : undefined;
  const bundles = buildGroups(values.mode, values.all ? Object.keys(groups) : names);
  for (const bundle of bundles) console.log(bundle.dir, '· files:', bundle.keys.length - 1);
  if (!target) return;
  if (values['dry-run']) return publish(bundles, target);
  const { S3Client } = await import('@aws-sdk/client-s3');
  const client = new S3Client({ forcePathStyle: Boolean(process.env.AWS_ENDPOINT_URL_S3) });
  try { await publish(bundles, target, client); }
  finally { client.destroy(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
