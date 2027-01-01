import { validateFiles } from './addressables.ts';
import { bundleBlockBytes, bundleHeaderBytes, bundleObjectKey, bundleSignature, bundleVersion, maxBundleBytes } from './bundleFormat.ts';
import { decodeLz4Block } from './lz4Block.ts';

async function readPixiObjects(body: Blob, tableOffset: number, expected: Map<string, number>) {
  let decodedSize = tableOffset - bundleHeaderBytes;
  let blockCount = 0;
  for (const size of expected.values()) {
    decodedSize += size;
    blockCount += Math.ceil(size / bundleBlockBytes);
    if (decodedSize > maxBundleBytes) throw new Error('Bundle exceeds 256 MiB');
  }
  let offset = tableOffset + 4 * blockCount;
  if (offset > body.size) throw new Error('Truncated bundle block table');
  const table = new DataView(await body.slice(tableOffset, offset).arrayBuffer());
  const objects = new Map<string, Blob>();
  let index = 0;
  for (const [key, size] of expected) {
    const parts: BlobPart[] = [];
    for (let remaining = size; remaining > 0;) {
      const rawSize = Math.min(remaining, bundleBlockBytes);
      const storedSize = table.getUint32(index, true);
      if (!storedSize || storedSize > rawSize) throw new Error('Invalid bundle block size');
      if (offset + storedSize > body.size) throw new Error('Truncated bundle block');
      const block = body.slice(offset, offset + storedSize);
      parts.push(storedSize === rawSize ? block : decodeLz4Block(new Uint8Array(await block.arrayBuffer()), rawSize));
      offset += storedSize;
      index += 4;
      remaining -= rawSize;
    }
    objects.set(key, new Blob(parts));
  }
  if (offset !== body.size) throw new Error('Unexpected bundle data');
  return objects;
}

export async function readBundleContents(body: Blob, mode: string, fullDecoder: boolean) {
  const header = new Uint8Array(await body.slice(0, bundleHeaderBytes).arrayBuffer());
  if (!bundleSignature.every((byte, index) => byte === header[index])) {
    throw new Error('Unsupported bundle format. Use a .pixibundle file.');
  }
  if (header.length !== bundleHeaderBytes) throw new Error('Truncated bundle header');
  if (header[bundleSignature.length] !== bundleVersion) throw new Error('Unsupported bundle version');
  const manifestSize = new DataView(header.buffer).getUint32(8, true);
  const tableOffset = bundleHeaderBytes + manifestSize;
  if (!manifestSize || tableOffset > body.size) throw new Error('Invalid bundle catalog size');
  const manifest = body.slice(bundleHeaderBytes, tableOffset);
  const catalog = JSON.parse(await manifest.text());
  if (catalog?.version !== 1 || catalog.mode !== mode || typeof catalog.bundle !== 'string' || !catalog.bundle
    || (catalog.fullDecoder && !fullDecoder) || !Array.isArray(catalog.files) || !catalog.files.length) {
    throw new Error('Incompatible bundle. Expected ' + mode);
  }

  const files = validateFiles(catalog.files, mode, 'bundle');
  const expected = new Map<string, number>();
  for (const file of files) {
    const key = bundleObjectKey(file.url);
    const previous = expected.get(key);
    if (file.fileBytes === undefined || (previous !== undefined && previous !== file.fileBytes)) {
      throw new Error('Invalid bundle file size for ' + key);
    }
    expected.set(key, file.fileBytes);
  }
  const objects = await readPixiObjects(body, tableOffset, expected);
  for (const [key, object] of objects) {
    const digest = await crypto.subtle.digest('SHA-256', await object.arrayBuffer());
    const hash = Array.from(new Uint8Array(digest, 0, 16), n => n.toString(16).padStart(2, '0')).join('');
    if (!key.startsWith(hash + '.')) throw new Error('Bundle hash mismatch for ' + key);
  }
  return { name: catalog.bundle as string, files, objects };
}

export type BundleContents = Awaited<ReturnType<typeof readBundleContents>>;
export type BundleWorkerReply = { contents: BundleContents } | { error: string };
