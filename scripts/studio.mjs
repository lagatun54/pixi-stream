import { packBundle } from './bundles.mjs';
import { compressAudio } from './audio-compressor.mjs';
import { modelStats, uploadModel } from './models.mjs';
import { importTextures } from './import-textures.mjs';
import { sheetGeometry } from './atlases.mjs';
import { readFileSync, statSync } from 'node:fs';
import { loadSettings, saveSettings, validateSettings } from './asset-settings.mjs';
import { scanAssets, prepareAssets } from './game-assets.mjs';

export function studioRequest({ action, settings, group, sound, model, format }) {
  const options = action === 'list' ? loadSettings() : validateSettings(settings);
  const sources = scanAssets('ktx2-flac', undefined, options, action === 'list');
  if (action === 'resources') {
    return sources.filter(s => !s.detached).map(s => ({
      path: s.original, category: s.audio ? 'Sounds' : s.format === '.glb' ? '3D Models' : 'Atlas · ' + s.atlas,
    }));
  }
  if (action === 'list') {
    const originals = new Map(sources.map(s => [s.name, s.original]));
    return {
      settings: options,
      images: sources.filter(s => !s.audio && (s.encode || s.raster)).map(s => ({ original: s.original, group: s.atlas, repeat: originals.get(s.alias) })),
      models: sources.filter(s => s.format === '.glb').map(s => ({
        path: s.name, original: s.original, bytes: statSync(s.original).size,
      })),
      sounds: sources.filter(s => s.audio).map(s => s.original),
    };
  }

  if (action === 'save') {
    saveSettings(options);
    return {};
  }
  const size = path => statSync(path).size;
  if (action === 'model') {
    const source = sources.find(s => s.format === '.glb' && s.name === model);
    if (!source) throw new Error('Select an available model.');
    const { entries: [{ file }] } = prepareAssets([source], console.warn, options);
    const original = readFileSync(source.original);
    const packed = file === source.original ? original : readFileSync(file);
    const before = modelStats(original);
    const after = packed === original ? before : modelStats(packed);
    return {
      file, before: original.length, after: packed.length, meshopt: after.meshopt,
      trianglesBefore: before.triangles, trianglesAfter: after.triangles,
      imagesBefore: before.images, imagesAfter: after.images,
    };
  }
  if (action === 'sound') {
    const source = sources.find(s => s.audio && s.original === sound);
    if (!source || !['flac', 'mp3'].includes(format)) throw new Error('Select an available sound and choose FLAC or MP3.');
    const { entries: [{ file }] } = prepareAssets([{ ...source, format: '.' + format }], console.warn, options);
    return { file, before: size(sound), after: size(file) };
  }
  if (action !== 'atlas') throw new Error('Unknown Studio action.');
  const selected = sources.filter(s => s.atlas === group && !s.detached && !s.alias && !s.audio && (s.encode || s.raster));
  const { entries, frames } = prepareAssets(selected, console.warn, options);
  const files = new Set(), strips = new Map();
  const config = options.atlases[group];
  const oversized = [];
  let before = 0;
  for (const { name, file } of entries) {
    const original = selected.find(s => s.name === name).original;
    before += size(original);
    const frame = frames.get(name);
    files.add(frame?.file ?? file);
    if (!frame) {
      if (config?.enabled && (config.size || config.border || config.extrude || config.format !== 'ktx2') && !config.excluded.includes(original)) {
        const png = readFileSync(original);
        if ([16, 20].some(offset => Math.round(png.readUInt32BE(offset) * config.scale / 100) > sheetGeometry(config, group.startsWith('Atlases/')).available)) oversized.push(original);
      }
      continue;
    }
    if (!strips.has(frame.file)) strips.set(frame.file, []);
    strips.get(frame.file).push({ original, ...frame });
  }
  return {
    oversized,
    singles: entries.filter(e => !frames.has(e.name)).map(e => ({ file: e.file, original: selected.find(s => s.name === e.name).original })),
    before, after: [...files].reduce((sum, file) => sum + size(file), 0),
    strips: [...strips.values()].map(items => items.sort((a, b) => a.y - b.y)),
  };
}

export function studioMiddleware(invalidate, remoteGroups) {
  return async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    const host = req.headers.host;
    const type = req.headers['content-type'] ?? '';
    const kind = req.headers['x-studio-import'];
    const audio = kind === 'audio' && type === 'application/octet-stream';
    const importing = audio || (type.startsWith('multipart/form-data;') && ['textures', 'model'].includes(kind));
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)
      || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
      || !['http://' + host, 'https://' + host].includes(req.headers.origin)
      || req.method !== 'POST' || (!importing && type !== 'application/json')) {
      res.writeHead(403).end(JSON.stringify({ error: 'Open Studio from localhost.' }));
      return;
    }
    try {
      if (importing) {
        const chunks = [];
        let length = 0;
        for await (const chunk of req) {
          length += chunk.length;
          if (length > 64 * 1024 ** 2) throw new Error('Upload up to 64 MiB per import.');
          chunks.push(chunk);
        }
        if (audio) {
          const controller = new AbortController();
          res.once('close', () => controller.abort());
          const options = JSON.parse(req.headers['x-audio-settings'] ?? '{}');
          const { source, trials, variants } = await compressAudio(Buffer.concat(chunks), options, controller.signal);
          if (controller.signal.aborted) return;
          // Each binary payload follows the previous one, in the order and lengths in this header.
          res.setHeader('X-Audio-Results', JSON.stringify({
            source, trials, variants: variants.map(({ data, ...metadata }) => metadata),
          }));
          res.setHeader('Content-Type', 'application/octet-stream');
          for (const variant of variants) res.write(variant.data);
          res.end();
          return;
        }
        const form = await new Response(Buffer.concat(chunks), { headers: { 'Content-Type': type } }).formData();
        if (kind === 'model') {
          const path = await uploadModel(form);
          invalidate();
          res.end(JSON.stringify({ path, models: studioRequest({ action: 'list' }).models }));
          return;
        }
        const result = await importTextures(form);
        if (result.group) {
          if (result.added) invalidate();
          result.images = studioRequest({ action: 'list' }).images;
        }
        res.end(JSON.stringify(result));
        return;
      }
      let body = '';
      req.setEncoding('utf8');
      for await (const part of req) {
        body += part;
        if (body.length > 512 * 1024) throw new Error('Settings payload is too large.');
      }
      const request = JSON.parse(body);
      if (request.action === 'bundle') {
        const archive = await packBundle(request.settings, request.name, request.mode);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', archive.byteLength);
        res.end(archive);
        return;
      }
      const result = studioRequest(request);
      if (request.action === 'save') {
        invalidate();
        result.remote = remoteGroups();
      }
      res.end(JSON.stringify(result));
    } catch (error) {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(400).end(JSON.stringify({ error: error.message }));
    }
  };
}
