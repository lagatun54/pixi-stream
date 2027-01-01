import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

const path = 'asset-settings.json';

export function validateSettings(value) {
  function check(condition) {
    if (!condition) throw new Error('Check the settings in asset-settings.json.');
  }
  function record(data) {
    check(data && typeof data === 'object' && !Array.isArray(data));
    return Object.entries(data);
  }
  const atlases = Object.create(null), sounds = Object.create(null);
  for (const [group, { enabled, removed = [], size = 0, padding = 0, border = 0, extrude = 0, scale = 100, background = '#ffffff', excluded, format, quality }] of record(value.atlases)) {
    check(Number.isInteger(padding) && padding >= 0 && padding <= 32);
    check(Number.isInteger(border) && border >= 0 && border <= 32);
    check(Number.isInteger(extrude) && extrude >= 0 && extrude <= 8);
    check(Number.isInteger(scale) && scale >= 10 && scale <= 200);
    check(typeof background === 'string' && /^#[0-9a-f]{6}$/i.test(background));
    check(['jpg', 'png', 'webp', 'avif', 'ktx2'].includes(format));
    check(Number.isInteger(quality) && quality >= 1 && quality <= 100);
    check(typeof enabled === 'boolean' && [0, 128, 256, 512, 1024, 2048, 4096].includes(size));
    check(Array.isArray(removed) && removed.every(name => typeof name === 'string'));
    check(Array.isArray(excluded) && excluded.every(name => typeof name === 'string'));
    atlases[group] = { enabled, removed, size, padding, border, extrude, scale, background, excluded, format, quality };
  }
  for (const [file, { volume, rate, level, quality }] of record(value.sounds)) {
    check(Number.isInteger(volume) && volume >= 0 && volume <= 150);
    check(['auto', 'source', '16000'].includes(rate));
    check(Number.isInteger(level) && level >= 0 && level <= 12);
    check(Number.isInteger(quality) && quality >= 0 && quality <= 9);
    sounds[file] = { volume, rate, level, quality };
  }
  const models = Object.create(null);
  for (const [file, config] of record(value.models === undefined ? {} : value.models)) {
    check(file.startsWith('Models/') && file.endsWith('.glb'));
    record(config);
    const { level } = config;
    check(Number.isInteger(level) && level >= 0 && level <= 100);
    models[file] = { level };
  }
  const removedAtlases = value.removedAtlases ?? [];
  check(Array.isArray(removedAtlases) && removedAtlases.every(name => typeof name === 'string'));
  const bundles = Object.create(null);
  for (const [name, paths] of record(value.bundles === undefined ? {} : value.bundles)) {
    check(/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,47}$/u.test(name) && name === name.trim());
    check(Array.isArray(paths) && paths.length && new Set(paths).size === paths.length);
    check(paths.every(path => typeof path === 'string' && path.startsWith('assets/')
      && !path.includes('\\') && path.split('/').every(part => part && part !== '.' && part !== '..')));
    bundles[name] = paths;
  }
  return { atlases, sounds, models, removedAtlases, bundles };
}

export function loadSettings() {
  return existsSync(path) ? validateSettings(JSON.parse(readFileSync(path, 'utf8'))) : validateSettings({ atlases: {}, sounds: {} });
}

export function saveSettings(value) {
  const temp = path + '.' + process.pid + '.tmp';
  writeFileSync(temp, JSON.stringify(validateSettings(value), null, 2) + '\n');
  renameSync(temp, path);
}
