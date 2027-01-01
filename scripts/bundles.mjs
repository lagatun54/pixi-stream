import { parseArgs } from 'node:util';
import { mkdirSync } from 'node:fs';
import { catalogFiles } from './addressables.mjs';
import { loadSettings, validateSettings } from './asset-settings.mjs';
import { prepareAssets, scanAssets } from './game-assets.mjs';
import { encodePixiBundle } from './pixi-bundle.mjs';

export async function packBundle(settings, name, mode = 'ktx2-flac') {
  const options = validateSettings(settings);
  if (!['ktx2-flac', 'png-mp3'].includes(mode)) throw new Error('Unknown build mode.');
  if (typeof name !== 'string' || !Object.hasOwn(options.bundles, name)) {
    throw new Error('Unknown bundle · ' + name);
  }
  const selection = new Set(options.bundles[name]);
  const sources = scanAssets(mode, undefined, options, false, selection).filter(s => !s.detached);
  for (const source of sources) selection.delete(source.original);
  if (selection.size) throw new Error('Unavailable in ' + mode + ' · ' + [...selection].join(', '));

  const { entries, frames, fullDecoder } = prepareAssets(sources, console.warn, options);
  const objects = new Map();
  const files = catalogFiles(entries, frames, (key, data) => objects.set(key, data));
  return encodePixiBundle({ version: 1, bundle: name, mode, fullDecoder, files }, objects);
}

if (import.meta.main) {
  const { positionals, values: { mode } } = parseArgs({
    allowPositionals: true, options: { mode: { type: 'string', default: 'ktx2-flac' } },
  });
  const settings = loadSettings();
  const names = positionals.length ? positionals : Object.keys(settings.bundles);
  if (!names.length) throw new Error('Сначала создайте бандл в Studio');
  for (const name of names) {
    const data = await packBundle(settings, name, mode);
    mkdirSync('.build/bundles/' + mode, { recursive: true });
    const path = `.build/bundles/${mode}/${name}.pixibundle`;
    await Bun.write(path, data);
    console.log(path, data.length, 'байт');
  }
}
