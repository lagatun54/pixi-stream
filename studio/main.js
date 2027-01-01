import { modelDefaults, modelPreset } from './model-defaults.js';
import { atlasDefaults, importedDefaults } from './atlas-defaults.js';
import { setupBundles } from './bundles.js';
import { setupImport } from './import.js';
import { setupVideo } from './video.js';
import { setupAudio } from './audio.js';
const $ = selector => document.querySelector(selector);
const audio = $('audio');
const basename = path => path.split('/').pop();
const url = path => '/' + path.split('/').map(encodeURIComponent).join('/');
const size = bytes => (bytes / 1024).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' KiB';
const defaults = {
  atlases: atlasDefaults,
  models: modelDefaults,
  sounds: { volume: 100, rate: 'auto', level: 12, quality: 0 },
};
let settings, saved, library, images, sounds, group, sound, format = 'flac', tab = 'atlases';
let models, model, disposeModel, previewQueue = Promise.resolve();
const isModel = () => tab === 'models';
let revision = 0, timer, encoded, saving = false;
const isAtlas = () => tab === 'atlases';
const current = () => isAtlas() ? group : isModel() ? model : sound;
const imported = () => isAtlas() && group?.startsWith('Atlases/');
const options = () => settings[tab][current()] ?? (imported() ? importedDefaults : defaults[tab]);
const dirty = () => JSON.stringify(settings) !== saved;

function node(tag, text, parent) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  parent.append(element);
  return element;
}

function status(message, error = false) {
  $('#status').textContent = message;
  $('#status').classList.toggle('error', error);
}

async function request(action, data = {}) {
  const response = await fetch('/__studio', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, settings, ...data }),
  });
  if (response.ok && action === 'bundle') return response.blob();
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function change(key, value) {
  settings[tab][current()] = { ...options(), [key]: value };
  status('');
  refresh();
}

function select(title, key, values, active = options()[key]) {
  const label = node('label', title, $('#options'));
  const input = node('select', undefined, label);
  for (const [value, name] of values) input.add(new Option(name, value));
  input.value = active;
  input.onchange = () => {
    const index = [...document.querySelectorAll('#options select')].indexOf(input);
    if (key === 'mode') { format = input.value; refresh(); }
    else change(key, typeof active === 'number' ? Number(input.value) : input.value);
    controls();
    document.querySelectorAll('#options select')[index].focus();
  };
  return label;
}

function range(title, key, min, max, suffix = '') {
  const label = node('label', undefined, $('#options'));
  const line = node('span', title, label);
  line.style.display = 'block';
  const output = node('output', options()[key] + suffix, line);
  output.style.float = 'right';
  const input = node('input', undefined, label);
  Object.assign(input, { type: 'range', min, max, value: options()[key] });
  input.oninput = () => {
    output.textContent = input.value + suffix;
    change(key, Number(input.value));
  };
  return label;
}

function hint(label, text) {
  node('span', text, label).className = 'hint';
}

function controls() {
  const expanded = $('#options details')?.open;
  $('#options').replaceChildren();
  const config = options();
  if (isModel()) {
    const level = range('Compression level', 'level', 0, 100);
    const description = node('span', '', level);
    description.className = 'hint';
    const describe = () => {
      const { triangles } = modelPreset(options().level);
      description.textContent = !options().level ? 'Original GLB. Move the slider to compress geometry and textures.'
        : triangles === 100 ? 'Mesh simplification starts above level 50.'
        : 'Target · ' + triangles + '% of the triangles. Studio keeps more when needed to preserve the shape.';
    };
    level.addEventListener('input', describe);
    describe();
    return;
  }
  if (isAtlas()) {
    const choice = select('Image format', 'format', [
      ['ktx2', 'KTX2'], ['png', 'PNG'], ['webp', 'WebP'], ['avif', 'AVIF'], ['jpg', 'JPG'],
    ]);
    if (config.format === 'jpg') {
      hint(choice, 'JPG replaces transparent areas with the selected background color.');
      const label = node('label', 'Background color', $('#options'));
      label.className = 'line';
      const color = node('input', undefined, label);
      color.type = 'color';
      color.value = config.background;
      color.onchange = () => change('background', color.value);
      range('JPG quality', 'quality', 1, 100);
    } else if (config.format === 'ktx2') hint(choice, 'Compressed for GPU memory.');
    else if (config.format === 'png') hint(choice, 'Lossless.');
    else hint(range('Quality', 'quality', 1, 100), 'Set quality to 100 for lossless compression.');
    const scale = range('Sprite scale', 'scale', 10, 200, '%');
    const updateScale = () => {
      const px = Math.round(64 * options().scale / 100);
      scale.querySelector('.hint').textContent = 'Before packing, 64 × 64 → ' + px + ' × ' + px + ' px';
    };
    hint(scale, '');
    updateScale();
    scale.querySelector('input').addEventListener('input', updateScale);
    const line = node('label', 'Pack into atlases', $('#options'));
    line.className = 'line';
    const input = node('input', undefined, line);
    input.type = 'checkbox';
    input.checked = config.enabled;
    input.onchange = () => { change('enabled', input.checked); controls(); fileList(); $('#options input[type=checkbox]').focus(); };
    if (config.enabled) {
      const side = select('Atlas sheet size', 'size', [[0, 'Auto'], ...[128, 256, 512, 1024, 2048, 4096].map(n => [n, n + ' × ' + n + ' px'])]);
      hint(side, 'Studio creates another sheet if sprites do not fit.');
      const padding = range('Sprite padding', 'padding', 0, 32, ' px');
      if (config.format === 'ktx2') hint(padding, 'KTX2 block alignment can add 1–3 pixels to padding and borders.');
      const extra = node('details', undefined, $('#options'));
      extra.open = expanded || config.border > 0 || config.extrude > 0;
      node('summary', 'Atlas and sprite edges', extra);
      const border = range('Atlas border', 'border', 0, 32, ' px');
      hint(border, 'Empty space around each sheet.');
      const extrude = range('Sprite extrusion', 'extrude', 0, 8, ' px');
      hint(extrude, 'Extrusion copies edge pixels outside the sprite frame to hide seams while preserving its in-game size.');
      extra.append(border, extrude);
    }
  } else {
    select('Build mode', 'mode', [['flac', 'FLAC · Default'], ['mp3', 'MP3 · Comparison']], format);
    hint(range('Volume', 'volume', 0, 150, '%'), 'Applies to both builds. Settings above 100% may cause distortion.');
    if (format === 'flac') {
      hint(select('Sample rate', 'rate', [['auto','Auto'],['source','Source'],['16000','Up to 16 kHz']]), 'Auto reduces the sample rate only after a quality check.');
      hint(range('FLAC compression', 'level', 0, 12), 'Higher levels take longer to encode and preserve audio quality at the same sample rate.');
    } else hint(range('MP3 quality', 'quality', 0, 9), 'Use 0 for the best quality or 9 for the highest compression.');
  }
}

function visibleImages() {
  const active = library.filter(item => !settings.atlases[item.group]?.removed?.includes(item.original));
  const primary = new Map();
  for (const { original, repeat } of active) {
    const key = repeat ?? original;
    const prior = primary.get(key);
    if (!prior || original.length < prior.length) primary.set(key, original);
  }
  return active.map(item => {
    const main = primary.get(item.repeat ?? item.original);
    return { ...item, repeat: main === item.original ? undefined : main };
  });
}

function restoreList(id, paths, display, restore) {
  const details = $(id);
  details.hidden = !paths.length;
  details.querySelector('summary').textContent = (id === '#deleted-files' ? 'Deleted textures' : 'Deleted atlases') + ' · ' + paths.length;
  const list = details.querySelector('div');
  list.replaceChildren();
  for (const path of paths) {
    const row = node('div', undefined, list);
    node('span', display(path), row);
    const button = node('button', 'Restore', row);
    button.setAttribute('aria-label', 'Restore ' + display(path));
    button.onclick = () => restore(path);
  }
}

function notice(message, undo) {
  status(message + ' ');
  const button = node('button', 'Undo', $('#status'));
  button.onclick = undo;
}

function setRemoved(original, remove) {
  const config = options();
  const removed = new Set(config.removed);
  if (remove) removed.add(original);
  else removed.delete(original);
  const position = $('#files').scrollTop;
  const updated = { ...config, removed: [...removed] };
  const initial = imported() ? importedDefaults : atlasDefaults;
  if (!removed.size && !JSON.parse(saved).atlases[group] && JSON.stringify(updated) === JSON.stringify(initial)) {
    delete settings.atlases[group];
  } else settings.atlases[group] = updated;
  status('');
  render();
  $('#files').scrollTop = position;
  if (remove) {
    const key = group;
    notice('Removed “' + basename(original) + '” from the atlas.', () => {
      tab = 'atlases';
      group = key;
      setRemoved(original, false);
    });
  }
}

function fileList() {
  $('#files').replaceChildren();
  const config = options();
  const items = images.filter(s => s.group === group);
  const relativeName = path => imported() ? path.slice(('assets/' + group + '/').length)
    : ['colors', 'extras'].includes(group) ? path.split('/').slice(-2).join('/') : basename(path);
  restoreList('#deleted-files', config.removed, relativeName, path => setRemoved(path, false));
  const unique = items.filter(s => !s.repeat);
  const all = unique.every(s => !config.excluded.includes(s.original));
  $('#all').textContent = all ? 'Deselect all' : 'Select all';
  $('#all').hidden = !config.enabled || !items.length;
  $('#files').hidden = !items.length;
  $('#all').onclick = () => { change('excluded', all ? items.map(s => s.original) : []); fileList(); };
  for (const { original, repeat } of items) {
    const line = node('div', undefined, $('#files'));
    line.className = 'file-line';
    const row = node(repeat ? 'div' : 'label', undefined, line);
    row.className = repeat ? 'row duplicate' : 'row';
    row.title = original;
    if (!repeat) {
      const input = node('input', undefined, row);
      input.type = 'checkbox';
      input.checked = config.enabled && !config.excluded.includes(original);
      input.disabled = !config.enabled;
      input.onchange = () => {
        const excluded = new Set(options().excluded);
        for (const item of items.filter(s => (s.repeat ?? s.original) === original)) {
          if (input.checked) excluded.delete(item.original);
          else excluded.add(item.original);
        }
        change('excluded', [...excluded]);
        $('#all').textContent = $('#files input:not(:checked)') ? 'Select all' : 'Deselect all';
      };
    }
    node('img', undefined, row).src = url(original);
    const label = node('span', relativeName(original), row);
    if (repeat) node('small', 'Duplicate · ' + relativeName(repeat), label).className = 'repeat';
    node('small', '…', row).dataset.file = repeat ?? original;
    const trash = node('button', undefined, line);
    trash.className = 'trash';
    trash.title = 'Remove from atlas';
    trash.setAttribute('aria-label', 'Remove from atlas ' + relativeName(original));
    trash.append($('#trash-icon').content.cloneNode(true));
    trash.onclick = () => setRemoved(original, true);
  }
}

function restoreGroup(key) {
  settings.removedAtlases = settings.removedAtlases.filter(item => item !== key);
  tab = 'atlases';
  group = key;
  status('');
  render();
}

function setupDeletion() {
  const dialog = $('#delete-dialog');
  $('#delete-group').append($('#trash-icon').content.cloneNode(true));
  $('#delete-group').onclick = () => {
    dialog.returnValue = '';
    $('#delete-title').textContent = 'Delete atlas “' + basename(group) + '”?';
    const count = images.filter(s => s.group === group).length;
    $('#delete-description').textContent = `This atlas contains ${count} ${count === 1 ? 'file' : 'files'}. ` + (imported()
      ? 'Saving will exclude these files from the next build.'
      : 'The game will load built-in textures as separate files.');
    dialog.showModal();
  };
  dialog.onclose = () => {
    if (dialog.returnValue !== 'delete') return;
    const key = group;
    settings.removedAtlases.push(key);
    render();
    notice('Deleted atlas “' + basename(key) + '”.', () => restoreGroup(key));
  };
}

function showAtlas({ strips, singles, oversized }) {
  const sheet = $('#sheet');
  const previous = sheet.selectedIndex;
  sheet.replaceChildren();
  const membership = new Map();
  strips.forEach((items, i) => {
    sheet.add(new Option('Sheet ' + (i + 1) + ' of ' + strips.length, i));
    for (const item of items) membership.set(item.original, i + 1);
  });
  if (singles.length) sheet.add(new Option('Standalone · ' + singles.length, strips.length));
  sheet.hidden = false;
  if (previous > 0 && previous < strips.length) sheet.selectedIndex = previous;
  for (const label of document.querySelectorAll('#files small[data-file]')) {
    const index = membership.get(label.dataset.file);
    label.textContent = index ? 'Sheet ' + index : oversized.includes(label.dataset.file) ? 'Too large for sheet' : 'Standalone';
  }
  sheet.onchange = () => {
    const items = strips[sheet.selectedIndex];
    const preview = $('#preview');
    preview.replaceChildren();
    const repeats = images.filter(s => s.group === group && s.repeat).length;
    $('#info').textContent = `${strips.length} ${strips.length === 1 ? 'sheet' : 'sheets'} · ${singles.length} standalone` + (repeats ? ` · ${repeats} ${repeats === 1 ? 'duplicate' : 'duplicates'}` : '');
    $('#usage').hidden = !items;
    if (!items) {
      $('#previewTitle').textContent = 'Standalone files';
      for (const { file, original } of singles) {
        const img = node('img', undefined, preview);
        img.src = url(file.endsWith('.ktx2') ? original : file);
        img.alt = img.title = basename(original);
        img.width = img.height = singles.length <= 4 ? 128 : 64;
      }
      return;
    }
    const fixed = options().size;
    const ktx = items[0].file.endsWith('.ktx2');
    const width = fixed || items[0].sheetWidth || Math.max(...items.map(i => (i.x ?? 0) + i.width));
    const bottom = Math.max(...items.map(i => i.y + i.height));
    const height = fixed || items[0].sheetHeight || (ktx ? Math.ceil(bottom / 4) * 4 : bottom);
    const used = items.reduce((area, i) => area + i.width * i.height, 0) * 100 / (width * height);
    $('#percent').textContent = used.toLocaleString('en-US', { maximumFractionDigits: 2 }) + '% full';
    $('#usage progress').value = used;
    $('#dimensions').textContent = width + ' × ' + height + ' px';
    $('#previewTitle').textContent = ktx ? 'Sprite layout' : 'Packed atlas';
    const layout = node('div', undefined, preview);
    layout.className = 'layout';
    const zoom = $('#zoom');
    zoom.onchange = () => {
      const scale = parseInt(zoom.value) / 100 || Math.min((preview.clientWidth - 40) / width, (preview.clientHeight - 36) / height);
      layout.style.width = width * scale + 'px';
      layout.style.height = height * scale + 'px';
    };
    zoom.onchange();
    const image = items[0].preview ?? (!ktx && items[0].file);
    if (image) layout.style.backgroundImage = 'url("' + url(image) + '")';
    for (const item of items) {
      const frame = node('div', undefined, layout);
      frame.title = basename(item.original) + ' · ' + item.width + ' × ' + item.height;
      Object.assign(frame.style, {
        left: (item.x ?? 0) / width * 100 + '%', top: item.y / height * 100 + '%',
        width: item.width / width * 100 + '%', height: item.height / height * 100 + '%',
      });
      if (!image) frame.style.backgroundImage = 'url("' + url(item.original) + '")';
    }
  };
  sheet.onchange();
}
new ResizeObserver(() => $('#zoom').onchange?.()).observe($('#preview'));

async function playSource(path) {
  audio.src = url(path);
  $('#compare').textContent = path === encoded ? 'Original' : 'Processed';
  $('#previewTitle').textContent = path === encoded ? 'Processed · ' + format.toUpperCase() : 'Original';
  const src = audio.src;
  const canvas = node('canvas', undefined, $('#preview'));
  $('#preview').replaceChildren(canvas);
  try {
    const data = await (await fetch(src)).arrayBuffer();
    const context = new OfflineAudioContext(1, 1, 44100);
    const buffer = await context.decodeAudioData(data);
    if (audio.src !== src) return;
    $('#info').textContent = buffer.duration.toFixed(2) + ' s';
    const samples = buffer.getChannelData(0);
    canvas.width = 1200;
    canvas.height = 340;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#65e6b1';
    const step = Math.ceil(samples.length / 300);
    for (let i = 0; i < samples.length; i += step) {
      let peak = 0;
      for (const value of samples.subarray(i, i + step)) peak = Math.max(peak, Math.abs(value));
      const height = Math.max(2, peak * 330);
      ctx.fillRect(i / step * 4, 170 - height / 2, 3, height);
    }
  } catch {
    canvas.replaceWith('The browser could not draw the waveform.');
  }
}

function metrics({ before, after }) {
  $('#result').replaceChildren();
  for (const [label, value] of [['Original size', size(before)], ['Build size', size(after)],
    [after <= before ? 'Savings' : 'Increase', Math.abs(100 - after / before * 100).toFixed(1) + '%']]) {
    const line = node('div', label, $('#result'));
    line.className = 'line';
    const number = node('b', value, line);
    if (label === 'Savings') number.className = 'saving';
  }
}

function clearModel() {
  if (disposeModel) {
    const dispose = disposeModel;
    disposeModel = null;
    previewQueue = previewQueue.then(dispose).catch(error => status(error.message, true));
  }
}

function refresh() {
  clearModel();
  const id = ++revision;
  clearTimeout(timer);
  audio.pause();
  $('#save').disabled = true;
  $('#result').textContent = 'Calculating size…';
  $('#usage').hidden = $('#sheet').hidden = $('#listen').hidden = true;
  if (isAtlas() && !images.some(s => s.group === group)) {
    $('#previewTitle').textContent = 'Preview';
    $('#preview').textContent = imported() ? 'This atlas is empty. Add textures or restore deleted ones.' : 'This atlas is empty. Restore textures from Deleted textures.';
    $('#info').textContent = '0 textures';
    $('#result').textContent = 'Empty atlas';
    $('#save').disabled = saving || !dirty();
    return;
  }
  $('#preview').textContent = 'Preparing preview…';
  $('#info').textContent = '';
  timer = setTimeout(async () => {
    try {
      const result = await request(isModel() ? 'model' : isAtlas() ? 'atlas' : 'sound', { group, sound, model, format });
      if (id !== revision) return;
      metrics(result);
      $('#save').disabled = saving || !dirty();
      if (isModel()) showModel(result, id);
      else if (isAtlas()) showAtlas(result);
      else {
        $('#listen').hidden = false;
        encoded = result.file;
        playSource(encoded);
      }
    } catch (error) {
      if (id !== revision) return;
      $('#preview').textContent = 'Could not process the files.';
      $('#result').textContent = error.message;
      $('#save').disabled = true;
    }
  }, 180);
}

function render() {
  const atlas = isAtlas();
  const three = isModel();
  $('#model-import').hidden = $('#model-help').hidden = $('#reset-camera').hidden = !three;
  $('#settings-help').hidden = three;
  $('#inspector-title').textContent = three ? 'Model' : 'Settings';
  $('#preview').classList.toggle('model', three);
  images = visibleImages();
  const groups = [...new Set(library.map(item => item.group))].filter(key => !settings.removedAtlases.includes(key));
  if (!groups.includes(group)) group = groups[0];
  restoreList('#deleted-groups', atlas ? settings.removedAtlases : [], basename, restoreGroup);
  $('#delete-group').hidden = !atlas || !group;
  $('#sheet').replaceChildren();
  $('#zoom').value = '0';
  $('#atlas').setAttribute('aria-pressed', atlas);
  $('#sound').setAttribute('aria-pressed', tab === 'sounds');
  $('#model').setAttribute('aria-pressed', three);
  $('#library').textContent = atlas ? 'Groups' : three ? '3D Models' : 'Audio files';
  $('#selection').hidden = !atlas;
  $('#create').hidden = !atlas;
  $('#append').hidden = !imported();
  $('#list').replaceChildren();
  for (const key of atlas ? groups : three ? models.map(m => m.path) : sounds) {
    const button = node('button', undefined, $('#list'));
    button.setAttribute('aria-pressed', key === current());
    if (atlas) {
      const items = images.filter(item => item.group === key);
      if (items.length) node('img', undefined, button).src = url(items.find(s => s.original.includes('character_a'))?.original ?? items[0].original);
      node('span', basename(key), button);
      node('small', items.filter(s => !s.repeat).length, button);
    } else node('span', basename(key), button);
    button.onclick = () => {
      if (atlas) group = key;
      else if (three) model = key;
      else sound = key;
      render();
      $('#list [aria-pressed=true]').focus();
    };
  }
  $('#name').textContent = current() ? basename(current()) : atlas ? 'Create or restore an atlas' : three ? 'Add your first model' : 'No audio files in assets';
  $('#inspector').hidden = $('#workspace .panel').hidden = !current();
  if (!current()) {
    clearModel();
    $('#selection').hidden = true;
    $('#info').textContent = '';
    $('#save').disabled = saving || !dirty();
    clearTimeout(timer);
    revision++;
    audio.pause();
    return;
  }
  if (atlas) fileList();
  controls();
  refresh();
}

function showModel({ file, after, meshopt, trianglesBefore, trianglesAfter, imagesBefore, imagesAfter }, id) {
  const mesh = node('div', 'Triangles', $('#result'));
  mesh.className = 'line';
  node('b', trianglesBefore.toLocaleString('en-US') + ' → ' + trianglesAfter.toLocaleString('en-US'), mesh);
  if (imagesBefore) {
    const row = node('div', 'Embedded textures', $('#result'));
    row.className = 'hint';
    node('div', size(imagesBefore) + ' → ' + size(imagesAfter), row);
    if (options().level) node('div', 'Target WebP quality · ' + modelPreset(options().level).quality, row);
  }
  const active = () => id === revision;
  const path = model;
  $('#save').disabled = true;
  const original = file === 'assets/' + path;
  $('#previewTitle').textContent = original ? 'Original model' : meshopt ? 'Compressed · Meshopt' : 'Compressed · GLB';
  if (original && options().level) {
    hint($('#result'), 'Studio kept the original to preserve the mesh or avoid a larger file.');
  }
  $('#info').textContent = 'GLB · ' + size(after);
  const host = $('#preview');
  host.textContent = 'Loading model…';
  // Finish releasing the previous Pixi Assets entry before acquiring it again.
  previewQueue = previewQueue.then(async () => {
    const { previewModel } = await import('./model-preview.js');
    if (!active()) return;
    const dispose = await previewModel(host, path, url(file), $('#reset-camera'), active);
    if (!active()) return dispose?.();
    disposeModel = dispose;
    $('#save').disabled = saving || !dirty();
  }).catch(error => {
    if (active()) {
      host.textContent = 'Could not open the model. ' + error.message;
      $('#save').disabled = true;
    }
  });
}

async function addModel(input) {
  if (!input.files.length) return;
  const form = new FormData();
  for (const file of input.files) {
    form.append('files', file);
    form.append('paths', file.webkitRelativePath || file.name);
  }
  input.value = '';
  status('Importing model…');
  try {
    const response = await fetch('/__studio', {
      method: 'POST', headers: { 'X-Studio-Import': 'model' }, body: form,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    models = result.models;
    model = result.path;
    if (isModel()) render();
    status('Saved to assets/' + model);
  } catch (error) { status(error.message, true); }
}

async function start() {
  ({ settings, images: library, sounds, models } = await request('list'));
  setupDeletion();
  setupBundles(settings, request, () => {
    $('#save').disabled = saving || !dirty();
    status('Bundles updated. Save your project settings.');
  });
  saved = JSON.stringify(settings);
  group = 'core';
  sound = sounds[0];
  model = models[0]?.path;
  $('#model').onclick = () => { tab = 'models'; render(); };
  $('#add-model').onclick = () => $('#model-files').click();
  $('#model-folder').onclick = () => $('#model-directory').click();
  $('#model-files').onchange = $('#model-directory').onchange = event => addModel(event.target);
  setupImport(() => basename(group), result => {
    library = result.images;
    group = result.group;
    render();
    $('#list [aria-pressed=true]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
    status(result.added ? 'Textures added to assets/' + group : 'All selected textures are already in the atlas.');
  });
  $('#atlas').onclick = () => { tab = 'atlases'; render(); };
  $('#sound').onclick = () => { tab = 'sounds'; render(); };
  $('#reset').onclick = () => {
    const removed = options().removed;
    delete settings[tab][current()];
    if (removed?.length) settings.atlases[group] = { ...options(), removed };
    status('');
    render();
  };
  $('#compare').onclick = () => playSource(audio.src === new URL(url(encoded), location.href).href ? sound : encoded);
  $('#save').onclick = async () => {
    const snapshot = JSON.stringify(settings);
    saving = true;
    $('#save').disabled = true;
    try {
      const { remote } = await request('save');
      saved = snapshot;
      status(dirty() ? 'You have unsaved changes.' : remote.length
        ? 'Saved. Rebuild the catalogs for remote groups. Use bun run studio to test locally.'
        : 'Settings saved. Reload the game to apply them.');
    } catch (error) { status(error.message, true); }
    finally { saving = false; $('#save').disabled = !dirty(); }
  };
  window.onbeforeunload = event => {
    if (dirty()) { event.preventDefault(); event.returnValue = true; }
  };
  render();
}
const openAudio = setupAudio(audio, () => ({ name: basename(sound), url: url(sound) }));
setupVideo(audio, openAudio);
start().catch(error => status(error.message, true));
