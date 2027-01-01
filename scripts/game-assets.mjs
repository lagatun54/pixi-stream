import { createHash } from 'node:crypto';
import { importedDefaults } from '../studio/atlas-defaults.js';
import { loadSettings } from './asset-settings.mjs';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { groupFor, groups } from '../src/addressableGroups.ts';
import { readUastc } from '../src/uastc.ts';
import { packTextures, packRaster, resizeSources } from './atlases.mjs';
import { compressModel } from './models.mjs';
import { gameAudio, isAudio } from './audio.mjs';
import { encodeKtx2 } from './textures.mjs';

export function selectGroups(names) {
  if (!names.length) throw new Error('Specify one or more groups: ' + Object.keys(groups).join(', '));
  for (const name of names) {
    if (!/^[a-zA-Z0-9_-]+$/.test(name) || !Object.hasOwn(groups, name)) {
      throw new Error('Unknown group: ' + name);
    }
  }
  return new Set(names);
}

// Discover the required parsers without transcoding assets hosted elsewhere.
export function scanAssets(mode, watch = () => {}, settings = loadSettings(), includeRemoved = false, selection) {
  const paths = readdirSync('assets', { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => relative('assets', join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort();
  const names = new Set(paths.map(path => path.toLowerCase()));
  const priority = path => /\.wave?$/i.test(path) ? 2 : /\.(flac|aiff?|aifc)$/i.test(path) ? 1 : 0;
  const sources = new Map();
  const imported = new Map();
  for (const path of paths) {
    if (selection && !selection.has(join('assets', path))) continue;
    const ext = extname(path).toLowerCase();
    const audio = isAudio(path);
    if (ext === '.glb' && path.startsWith('Models/')) {
      const original = join('assets', path);
      watch(original);
      const name = path.slice(0, -ext.length) + ext;
      if (sources.has(name)) throw new Error('Duplicate address: ' + name);
      sources.set(name, { original, name, format: ext, group: groupFor(name) });
      continue;
    }
    if (!audio && !['.png', '.ktx', '.ktx2'].includes(ext)) continue;
    const original = join('assets', path);
    watch(original);
    const id = path.slice(0, -ext.length);
    const group = groupFor(id);
    const atlas = !audio && /^Atlases\/[^/]+\//.test(id) ? id.split('/').slice(0, 2).join('/') : group;
    const detached = !includeRemoved && ext === '.png' && Boolean(
      settings.removedAtlases?.includes(atlas) || settings.atlases[atlas]?.removed?.includes(original));
    // Keep built-in game addresses available as separate files.
    if (detached && atlas !== group) continue;
    let format = ext, raster = false;
    if (audio) format = mode === 'png-mp3' ? '.mp3' : '.flac';
    else if (mode === 'ktx2-flac' && ext === '.png') {
      if (names.has(id.toLowerCase() + '.ktx2')) continue;
      const options = settings.atlases[atlas] ?? (atlas !== group ? importedDefaults : undefined);
      format = '.' + (options?.format ?? 'ktx2');
      // Edge replication needs the source pixels before block compression.
      raster = atlas !== group || format !== '.ktx2' || Boolean(options?.enabled && (options.border || options.extrude));
    } else if (mode === 'png-mp3' && ext !== '.png') continue;
    const name = id + format;
    if (atlas !== group && ext === '.png') {
      // Prefer the original address over a numbered copy such as hero-2.png.
      const key = atlas + '/' + createHash('sha256').update(readFileSync(original)).digest('hex');
      if (!imported.has(key)) imported.set(key, []);
      imported.get(key).push(name);
    }
    const previous = sources.get(name);
    if (previous) {
      if (!audio) throw new Error('Duplicate address: ' + name);
      if (priority(original) <= priority(previous.original)) continue;
    }
    sources.set(name, { original, name, format, audio, encode: ext !== format, group, atlas, raster, detached });
  }
  for (const names of imported.values()) {
    if (names.length < 2) continue;
    const [main, ...copies] = names.sort((a, b) => a.length - b.length);
    for (const name of copies) sources.get(name).alias = main;
  }
  return [...sources.values()];
}

export function prepareAssets(sources, warn = console.warn, settings = loadSettings()) {
  // Imported atlases pack independently but retain their Addressables delivery group.
  const aliases = sources.filter(s => s.alias);
  sources = sources.filter(s => !s.alias);
  const delivery = new Map();
  const atlases = { ...settings.atlases };
  sources = sources.map(source => {
    if (!source.atlas || source.atlas === source.group) return source;
    delivery.set(source.atlas, source.group);
    atlases[source.atlas] ??= importedDefaults;
    return { ...source, group: source.atlas };
  });
  settings = { ...settings, atlases };
  sources = resizeSources(sources, settings);
  const { entries, frames } = packRaster(sources.filter(s => s.raster), settings);
  const generated = new Map();
  let fullDecoder = false;
  for (const { original, input = original, name, format, audio, encode, group, raster, detached } of sources) {
    if (raster) continue;
    if (format === '.glb') {
      const file = compressModel(original, settings.models?.[name]);
      entries.push({ name, file, bytes: 0, group });
      continue;
    }
    const file = audio ? gameAudio(original, format.slice(1), settings.sounds[original]) : encode ? encodeKtx2(input) : original;
    let bytes = 0;
    if (format === '.png') {
      const png = readFileSync(file);
      bytes = png.readUInt32BE(16) * png.readUInt32BE(20) * 4;
    } else if (format === '.ktx2') {
      const data = readFileSync(file);
      try {
        readUastc(data);
        if (encode && !detached) {
          if (!generated.has(group)) generated.set(group, []);
          generated.get(group).push({ name, data, original });
        }
      } catch (error) {
        if (!fullDecoder) warn(`Including full libktx for ${file} (${error})`);
        fullDecoder = true;
      }
      bytes = data.readUInt32LE(20) * data.readUInt32LE(24) * 4;
    } else if (format === '.ktx') bytes = readFileSync(file).length;
    entries.push({ name, file, bytes, group });
  }

  if (!fullDecoder) {
    // Always pack separately, even when building multiple groups together.
    for (const [group, files] of generated) {
      const options = settings.atlases[group];
      if (options?.enabled === false) continue;
      const excluded = new Set(options?.excluded);
      const selected = files.filter(({ original }) => !excluded.has(original));
      for (const [name, frame] of packTextures(selected, [groups[group]], options?.size, options?.padding)) frames.set(name, frame);
    }
  }
  const resolutions = new Map(sources.filter(s => s.input).map(s => [s.name, settings.atlases[s.group].scale / 100]));
  for (const entry of entries) if (resolutions.has(entry.name)) entry.resolution = resolutions.get(entry.name);
  for (const entry of entries) entry.group = delivery.get(entry.group) ?? entry.group;
  if (aliases.length) {
    const byName = new Map(entries.map(entry => [entry.name, entry]));
    for (const { name, alias } of aliases) {
      const entry = byName.get(alias);
      if (!entry) throw new Error('Missing source frame for ' + alias);
      entries.push({ ...entry, name });
      if (frames.has(alias)) frames.set(name, frames.get(alias));
    }
  }
  return { entries, frames, fullDecoder };
}
