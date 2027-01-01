import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { modelPreset } from '../studio/model-defaults.js';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { extname, join, posix } from 'node:path';

export function readGlb(data) {
  const invalid = () => { throw new Error('Invalid GLB 2.0 structure.'); };
  if (data.length < 28 || data.toString('ascii', 0, 4) !== 'glTF' || data.readUInt32LE(4) !== 2
    || data.readUInt32LE(8) !== data.length || data.readUInt32LE(16) !== 0x4e4f534a) invalid();
  const end = 20 + data.readUInt32LE(12);
  if (end % 4 || end + 8 > data.length || data.readUInt32LE(end + 4) !== 0x004e4942
    || data.readUInt32LE(end) !== data.length - end - 8 || data.length % 4) invalid();
  const json = JSON.parse(data.subarray(20, end));
  const bin = data.subarray(end + 8);
  if (json.asset?.version !== '2.0' || !json.meshes?.length || !json.scenes?.length
    || !json.buffers?.length || !(json.buffers[0].byteLength <= bin.length)) invalid();
  return { json, bin };
}

export function textureBytes(data) {
  return modelStats(data).images;
}

export function modelStats(data) {
  const { json } = readGlb(data);
  let triangles = 0;
  for (const mesh of json.meshes) {
    for (const primitive of mesh.primitives) {
      const mode = primitive.mode ?? 4;
      if (mode < 4 || mode > 6) continue;
      const count = json.accessors[primitive.indices ?? primitive.attributes.POSITION].count;
      triangles += mode === 4 ? Math.floor(count / 3) : Math.max(0, count - 2);
    }
  }
  const views = new Set();
  let total = 0;
  for (const { bufferView, uri } of json.images ?? []) {
    if (bufferView !== undefined) views.add(bufferView);
    else if (uri?.startsWith('data:')) total += Buffer.byteLength(uri.slice(uri.indexOf(',') + 1), 'base64');
  }
  for (const index of views) total += json.bufferViews[index].byteLength;
  return { triangles, images: total, meshopt: !!json.extensionsUsed?.includes('EXT_meshopt_compression') };
}

export function importModel(name, data, dir = 'assets/Models') {
  if (!/^[\p{L}\p{N}_][\p{L}\p{N} _.-]{0,100}\.glb$/u.test(name)) throw new Error('Check the model filename.');
  const { json } = readGlb(data);
  if ([...json.buffers, ...(json.images ?? [])].some(item => item.uri !== undefined && !item.uri.startsWith('data:'))) {
    throw new Error('Embed all external files in the GLB.');
  }
  for (const folder of dir === 'assets/Models' ? ['assets', dir] : [dir]) {
    const stat = lstatSync(folder, { throwIfNoEntry: false });
    if (!stat) mkdirSync(folder);
    else if (!stat.isDirectory()) throw new Error('Expected a regular directory at ' + folder);
  }
  try {
    writeFileSync(join(dir, name), data, { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('A model with that name already exists. Rename the file.');
    throw error;
  }
}

// Assimp reads only the supplied in-memory files. Copy before freeing WASM objects.
async function assimp(name, input, files) {
  const { default: init } = await import('assimpjs');
  const api = await init();
  const list = new api.FileList();
  let result;
  try {
    list.AddFile(name, input);
    for (const [path, data] of files) list.AddFile(path, data);
    result = api.ConvertFileList(list, 'glb2');
    if (!result.IsSuccess() || !result.FileCount()) throw new Error('Could not convert ' + name);
    return Buffer.from(result.GetFile(0).GetContent());
  } finally {
    result?.delete();
    list.delete();
  }
}

export async function convertModel(name, input, files) {
  const ext = extname(name).toLowerCase();
  if (ext === '.glb') return input;
  if (!['.obj', '.fbx', '.gltf'].includes(ext)) throw new Error('Choose a GLB, glTF, OBJ, or FBX file.');
  const { json, bin } = ext === '.gltf' ? { json: JSON.parse(input) } : readGlb(await assimp(name, input, files));
  const parts = [];
  let length = 0;
  function append(data) {
    if (length + data.length > 128 * 1024 ** 2) throw new Error('Model data is too large.');
    const offset = length;
    const padding = Buffer.alloc((4 - data.length % 4) % 4);
    parts.push(data, padding);
    length += data.length + padding.length;
    return offset;
  }
  function resolve(uri) {
    if (/^data:.*?;base64,/.test(uri)) return Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64');
    const key = posix.normalize(decodeURIComponent(uri).replaceAll('\\', '/'));
    const data = files.get(key) ?? files.get(posix.basename(key));
    if (!data) throw new Error('Include the file ' + uri);
    return data;
  }
  const offsets = json.buffers.map(({ uri, byteLength }, i) => {
    const data = uri ? resolve(uri) : i === 0 && bin;
    if (!data || data.length < byteLength) throw new Error('Incomplete model buffer.');
    return append(data);
  });
  for (const view of json.bufferViews ?? []) {
    for (const range of [view, view.extensions?.EXT_meshopt_compression, view.extensions?.KHR_meshopt_compression]) {
      if (!range) continue;
      if (offsets[range.buffer] === undefined) throw new Error('Missing model buffer.');
      range.byteOffset = offsets[range.buffer] + (range.byteOffset ?? 0);
      range.buffer = 0;
    }
  }
  for (const image of json.images ?? []) {
    if (!image.uri) continue;
    const data = resolve(image.uri);
    const types = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif' };
    image.mimeType ??= /^data:([^;]+)/.exec(image.uri)?.[1] ?? types[extname(image.uri).toLowerCase()];
    if (!image.mimeType) throw new Error('Unknown texture format for ' + image.uri);
    image.bufferView = json.bufferViews.push({ buffer: 0, byteOffset: append(data), byteLength: data.length }) - 1;
    delete image.uri;
  }
  json.buffers = [{ byteLength: length }];
  return writeGlb(json, parts, length);
}

export function writeGlb(json, parts, length) {
  const payload = Buffer.from(JSON.stringify(json));
  const padded = Buffer.alloc(Math.ceil(payload.length / 4) * 4, 32);
  payload.copy(padded);
  const header = Buffer.alloc(20);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + padded.length + length, 8);
  header.writeUInt32LE(padded.length, 12);
  header.write('JSON', 16);
  const chunk = Buffer.alloc(8);
  chunk.writeUInt32LE(length);
  chunk.write('BIN', 4);
  return Buffer.concat([header, padded, chunk, ...parts]);
}

export async function uploadModel(form) {
  const files = new Map();
  const paths = form.getAll('paths');
  for (const [index, file] of form.getAll('files').entries()) {
    const path = String(paths[index] ?? file.name).normalize('NFC');
    if (files.has(path) || path.split('/').some(part => !part || part === '..' || part === '.' || /[\\:\0]/.test(part))) {
      throw new Error('Check the file paths.');
    }
    files.set(path, Buffer.from(await file.arrayBuffer()));
  }
  const models = [...files.keys()].filter(path => /\.(glb|gltf|obj|fbx)$/i.test(path));
  if (models.length !== 1) throw new Error('Select one model with its accompanying files.');
  const [path] = models;
  const input = files.get(path);
  files.delete(path);
  const name = posix.basename(path);
  const related = new Map([...files].map(([key, data]) => [posix.relative(posix.dirname(path), key), data]));
  const output = name.replace(/\.[^.]+$/, '.glb');
  importModel(output, await convertModel(name, input, related));
  return 'Models/' + output;
}

const encoder = fileURLToPath(new URL('./pack-model.mjs', import.meta.url));

export function compressModel(original, options) {
  const { compression, precision, triangles, quality, error } = modelPreset(options?.level ?? 0);
  if (compression === 'none') return original;
  const input = readFileSync(original);
  const { json } = readGlb(input);
  if (json.extensionsUsed?.some(ext => /meshopt_compression|draco_mesh_compression/.test(ext))) {
    throw new Error('This model is already compressed. Set the compression level to 0 or import an uncompressed file.');
  }
  const args = [compression, String(precision), String(triangles), String(quality), String(error)];
  const hash = createHash('sha256').update('gltfpack-1.3.0').update(readFileSync(encoder))
    .update(JSON.stringify(args)).update(input).digest('hex');
  const file = join('generated-models', hash + '.glb');
  if (existsSync(file)) return file;
  let output;
  try {
    output = execFileSync(process.execPath, [encoder, ...args], { input, maxBuffer: 128 * 1024 ** 2, timeout: 120000 });
    readGlb(output);
  } catch (error) {
    throw new Error('Could not compress ' + original + '. Check the geometry or use the original GLB.', { cause: error });
  }
  if (output.length >= input.length) return original;
  mkdirSync('generated-models', { recursive: true });
  const temp = file + '.' + process.pid + '.tmp';
  writeFileSync(temp, output);
  renameSync(temp, file);
  return file;
}
