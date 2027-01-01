import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, parse } from 'node:path';
import sharp from 'sharp';

const digest = data => createHash('sha256').update(data).digest('hex');
const root = join('assets', 'Atlases');
const fold = name => name.normalize('NFC').toLowerCase();

function ensureFolder(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) mkdirSync(path);
  else if (!stat.isDirectory()) throw new Error('Import requires a regular directory at ' + path);
}

export async function importTextures(form) {
  const checking = form.get('check') === '1';
  const name = String(form.get('name') ?? '').trim().normalize('NFC');
  const append = form.get('mode') === 'append';
  if ((!checking || append) && !/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,47}$/u.test(name)) {
    throw new Error('Use up to 48 characters. Start with a letter or number. Spaces, hyphens, and underscores are allowed.');
  }
  const files = form.getAll('textures');
  if (!files.length || files.length > 256) throw new Error('Choose 1 to 256 images per import.');
  const paths = form.getAll('paths');
  if (paths.length && paths.length !== files.length) throw new Error('Check the image paths.');
  const images = [];
  let pixels = 0;
  for (const [index, file] of files.entries()) {
    if (!file.name || !/\.(png|jpe?g|webp|avif)$/i.test(file.name)) throw new Error('Choose PNG, JPG/JPEG, WebP, or AVIF files.');
    const parts = String(paths[index] ?? file.name).normalize('NFC').split('/');
    if (parts.length > 32 || parts.some(part => !part || part === '.' || part === '..' || /[\\:\x00]/.test(part))) {
      throw new Error('Invalid image path.');
    }
    const clean = value => value.replace(/[^\p{L}\p{N} _-]/gu, '_').trim().slice(0, 80) || 'sprite';
    const stem = clean(parse(parts.pop()).name);
    const directory = parts.map(clean).join('/');
    try {
      const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 4096 ** 2 });
      const { format, width, height, pages } = await image.metadata();
      if (!['png', 'jpeg', 'webp', 'heif'].includes(format) || pages > 1 || width > 4096 || height > 4096) throw new Error();
      pixels += width * height;
      if (pixels > 64 * 1024 ** 2) throw new RangeError();
      // Standardise orientation, colour space, alpha and metadata before comparing.
      const data = await image.autoOrient().toColourspace('srgb').ensureAlpha().png().toBuffer();
      images.push({ directory, stem, data, hash: digest(data) });
    } catch (error) {
      if (error instanceof RangeError) throw new Error('Too many pixels. Import the images in smaller batches.');
      throw new Error('Could not read ' + file.name + '. Use a static image up to 4096 × 4096 pixels.');
    }
  }

  // Decode the entire selection before writing. Never replace a project file.
  if (!checking || append) {
    ensureFolder('assets');
    ensureFolder(root);
  }
  const folder = join(root, name);
  const seen = new Map(), used = new Map();
  function remember(hash, path) {
    const prior = seen.get(hash);
    if (!prior || path.length < prior.length || (path.length === prior.length && path < prior)) seen.set(hash, path);
  }
  if (append) {
    const existing = readdirSync(root).find(item => fold(item) === fold(name));
    if (existing !== name || !lstatSync(folder).isDirectory()) throw new Error('Atlas unavailable. Reload the page.');
    function collect(dir) {
      for (const entry of readdirSync(join(folder, dir), { withFileTypes: true })) {
        const path = dir + entry.name;
        if (entry.isDirectory()) collect(path + '/');
        if (!entry.isFile() || !/\.png$/i.test(path)) continue;
        const hash = digest(readFileSync(join(folder, path)));
        used.set(fold(path), hash);
        remember(hash, path);
      }
    }
    collect('');
  }
  const accepted = [];
  for (const [index, image] of images.entries()) {
    const { directory, stem, hash } = image;
    const base = directory ? directory + '/' + stem : stem;
    let path = base + '.png';
    for (let i = 2; used.has(fold(path)) && used.get(fold(path)) !== hash; i++) path = base + '-' + i + '.png';
    if (used.has(fold(path))) continue;
    remember(hash, path);
    used.set(fold(path), hash);
    image.path = path;
    accepted.push(index);
  }
  if (checking) {
    const repeats = images.map(({ hash, path }) => path === seen.get(hash) ? null : seen.get(hash));
    return { accepted, repeats };
  }
  if (!append) {
    if (readdirSync(root).some(item => fold(item) === fold(name))) throw new Error('An atlas with that name already exists. Choose a different name.');
    mkdirSync(folder);
  }
  const created = [], dirs = [];
  try {
    for (const index of accepted) {
      const { directory, path, data } = images[index];
      let dir = folder;
      for (const part of directory.split('/').filter(Boolean)) {
        dir = join(dir, part);
        if (!lstatSync(dir, { throwIfNoEntry: false })) {
          mkdirSync(dir);
          dirs.push(dir);
        } else ensureFolder(dir);
      }
      const target = join(folder, path);
      writeFileSync(target, data, { flag: 'wx' });
      created.push(target);
    }
  } catch (error) {
    for (const path of created) unlinkSync(path);
    for (const dir of dirs.reverse()) rmdirSync(dir);
    if (!append) rmdirSync(folder);
    throw error;
  }
  return { group: 'Atlases/' + name, added: created.length, skipped: images.length - created.length };
}
