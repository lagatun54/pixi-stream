import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { groups } from '../src/addressableGroups.ts';
import { selectGroups } from './game-assets.mjs';

export function addressablesSettings(remoteGroups, url) {
  if (!Array.isArray(remoteGroups)) throw new Error('Choose which groups to host remotely.');
  if (!remoteGroups.length) return { url: '', remoteGroups: [] };
  const selected = selectGroups(remoteGroups);
  if (typeof url !== 'string' || !url.trim()) throw new Error('Remote groups require a catalog base URL.');
  const base = URL.parse(url.trim());
  if (!base || !/^https?:\/\//i.test(url.trim()) || base.username || base.password
    || /[?#]/.test(base.href)) {
    throw new Error('Use an HTTP(S) URL without credentials, a query, or a fragment.');
  }
  return {
    url: base.href.replace(/\/+$/, ''),
    remoteGroups: Object.keys(groups).filter(group => selected.has(group)),
  };
}

export function loadAddressablesSettings(path, env) {
  const { VITE_ADDRESSABLES_URL: url, VITE_ADDRESSABLES_GROUPS: list } = env;
  if (url !== undefined || list !== undefined) {
    const selection = list?.trim() ? list.split(',').map(name => name.trim()) : url?.trim() ? Object.keys(groups) : [];
    return { ...addressablesSettings(selection, url), fromEnvironment: true };
  }
  const text = readFileSyncIfPresent(path);
  const saved = text === undefined ? { remoteGroups: [] } : JSON.parse(text);
  return { ...addressablesSettings(saved.remoteGroups, saved.url), fromEnvironment: false };
}

function readFileSyncIfPresent(path) {
  try { return readFileSync(path, 'utf8'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export function saveAddressablesSettings(path, settings) {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(settings, null, 2) + '\n', { flag: 'wx' });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}
