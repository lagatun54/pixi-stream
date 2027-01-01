import { assetLabel, remote, settingsEditor, soundIds } from 'virtual:game-assets';
import { groupFor, groups } from './addressableGroups';
import type { FileInfo } from './addressables';
import { requiredStartupAssets } from './assetLoadPlan';

interface GroupRow {
  origin: HTMLElement;
  progress: HTMLProgressElement;
  status: HTMLElement;
  phase: HTMLElement;
  files: Map<string, number | undefined>;
  loaded: Set<string>;
  pending: Map<string, number>;
  failed: Set<string>;
  loadedBytes: number;
  unknownSizes: number;
  lastLoaded?: number;
}

const panel = document.querySelector<HTMLDetailsElement>('#addressables')!;
const form = panel.querySelector<HTMLFormElement>('#addressables-form')!;
const list = panel.querySelector('#addressable-groups')!;
const catalogs = new Map((remote ?? []).map(catalog => [catalog.group, catalog]));
const groupNames = Object.keys(groups);
const startupGroups = new Set(requiredStartupAssets(soundIds).map(groupFor));
const editor = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) ? settingsEditor : undefined;
const choices: HTMLInputElement[] = [];
panel.querySelector('#addressables-mode')!.textContent =
  assetLabel;

const rows = new Map<string, GroupRow>(groupNames.map(group => {
  const catalog = catalogs.get(group);
  const row = document.createElement('li');
  const name = document.createElement('strong');
  name.textContent = group;

  const origin = document.createElement(catalog ? 'a' : 'span');
  origin.textContent = catalog ? 'Remote' : 'Bundled';
  if (origin instanceof HTMLAnchorElement && catalog) {
    origin.href = catalog.url;
    origin.target = '_blank';
    origin.rel = 'noopener noreferrer';
    origin.setAttribute('aria-label', `Remote catalog for ${group} (opens in a new tab)`);
  }
  const progress = document.createElement('progress');
  progress.value = 0;
  progress.hidden = true;
  progress.setAttribute('aria-label', `Files loaded for ${group}`);
  const status = document.createElement('small');
  status.textContent = '0 files · 0.00 KiB';
  const phase = document.createElement('small');
  phase.className = 'addressable-phase';
  phase.textContent = catalog ? 'Loading catalog…' : 'Not loaded';
  phase.classList.toggle('is-loading', Boolean(catalog));
  const load = document.createElement('div');
  load.className = 'addressable-load';
  load.append(status, progress, phase);
  row.append(name, origin, load);
  if (editor && !editor.fromEnvironment) {
    const choice = document.createElement('input');
    choice.type = 'checkbox';
    choice.value = group;
    choice.checked = Boolean(catalog);
    const required = startupGroups.has(group) ? ' (required at startup)' : '';
    choice.setAttribute('aria-label', `Use a remote catalog for ${group}${required}`);
    row.append(choice);
    choices.push(choice);
  }
  list.append(row);
  return [group, {
    origin, progress, status, phase, files: new Map(), loaded: new Set(), pending: new Map(),
    failed: new Set(), loadedBytes: 0, unknownSizes: 0,
  }];
}));

// Several sprites can share a single atlas URL. Count that file once per group.
function fileKey(url: string) { return url.split('#', 1)[0]; }

function renderRow(row: GroupRow) {
  row.progress.hidden = !row.files.size;
  if (row.files.size) {
    row.progress.max = row.files.size;
    row.progress.value = row.loaded.size;
  }
  const kib = (row.loadedBytes / 1024).toFixed(2);
  const size = row.unknownSizes ? (row.loadedBytes ? `≥ ${kib}` : '—') : kib;
  row.status.textContent = `${row.loaded.size} / ${row.files.size} files · ${size} KiB`;

  const loading = [...row.pending.keys()].some(key => !row.loaded.has(key));
  row.phase.classList.toggle('is-loading', loading);
  let phase = 'Not loaded';
  if (loading) phase = 'Loading files…';
  else if (row.failed.size) phase = 'Load failed';
  else if (row.lastLoaded !== undefined) phase = row.loaded.size === row.files.size ? 'Loaded' : 'Last loaded';
  const time = loading || row.lastLoaded === undefined ? '' : ` · +${(row.lastLoaded / 1000).toFixed(2)} s`;
  row.phase.textContent = phase + time;
  row.phase.title = time ? 'Last file completed, measured from page navigation' : '';
}

export function trackAddressableFiles(files: FileInfo[]) {
  const updated = new Set<string>();
  for (const { path, url, fileBytes } of files) {
    const group = groupFor(path.slice(0, path.lastIndexOf('.')));
    const { files: groupFiles } = rows.get(group)!;
    const key = fileKey(url);
    groupFiles.set(key, fileBytes ?? groupFiles.get(key));
    updated.add(group);
  }
  for (const group of updated) {
    const row = rows.get(group)!;
    const count = [...row.files.keys()].filter(key => key.startsWith('blob:')).length;
    if (count) {
      row.origin.textContent = count === row.files.size ? 'Archive' : 'Mixed';
      row.origin.title = count + ' files from Studio bundle';
      if (row.origin instanceof HTMLAnchorElement) {
        row.origin.removeAttribute('aria-label');
        if (count === row.files.size) row.origin.removeAttribute('href');
        else row.origin.href = catalogs.get(group)!.url;
      }
    }
    renderRow(row);
  }
}

export async function trackAddressableLoad<T>(url: string, load: () => Promise<T>, size?: (asset: T) => number): Promise<T> {
  const key = fileKey(url);
  const groupRows = [...rows.values()].filter(row => row.files.has(key) && !row.loaded.has(key));
  for (const row of groupRows) {
    row.pending.set(key, (row.pending.get(key) ?? 0) + 1);
    row.failed.delete(key);
    renderRow(row);
  }

  try {
    const asset = await load();
    for (const row of groupRows) {
      if (row.loaded.has(key)) continue;
      row.loaded.add(key);
      row.failed.delete(key);
      row.lastLoaded = performance.now();
      const bytes = size?.(asset) ?? row.files.get(key) ?? getResourceSize(key);
      if (bytes === undefined) row.unknownSizes++;
      else row.loadedBytes += bytes;
    }
    return asset;
  } catch (error) {
    for (const row of groupRows) {
      if (!row.loaded.has(key)) row.failed.add(key);
    }
    throw error;
  } finally {
    for (const row of groupRows) {
      const count = row.pending.get(key)!;
      if (count === 1) row.pending.delete(key);
      else row.pending.set(key, count - 1);
      renderRow(row);
    }
  }
}

// Older catalogs omit file sizes. The browser may still expose them for same-origin assets.
function getResourceSize(url: string): number | undefined {
  const entries = performance.getEntriesByName(new URL(url, document.baseURI).href, 'resource') as PerformanceResourceTiming[];
  return entries.find(entry => entry.decodedBodySize > 0)?.decodedBodySize;
}

export function showCatalogUnavailable(group: string) {
  const { phase } = rows.get(group)!;
  phase.classList.remove('is-loading');
  phase.textContent = 'Catalog unavailable';
}

const message = form.querySelector('#addressables-settings-message')!;
if (editor?.fromEnvironment) message.textContent = 'Configured through Vite environment variables.';

if (editor && !editor.fromEnvironment) {
  const { endpoint, url } = editor;
  const urlInput = form.querySelector<HTMLInputElement>('#addressables-url')!;
  const save = form.querySelector<HTMLButtonElement>('#addressables-save')!;
  form.classList.add('is-editable');
  form.querySelector<HTMLElement>('#addressables-remote-heading')!.hidden = false;
  form.querySelector<HTMLElement>('#addressables-settings')!.hidden = false;
  urlInput.value = url;

  if (sessionStorage.getItem('addressables-saved')) {
    sessionStorage.removeItem('addressables-saved');
    panel.open = true;
  }

  function updateUrlField() {
    urlInput.required = choices.some(choice => choice.checked);
    urlInput.disabled = !urlInput.required;
  }

  updateUrlField();
  list.addEventListener('change', updateUrlField);
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    message.textContent = 'Saving…';
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          remoteGroups: choices.filter(choice => choice.checked).map(choice => choice.value),
          url: urlInput.value,
        }),
      });
      if (!response.ok) throw new Error((await response.json()).error ?? 'Could not save Addressables settings.');
      sessionStorage.setItem('addressables-saved', '1');
      location.reload();
    } catch (error) {
      message.textContent = error instanceof Error ? error.message : 'Could not save Addressables settings.';
      save.disabled = false;
    }
  };
}

const bundleInput = panel.querySelector<HTMLInputElement>('#bundle-input')!;
const bundleStatus = panel.querySelector('#bundle-status')!;
const bundleUrl = new URL(location.href);
const localFile = history.state?.studioBundle;
export const bundleSource: File | string | null = bundleUrl.searchParams.get('bundle')
  ?? (localFile instanceof File ? localFile : null);

function restart(file?: File) {
  bundleUrl.searchParams.delete('bundle');
  history.replaceState({ ...history.state, studioBundle: file }, '', bundleUrl);
  location.reload();
}

panel.querySelector<HTMLButtonElement>('#open-bundle')!.onclick = () => bundleInput.click();
bundleInput.onchange = () => {
  const file = bundleInput.files?.[0];
  if (!file) return;
  try { restart(file); }
  catch (error) { bundleStatus.textContent = String(error); }
};
if (bundleSource !== null) {
  for (const id of ['clear-bundle', 'reset-bundle']) {
    const button = document.getElementById(id) as HTMLButtonElement;
    button.hidden = false;
    button.onclick = () => restart();
  }
  bundleStatus.textContent = 'Opening bundle…';
}

export function showBundle(name: string, count: number, size: number) {
  bundleStatus.textContent = name + ' · ' + count + ' assets · ' + size.toLocaleString('en') + ' bytes';
  panel.querySelector('#addressables-mode')!.textContent = 'Archive · ' + name;
}
