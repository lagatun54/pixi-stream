export function setupBundles(settings, request, changed) {
  const field = id => document.getElementById('bundle-' + id);
  const dialog = field('dialog'), list = field('list'), name = field('name');
  const message = field('status'), items = field('items'), all = field('all');
  const download = field('download'), apply = field('apply');
  let resources, selected, groups, busy = false, lastExport = '';

  function update() {
    const missing = [...selected].filter(path => !resources.has(path));
    const title = name.value.trim();
    const duplicate = title !== list.value && Object.hasOwn(settings.bundles, title);
    const invalid = !/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,47}$/u.test(title);
    message.textContent = busy ? 'Packing bundle…' : missing.length ? 'Deselect unavailable files.'
      : duplicate ? 'A bundle with that name already exists.'
      : title && invalid ? 'Start with a letter or number. Spaces, hyphens, and underscores are allowed.' : lastExport;
    field('count').textContent = 'Selected · ' + selected.size;
    all.textContent = selected.size - missing.length === resources.size ? 'Deselect all' : 'Select all';
    apply.disabled = download.disabled = busy || invalid || duplicate || !selected.size || !!missing.length;
    for (const { toggle, rows } of groups) {
      let count = 0;
      for (const [path, box] of rows) {
        box.checked = selected.has(path);
        if (box.checked) count++;
      }
      toggle.checked = count === rows.size;
      toggle.indeterminate = count > 0 && !toggle.checked;
    }
  }

  function checkbox(parent, text, paths) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.onchange = () => {
      for (const path of paths) {
        if (box.checked) selected.add(path);
        else selected.delete(path);
      }
      update();
    };
    label.append(box, text);
    parent.append(label);
    return box;
  }

  function edit() {
    lastExport = '';
    name.value = list.value;
    selected = new Set(settings.bundles[list.value]);
    field('delete').disabled = !list.value;
    items.replaceChildren();
    groups = [];
    const categories = new Map();
    for (const path of selected) if (!resources.has(path)) categories.set('Unavailable', []);
    for (const [path, category] of resources) {
      if (!categories.has(category)) categories.set(category, []);
      categories.get(category).push(path);
    }
    for (const path of selected) if (!resources.has(path)) categories.get('Unavailable').push(path);
    for (const [category, paths] of categories) {
      const section = document.createElement('details');
      const summary = document.createElement('summary');
      section.open = category === 'Unavailable';
      const toggle = checkbox(summary, category + ' · ' + paths.length, paths);
      section.append(summary);
      const rows = new Map(paths.map(path => [path, checkbox(section, path.slice(7), [path])]));
      groups.push({ toggle, rows });
      items.append(section);
    }
    update();
  }

  const open = document.getElementById('bundles');
  open.onclick = async () => {
    open.disabled = true;
    try {
      const data = await request('resources');
      resources = new Map(data.map(({ path, category }) => [path, category]));
      list.replaceChildren(new Option('＋ New bundle', ''));
      for (const key of Object.keys(settings.bundles)) list.add(new Option(key, key));
      edit();
      dialog.showModal();
    } catch (error) { window.alert(error.message); }
    finally { open.disabled = false; }
  };
  list.onchange = edit;
  name.oninput = update;
  all.onclick = () => {
    selected = [...resources.keys()].every(path => selected.has(path)) ? new Set() : new Set(resources.keys());
    update();
  };
  field('close').onclick = () => dialog.close();
  field('delete').onclick = () => {
    if (!confirm('Delete bundle “' + list.value + '”? The files will stay in the project.')) return;
    delete settings.bundles[list.value];
    changed();
    dialog.close();
  };
  function draft() {
    const bundles = { ...settings.bundles };
    delete bundles[list.value];
    bundles[name.value.trim()] = [...selected];
    return bundles;
  }
  apply.onclick = () => {
    settings.bundles = draft();
    changed();
    dialog.close();
  };
  download.onclick = async () => {
    const title = name.value.trim(), mode = field('mode').value;
    lastExport = '';
    busy = true;
    update();
    try {
      const blob = await request('bundle', { name: title, mode, settings: { ...settings, bundles: draft() } });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = title + '-' + mode + '.pixibundle';
      link.click();
      lastExport = 'Packed · ' + link.download + ' · ' + blob.size.toLocaleString('en-US') + ' bytes';
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    } catch (error) {
      window.alert(error.message);
    } finally { busy = false; update(); }
  };
}
