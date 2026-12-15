import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { groupFor, groups } from '../src/addressableGroups.ts';
import { readUastc } from '../src/uastc.ts';
import { packTextures } from './atlases.mjs';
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
export function scanAssets(mode, watch = () => {}) {
  const paths = readdirSync('assets', { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => relative('assets', join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort();
  const names = new Set(paths.map(path => path.toLowerCase()));
  const priority = path => /\.wave?$/i.test(path) ? 2 : /\.(flac|aiff?|aifc)$/i.test(path) ? 1 : 0;
  const sources = new Map();
  for (const path of paths) {
    const ext = extname(path).toLowerCase();
    const audio = isAudio(path);
    if (!audio && !['.png', '.ktx', '.ktx2'].includes(ext)) continue;
    const original = join('assets', path);
    watch(original);
    const id = path.slice(0, -ext.length);
    let format = ext;
    if (audio) format = mode === 'png-mp3' ? '.mp3' : '.flac';
    else if (mode === 'ktx2-flac' && ext === '.png') {
      if (names.has(id.toLowerCase() + '.ktx2')) continue;
      format = '.ktx2';
    } else if (mode === 'png-mp3' && ext !== '.png') continue;
    const name = id + format;
    const previous = sources.get(name);
    if (previous) {
      if (!audio) throw new Error('Duplicate address: ' + name);
      if (priority(original) <= priority(previous.original)) continue;
    }
    sources.set(name, { original, name, format, audio, encode: ext !== format, group: groupFor(id) });
  }
  return [...sources.values()];
}

export function prepareAssets(sources, warn = console.warn) {
  const entries = [];
  const generated = new Map();
  let fullDecoder = false;
  for (const { original, name, format, audio, encode, group } of sources) {
    const file = audio ? gameAudio(original, format.slice(1)) : encode ? encodeKtx2(original) : original;
    let bytes = 0;
    if (format === '.png') {
      const png = readFileSync(file);
      bytes = png.readUInt32BE(16) * png.readUInt32BE(20) * 4;
    } else if (format === '.ktx2') {
      const data = readFileSync(file);
      try {
        readUastc(data);
        if (encode) {
          if (!generated.has(group)) generated.set(group, []);
          generated.get(group).push({ name, data });
        }
      } catch (error) {
        if (!fullDecoder) warn(`Including full libktx for ${file} (${error})`);
        fullDecoder = true;
      }
      bytes = data.readUInt32LE(20) * data.readUInt32LE(24) * 4;
    } else if (format === '.ktx') bytes = readFileSync(file).length;
    entries.push({ name, file, bytes, group });
  }

  const frames = new Map();
  if (!fullDecoder) {
    // Always pack separately, even when building multiple groups together.
    for (const [group, files] of generated) {
      for (const [name, frame] of packTextures(files, [groups[group]])) frames.set(name, frame);
    }
  }
  return { entries, frames, fullDecoder };
}
