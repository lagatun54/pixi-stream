import { createReadStream, statSync } from 'node:fs';
import { extname, join } from 'node:path';

export const gzipContentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

export function acceptsGzip(header = '') {
  const encodings = header.toLowerCase().split(',').map(value => value.trim().split(/\s*;\s*q\s*=\s*/));
  const gzip = encodings.find(([key]) => key === 'gzip') ?? encodings.find(([key]) => key === '*');
  return !!gzip && Number(gzip[1] ?? 1) > 0;
}

export function gzipPreview(mode, dir) {
  return (req, res, next) => {
    const path = req.url.split('?')[0];
    const name = path === '/' ? 'index.html' : path.slice(1);
    // Avoid a second compression pass on KTX2, Zstandard and audio, including range responses.
    const accepts = acceptsGzip(req.headers['accept-encoding']);
    delete req.headers['accept-encoding'];
    if (!/^(index\.html|assets\/[\w.-]+\.(?:js|css|txt|wasm))$/.test(name)) return next();
    res.appendHeader('Vary', 'Accept-Encoding');
    if (!accepts || req.headers.range || !['HEAD', 'GET'].includes(req.method)) return next();
    const file = join('.build', 'gzip', mode, name + '.gz');
    const original = statSync(join(dir, name), { throwIfNoEntry: false });
    const gz = statSync(file, { throwIfNoEntry: false });
    if (!original?.isFile() || !gz?.isFile() || gz.mtimeMs < original.mtimeMs) return next();
    res.setHeader('Content-Type', gzipContentTypes[extname(name)]);
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', gz.size);
    if (name === 'index.html') res.setHeader('Cache-Control', 'no-cache');
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).on('error', next).pipe(res);
  };
}
