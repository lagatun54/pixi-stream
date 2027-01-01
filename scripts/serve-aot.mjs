import { readdirSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { acceptsGzip, gzipContentTypes } from './gzip-preview.mjs';

const dist = join(import.meta.dir, '../dist');
const gzipDir = join(import.meta.dir, '../.build/gzip/ktx2-flac');
const files = new Map();
for (const name of readdirSync(dist, { recursive: true })) {
  const path = join(dist, name);
  const stat = statSync(path);
  if (!stat.isFile()) continue;
  const gzipPath = join(gzipDir, name + '.gz');
  const gzipStat = statSync(gzipPath, { throwIfNoEntry: false });
  const file = Bun.file(path);
  const gzip = gzipStat?.isFile() ? Bun.file(gzipPath) : null;
  const pathname = '/' + name.split(/[\\/]/).map(encodeURIComponent).join('/');
  files.set(pathname, { file, gzip, size: stat.size, gzipSize: gzipStat?.size, name });
}
files.set('/', files.get('/index.html'));

function serveAsset(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const asset = files.get(new URL(request.url).pathname);
  if (!asset) return new Response(null, { status: 404 });

  const { file, gzip, size, gzipSize, name } = asset;
  const headers = new Headers({
    'Content-Type': gzipContentTypes[extname(name)] ?? file.type,
    'Accept-Ranges': 'bytes',
  });
  if (name === 'index.html') headers.set('Cache-Control', 'no-cache');
  else if (/-[\w-]{8}\./.test(name)) headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  if (gzip) headers.set('Vary', 'Accept-Encoding');

  const range = request.headers.get('Range');
  const bytes = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (request.method === 'GET' && bytes && (bytes[1] || bytes[2])) {
    const start = bytes[1] ? Number(bytes[1]) : Math.max(0, size - Number(bytes[2]));
    const end = bytes[1] && bytes[2] ? Math.min(Number(bytes[2]), size - 1) : size - 1;
    if (start > end) {
      headers.set('Content-Range', `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    headers.set('Content-Length', String(end - start + 1));
    return new Response(file.slice(start, end + 1), { status: 206, headers });
  }

  const compressed = gzip && !range && acceptsGzip(request.headers.get('Accept-Encoding') ?? undefined);
  if (compressed) headers.set('Content-Encoding', 'gzip');
  headers.set('Content-Length', String(compressed ? gzipSize : size));
  return new Response(request.method === 'HEAD' ? null : compressed ? gzip : file, { headers });
}

const server = Bun.serve({
  hostname: process.env.HOST ?? '127.0.0.1',
  port: Number(process.env.PORT ?? 4173),
  fetch: serveAsset,
});
console.log(`Brick Quest listening on ${server.url}`);
