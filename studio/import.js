const $ = selector => document.querySelector(selector);
const dialog = $('#importer');
const field = $('#atlas-name');
const drop = $('#drop');
const picker = $('#pick');
const folder = $('#folder');

// DirectoryReader can return a directory in multiple batches.
async function walk(entry, prefix, files) {
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    files.push({ file, name: prefix + file.name });
    return;
  }
  if (!entry.isDirectory) return;
  const reader = entry.createReader();
  while (true) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return;
    for (const child of batch) await walk(child, prefix + entry.name + '/', files);
  }
}

const confirm = $('#confirm');
const error = $('#import-error');

export function setupImport(currentName, onImported) {
  let files = [], append = false, busy = false, checking = false;

  function update() {
    confirm.disabled = busy || !files.length || !field.value.trim();
    confirm.textContent = busy ? (checking ? 'Checking files…' : 'Importing…') : (append ? 'Add' : 'Create') + (files.length ? ' · ' + files.length : '');
    $('#cancel').disabled = $('#browse-folder').disabled = drop.disabled = busy;
    field.readOnly = busy;
  }

  function showFiles() {
    const list = $('#pending');
    list.replaceChildren();
    for (const file of files) {
      const row = document.createElement('div');
      const img = document.createElement('img');
      img.alt = '';
      img.src = file.preview;
      const label = document.createElement('span');
      label.textContent = file.name;
      if (file.repeat) {
        const marker = document.createElement('small');
        marker.className = 'repeat';
        marker.textContent = 'Duplicate · ' + file.repeat;
        label.append(marker);
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remove ' + file.name);
      remove.onclick = () => {
        if (busy) return;
        URL.revokeObjectURL(file.preview);
        files = files.filter(item => item !== file);
        error.textContent = '';
        if (files.length) checkFiles(files);
        else showFiles();
      };
      row.append(img, label, remove);
      list.append(row);
    }
    update();
  }

  async function send(selection, check) {
    const body = new FormData();
    body.set('name', field.value);
    body.set('mode', append ? 'append' : 'create');
    if (check) body.set('check', '1');
    for (const { file, name } of selection) {
      body.append('textures', file, file.name);
      body.append('paths', name);
    }
    const response = await fetch('/__studio', { method: 'POST', headers: { 'X-Studio-Import': 'textures' }, body });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }

  function add(selection) {
    if (busy) return;
    error.textContent = '';
    const candidates = [...files];
    let total = files.reduce((sum, item) => sum + item.file.size, 0);
    const roots = new Set(selection.map(item => item.name.split('/')[0]));
    const oneFolder = roots.size === 1 && selection.every(item => item.name.includes('/'));
    if (oneFolder && !field.value.trim()) {
      field.value = [...roots][0].replace(/[^\p{L}\p{N} _-]/gu, '_').replace(/^[ _-]+/, '').slice(0, 48);
    }
    for (const { file, name } of selection) {
      if (!/\.(png|jpe?g|webp|avif)$/i.test(file.name) || file.name.startsWith('.')) continue;
      if (candidates.length >= 256 || total + file.size > 64 * 1024 ** 2) {
        error.textContent = 'Add the remaining files in another import. Each import allows up to 256 files and 64 MiB.';
        break;
      }
      candidates.push({ file, name: oneFolder ? name.slice(name.indexOf('/') + 1) : name });
      total += file.size;
    }
    if (candidates.length > files.length) return checkFiles(candidates);
    if (!error.textContent) error.textContent = 'Choose PNG, JPG/JPEG, WebP, or AVIF files.';
  }

  async function checkFiles(candidates) {
    busy = checking = true;
    update();
    try {
      const { accepted, repeats } = await send(candidates, true);
      const skipped = candidates.length - accepted.length;
      for (const item of files) URL.revokeObjectURL(item.preview);
      files = accepted.map(index => {
        const { file, name } = candidates[index];
        return { name, file, repeat: repeats[index], preview: URL.createObjectURL(file) };
      });
      if (skipped) error.textContent += ' Skipped files with matching names and contents · ' + skipped + '.';
    } catch (reason) {
      error.textContent = reason.message;
    } finally {
      busy = checking = false;
      showFiles();
    }
  }

  function open(adding) {
    append = adding;
    field.value = append ? currentName() : '';
    $('#name-field').hidden = append;
    $('#import-title').textContent = append ? 'Add to “' + field.value + '”' : 'Create atlas';
    error.textContent = '';
    showFiles();
    dialog.showModal();
    (append ? drop : field).focus();
  }

  $('#create').onclick = () => open(false);
  $('#append').onclick = () => open(true);
  $('#cancel').onclick = () => dialog.close();
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onclose = () => {
    for (const item of files) URL.revokeObjectURL(item.preview);
    files = [];
    $('#pending').replaceChildren();
  };
  field.oninput = update;
  drop.onclick = () => picker.click();
  $('#browse-folder').onclick = () => folder.click();
  for (const input of [picker, folder]) {
    input.onchange = () => {
      add([...input.files].map(file => ({ file, name: file.webkitRelativePath || file.name })));
      input.value = '';
    };
  }
  dialog.ondragover = event => { event.preventDefault(); drop.classList.add('over'); };
  dialog.ondragleave = () => drop.classList.remove('over');
  dialog.ondrop = async event => {
    event.preventDefault();
    drop.classList.remove('over');
    if (busy) return;
    const entries = [...event.dataTransfer.items].map(item => item.webkitGetAsEntry?.()).filter(Boolean);
    if (!entries.length) return add([...event.dataTransfer.files].map(file => ({ file, name: file.name })));
    const dropped = [];
    busy = checking = true;
    update();
    try {
      for (const entry of entries) await walk(entry, '', dropped);
    } catch {
      error.textContent = 'Could not read the folder. Try using the folder picker.';
      return;
    } finally {
      busy = checking = false;
      update();
    }
    add(dropped);
  };

  $('#import-form').onsubmit = async event => {
    event.preventDefault();
    if (confirm.disabled) return;
    busy = true;
    update();
    error.textContent = '';
    try {
      const result = await send(files, false);
      dialog.close();
      onImported(result);
    } catch (reason) {
      error.textContent = reason.message;
    } finally {
      busy = false;
      update();
    }
  };
}
