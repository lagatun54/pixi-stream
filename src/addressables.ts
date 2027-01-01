import { groupFor } from './addressableGroups.ts';

export interface FileInfo {
  path: string;
  url: string;
  bytes: number;
  // Size of the encoded asset file, or the whole atlas for a frame.
  fileBytes?: number;
  resolution?: number;
}
export interface RemoteGroup {
  url: string;
  group: string;
  mode: string;
  fullDecoder: boolean;
  required: boolean;
  paths?: string[];
}

export async function fetchGroup({ url, group, mode, fullDecoder }: RemoteGroup): Promise<FileInfo[]> {
  const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} · ${url}`);
  const catalog = await response.json();
  if (catalog?.version !== 1 || catalog.group !== group || catalog.mode !== mode
    || !Array.isArray(catalog.files) || !catalog.files.length || (catalog.fullDecoder && !fullDecoder)) {
    throw new Error('Incompatible catalog ' + url);
  }

  return validateFiles(catalog.files, mode, url, group);
}

export function validateFiles(files: FileInfo[], mode: string, url: string, group?: string): FileInfo[] {
  // Validate the entire group before registering anything. Objects must be
  // siblings of the catalog, with an optional atlas frame fragment.
  const paths = new Set<string>();
  const formats = mode === 'png-mp3' ? ['png', 'mp3', 'glb'] : ['glb', 'ktx2', 'ktx', 'flac', 'webp', 'png', 'jpg', 'avif'];
  return files.map(({ path, url: key, bytes, fileBytes, resolution }: FileInfo) => {
    const match = typeof key === 'string' && /^[a-f0-9]{32}\.(\w+)(#\d+,[1-9]\d*,[1-9]\d*(?:,\d+)?)?$/.exec(key);
    if (!match || !formats.includes(match[1]) || (match[2] && (mode === 'png-mp3' || !['ktx2', 'png', 'jpg', 'webp', 'avif'].includes(match[1])))
      || typeof path !== 'string' || !path.endsWith('.' + match[1]) || paths.has(path)
      || !Number.isSafeInteger(bytes) || bytes < 0
      || (resolution !== undefined && (!Number.isFinite(resolution) || resolution < 0.1 || resolution > 2))
      || (fileBytes !== undefined && (!Number.isSafeInteger(fileBytes) || fileBytes < 0))) {
      throw new Error('Invalid catalog entry in ' + url);
    }
    const id = path.slice(0, path.lastIndexOf('.'));
    if (match[1] === 'glb' && !path.startsWith('Models/')) throw new Error('Invalid model path');
    if (!id || (group && groupFor(id) !== group)) throw new Error(`Incorrect group ${group} for ${id}`);
    paths.add(path);
    return { path, url: group ? new URL(key, url).href : key, bytes, ...(resolution ? { resolution } : {}), ...(fileBytes !== undefined && { fileBytes }) };
  });
}
