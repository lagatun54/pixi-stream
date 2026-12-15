import { groupFor } from './addressableGroups.ts';

export interface FileInfo {
  path: string;
  url: string;
  bytes: number;
  // Size of the encoded asset file, or the whole atlas for a frame.
  fileBytes?: number;
}
export interface RemoteGroup {
  url: string;
  group: string;
  mode: string;
  fullDecoder: boolean;
  required: boolean;
}

export async function fetchGroup({ url, group, mode, fullDecoder }: RemoteGroup): Promise<FileInfo[]> {
  const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} · ${url}`);
  const catalog = await response.json();
  if (catalog?.version !== 1 || catalog.group !== group || catalog.mode !== mode
    || !Array.isArray(catalog.files) || !catalog.files.length || (catalog.fullDecoder && !fullDecoder)) {
    throw new Error('Incompatible catalog ' + url);
  }

  // Validate the entire group before registering anything. Objects must be
  // siblings of the catalog, with an optional KTX2 atlas frame fragment.
  const paths = new Set<string>();
  const formats = mode === 'png-mp3' ? ['png', 'mp3'] : ['ktx2', 'ktx', 'flac'];
  return catalog.files.map(({ path, url: key, bytes, fileBytes }: FileInfo) => {
    const match = typeof key === 'string' && /^[a-f0-9]{32}\.(\w+)(#\d+,[1-9]\d*,[1-9]\d*)?$/.exec(key);
    if (!match || !formats.includes(match[1]) || (match[2] && match[1] !== 'ktx2')
      || typeof path !== 'string' || !path.endsWith('.' + match[1]) || paths.has(path)
      || !Number.isSafeInteger(bytes) || bytes < 0
      || (fileBytes !== undefined && (!Number.isSafeInteger(fileBytes) || fileBytes < 0))) {
      throw new Error('Invalid catalog entry in ' + url);
    }
    const id = path.slice(0, path.lastIndexOf('.'));
    if (!id || groupFor(id) !== group) throw new Error(`Incorrect group ${group} for ${id}`);
    paths.add(path);
    return { path, url: new URL(key, url).href, bytes, ...(fileBytes !== undefined && { fileBytes }) };
  });
}
