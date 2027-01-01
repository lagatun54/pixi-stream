import type { FileInfo } from './addressables.ts';
import { boundedBlob, bundleObjectKey } from './bundleFormat.ts';
import type { BundleContents, BundleWorkerReply } from './gameBundleReader.ts';

const mime: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif',
  ktx: 'image/ktx', ktx2: 'image/ktx2', glb: 'model/gltf-binary', flac: 'audio/flac', mp3: 'audio/mpeg',
};

function assetId({ path }: Pick<FileInfo, 'path'>) {
  return path.endsWith('.glb') ? path : path.slice(0, path.lastIndexOf('.'));
}

export function withoutOverrides<T extends Pick<FileInfo, 'path'>>(files: T[], overrides: FileInfo[]) {
  const ids = new Set(overrides.map(assetId));
  return files.filter(file => !ids.has(assetId(file)));
}

async function readInWorker(body: Blob, mode: string, fullDecoder: boolean) {
  let worker: Worker;
  try {
    worker = new Worker(new URL('./gameBundle.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return;
  }
  try {
    return await new Promise<BundleContents | undefined>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<BundleWorkerReply>) => {
        if ('error' in data) reject(new Error(data.error));
        else resolve(data.contents);
      };
      // A browser that cannot start the module worker can still open a bundle.
      worker.onerror = event => {
        event.preventDefault();
        resolve(undefined);
      };
      worker.onmessageerror = () => resolve(undefined);
      worker.postMessage({ body, mode, fullDecoder });
    });
  } finally {
    worker.terminate();
  }
}

export async function readBundle(response: Response, mode: string, fullDecoder: boolean) {
  if (!crypto.subtle) throw new Error('Open the game on localhost or HTTPS to verify bundles');
  if (!response.ok || !response.body) throw new Error('Bundle HTTP ' + response.status);
  const body = await boundedBlob(response.body);
  const decoded = typeof window !== 'undefined' && typeof Worker !== 'undefined'
    ? await readInWorker(body, mode, fullDecoder)
    : undefined;
  const { name, files, objects } = decoded
    ?? await (await import('./gameBundleReader.ts')).readBundleContents(body, mode, fullDecoder);

  // A fragment preserves the original extension for Pixi and the audio loader.
  // The browser ignores it when fetching the underlying blob.
  const urls = new Map<string, string>();
  const dispose = () => urls.forEach(url => URL.revokeObjectURL(url));
  try {
    for (const file of files) {
      const key = bundleObjectKey(file.url);
      if (!urls.has(key)) {
        const blob = objects.get(key)!;
        urls.set(key, URL.createObjectURL(blob.slice(0, blob.size, mime[key.split('.')[1]])));
      }
      file.url = urls.get(key) + '#' + file.url;
    }
    return { name, files, size: body.size, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
