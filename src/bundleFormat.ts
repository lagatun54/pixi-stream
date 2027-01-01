export const bundleSignature = new TextEncoder().encode('PIXIBND');
export const bundleVersion = 1;
export const bundleHeaderBytes = 12;
export const bundleBlockBytes = 1024 * 1024;
export const maxBundleBytes = 256 * 1024 * 1024;

export function bundleObjectKey(url: string) {
  return url.split('#', 1)[0];
}

export async function boundedBlob(stream: ReadableStream<Uint8Array<ArrayBuffer>>) {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const reader = stream.getReader();
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return new Blob(chunks);
      total += value.byteLength;
      if (total > maxBundleBytes) {
        await reader.cancel();
        throw new Error('Bundle exceeds 256 MiB');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}
