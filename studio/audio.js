import { mp3Bitrates } from './audio-rates.js';

const size = bytes => (bytes / (bytes < 1024 ** 2 ? 1024 : 1024 ** 2))
  .toLocaleString('en-US', { maximumFractionDigits: 2 }) + (bytes < 1024 ** 2 ? ' KiB' : ' MiB');
const formats = { mp3: 'MP3', aac: 'M4A · AAC-LC', opus: 'Opus' };
const mime = { mp3: 'audio/mpeg', aac: 'audio/mp4', opus: 'audio/ogg; codecs=opus' };
const help = {
  smart: 'Keeps smaller MP3 or AAC-LC copies only when the stream bitrate and decoded samples match. Removes tags and checks MP3 frames for unused space.',
  adaptive: 'Tests MP3 and AAC-LC. For low bitrate files, it also tries Opus when available. Keeps smaller files that pass a signal check on every channel. Compare them by ear before downloading.',
  compatible: 'For broad playback support, export a 44.1 kHz MP3 at a constant 128 kbps for mono or 192 kbps for stereo. The file may grow.',
  mp3: 'A constant bitrate makes file size predictable. Available rates depend on the sample rate.',
  aac: 'Try 128–192 kbps for stereo or 64–96 kbps for speech. The actual bitrate may vary.',
  quality: 'The encoder varies the bitrate with the recording. Lower Q values favor sound quality.',
  trim: 'Export the selected interval as MP3. Studio checks for an exact cut first. If needed, it re-encodes at the original MP3 bitrate.',
  archive: 'Restore the original MP3 from this archive and verify its contents.',
  frames: 'Removes tags and the seek index from MPEG-1 MP3. Keeps the original audio frames and bitrate. Playback may include extra samples at both ends and seeking may be less precise.',
  clean: 'Removes tags and artwork from MP3 or AAC-LC and checks MP3 frames for unused space. Keeps a smaller copy only if the decoded samples match.',
};

export function setupAudio(projectPlayer, current) {
  const $ = id => document.getElementById('audio-' + id);
  const dialog = $('dialog');
  const player = $('player');
  const mode = $('mode');
  const format = $('format');
  const download = $('download');
  let file, original, job;
  let task = 'compress', pickedFormat = false;
  let previewEnd, previewFrame;
  const from = $('from');
  const to = $('to');
  const method = () => original?.archive ? 'archive' : task === 'convert' ? format.value : task === 'trim' ? 'trim' : mode.value;
  const targets = {
    mp3: { byQuality: true, quality: 2 },
    aac: { byQuality: false, quality: 5 },
  };
  let variants = [];

  function status(text, error = false) {
    $('status').textContent = text;
    $('status').classList.toggle('error', error);
  }

  function busy(controller) {
    job = controller;
    $('compress').disabled = !!job;
    $('trim').disabled = !!job || !!original?.archive;
    $('convert').disabled = !!job || !!original?.archive;
    $('settings').disabled = $('replace').disabled = $('drop').disabled = !!job;
    $('start').hidden = !!job;
    $('cancel').hidden = $('progress').hidden = !job;
  }

  function stop() {
    job?.abort();
    busy(null);
  }

  function interval() {
    const start = from.valueAsNumber;
    const end = to.value === '' ? original?.duration : to.valueAsNumber;
    if (!Number.isFinite(start) || start < 0 || to.validity.badInput
      || (end !== undefined && (!(end > start) || end > original?.duration))) return;
    return { start, end };
  }

  function updateInterval() {
    const range = interval();
    $('length').textContent = !range ? 'Choose a valid interval within the recording.'
      : range.end === undefined ? '' : (range.end - range.start).toFixed(2) + ' s selected';
    $('preview-trim').disabled = !range || !original;
    $('start').disabled = !original || !range;
  }

  function checkPreviewEnd() {
    cancelAnimationFrame(previewFrame);
    if (previewEnd === undefined || player.paused) return;
    if (player.currentTime >= previewEnd) {
      player.pause();
      player.currentTime = previewEnd;
      previewEnd = undefined;
    } else {
      previewFrame = requestAnimationFrame(checkPreviewEnd);
    }
  }

  player.addEventListener('playing', checkPreviewEnd);
  player.addEventListener('timeupdate', checkPreviewEnd);

  function listen(version, button) {
    previewEnd = undefined;
    const previous = variants.find(item => item.url === player.src);
    const time = Math.max(0, player.currentTime + (previous?.start ?? 0) - (version.start ?? 0));
    const playing = !player.paused;
    player.pause();
    for (const item of $('choices').children) item.setAttribute('aria-pressed', String(item === button));
    $('playback').textContent = '';
    player.onloadedmetadata = () => {
      if (version === original && !original.codec && Number.isFinite(player.duration)) {
        original.duration = player.duration;
        to.placeholder = player.duration.toFixed(3);
        if (task === 'trim') updateInterval();
      }
      if (time && time < player.duration && previewEnd === undefined) player.currentTime = time;
      if (playing) player.play().catch(() => {});
    };
    player.onerror = () => { $('playback').textContent = 'This browser cannot preview the selected format.'; };
    player.hidden = version === original && original.archive;
    if (player.hidden) player.removeAttribute('src');
    else player.src = version.url;
    $('output').hidden = false;
    $('savings').classList.remove('error');
    download.hidden = version === original;
    if (version === original) {
      $('savings').textContent = original.archive ? 'Restore the MP3 to play it.' : 'Original recording';
      return;
    }
    const change = 1 - version.bytes / file.size;
    const percent = Math.abs(change).toLocaleString('en-US', { style: 'percent', maximumSignificantDigits: 3 });
    $('savings').textContent = version.restored ? 'Original MP3 restored'
      : version.copy || version.framesOnly
      ? (file.size - version.bytes).toLocaleString('en-US') + ' bytes saved · ' + percent
      : !change ? 'Same file size' : percent + (change > 0 ? ' smaller' : ' larger');
    $('savings').classList.toggle('error', change < 0 && !version.restored);
    download.href = version.url;
    const base = file.name.replace(/\.[^.]+$/, '');
    download.download = version.restored ? base + '.mp3'
      : base + (version.trimmed ? '-trim.' : version.framesOnly ? '-frames.' : version.copy ? '-clean.' : '-export.') + version.extension;
    download.textContent = 'Download ' + version.extension.toUpperCase();
  }

  function choices(selected) {
    $('choices').replaceChildren();
    for (const item of [original, ...variants]) {
      const row = document.createElement('button');
      row.type = 'button';
      const label = document.createElement('span');
      const optimization = item.framesOnly ? ' · Audio frames' : item.repack ? ' · Repacked' : item.copy ? ' · Tags removed' : '';
      label.textContent = item === original ? 'Original' : formats[item.format] + optimization;
      const details = document.createElement('small');
      if (item.duration) {
        const bitrate = item.streamKbps ?? '≈' + Math.round(item.bytes * 8 / item.duration / 1000);
        details.textContent = [item.channels === 1 ? 'Mono' : 'Stereo', item.rate / 1000 + ' kHz', bitrate + ' kbps',
          item.duration.toFixed(2) + ' s'].join(' · ');
      }
      label.append(details);
      const bytes = document.createElement('b');
      bytes.textContent = size(item.bytes);
      row.append(label, bytes);
      row.onclick = () => listen(item, row);
      row.setAttribute('aria-pressed', String(item === selected));
      $('choices').append(row);
    }
    $('choices').querySelector('[aria-pressed=true]').click();
  }

  function clearResults() {
    for (const item of variants) URL.revokeObjectURL(item.url);
    variants = [];
    download.removeAttribute('href');
    $('output').hidden = $('trials').hidden = true;
    $('savings').classList.remove('error');
    status('');
  }

  function select(next) {
    stop();
    clearResults();
    player.pause();
    player.onerror = player.onloadedmetadata = null;
    player.removeAttribute('src');
    player.load();
    if (original) URL.revokeObjectURL(original.url);
    file = original = null;
    $('file').value = '';
    $('drop').hidden = false;
    $('preview').hidden = $('start').disabled = true;
    from.value = '0';
    to.value = '';
    to.placeholder = 'End of file';
    previewEnd = undefined;
    if (!next) return;
    if (!next.size || next.size > 64 * 1024 ** 2) return status('Choose a non-empty audio file up to 64 MiB.', true);
    file = next;
    const archive = /\.brpack$/i.test(file.name);
    original = { archive, bytes: file.size, url: URL.createObjectURL(file) };
    if (archive) {
      task = 'compress';
      mode.value = 'smart';
    } else if (!pickedFormat) {
      format.value = /\.mp3$/i.test(file.name) || file.type === 'audio/mpeg' ? 'aac' : 'mp3';
    }
    controls();
    $('name').textContent = file.name;
    $('drop').hidden = true;
    $('preview').hidden = false;
    choices(original);
  }

  function updateMp3Rates() {
    const select = $('mp3-kbps');
    const rates = mp3Bitrates(Number($('rate').value));
    const previous = Number(select.value) || 192;
    const closest = rates.reduce((a, b) => Math.abs(b - previous) < Math.abs(a - previous) ? b : a);
    select.replaceChildren(...rates.map(rate => new Option(String(rate), String(rate))));
    select.value = String(closest);
  }

  function controls() {
    const active = method();
    const target = targets[active];
    const converting = task === 'convert';
    for (const id of ['compress', 'convert', 'trim']) {
      $(id).setAttribute('aria-pressed', String(task === id));
    }
    $('trim').disabled = !!original?.archive;
    $('trim-fields').hidden = active !== 'trim';
    if (active === 'trim') updateInterval();
    else $('start').disabled = !file;
    $('convert').disabled = !!original?.archive;
    $('method-field').hidden = task !== 'compress' || !!original?.archive;
    $('format-field').hidden = !converting;
    $('control').hidden = $('mono-field').hidden = $('rate-field').hidden = !target;
    $('quality-field').hidden = !target?.byQuality;
    $('bitrate-field').hidden = active !== 'aac' || target.byQuality;
    $('mp3-bitrate-field').hidden = active !== 'mp3' || target.byQuality;
    if (target) {
      $('by-quality').setAttribute('aria-pressed', String(target.byQuality));
      $('by-bitrate').setAttribute('aria-pressed', String(!target.byQuality));
      $('quality').value = target.quality;
      $('level').textContent = 'Q' + target.quality;
    }
    $('help').textContent = help[target?.byQuality ? 'quality' : active]
      + (converting ? ' Conversion can increase file size or reduce quality.' : '');
    $('start').textContent = active === 'trim' ? 'Trim MP3'
      : active === 'smart' && /\.mp3$/i.test(file?.name) ? 'Compress MP3'
      : active === 'archive' ? 'Restore MP3'
      : converting ? (active === 'mp3' ? 'Convert to MP3' : 'Convert to M4A')
      : active === 'compatible' ? 'Export MP3' : active === 'clean' ? 'Optimize audio' : 'Compress audio';
    const reset = variants.length > 0;
    clearResults();
    if (reset) choices(original);
    previewEnd = undefined;
  }

  function showTrials(trials, layout) {
    const panel = $('trials');
    panel.hidden = !trials.length && !layout;
    panel.querySelector('summary').textContent = 'Encoding results · ' + trials.length;
    const list = panel.querySelector('div');
    list.replaceChildren();
    if (layout) {
      const row = document.createElement('div');
      const bytes = value => value.toLocaleString('en-US') + ' B';
      row.textContent = [
        layout.frames.toLocaleString('en-US') + ' MP3 frames',
        'Audio ' + bytes(layout.audio),
        'Frame headers ' + bytes(layout.headers),
        'Seek and playback data ' + bytes(layout.index),
        'Tags ' + bytes(layout.tags),
        'Unused frame space ' + bytes(layout.spare),
      ].join(' · ');
      list.append(row);
    }
    for (const trial of trials) {
      const row = document.createElement('div');
      const target = trial.trimmed ? 'Trim' : trial.restored ? 'Restore' : trial.framesOnly ? 'Keep audio frames only' : trial.repack ? 'Repack frames' : trial.copy ? 'Remove tags'
        : trial.quality !== undefined ? 'Q' + trial.quality : trial.kbps + ' kbps';
      const score = trial.score === undefined ? '' : trial.score.toFixed(1) + ' dB SDR';
      row.textContent = [formats[trial.format], target, trial.bytes && size(trial.bytes), score, trial.reason].filter(Boolean).join(' · ');
      list.append(row);
    }
  }

  $('start').onclick = async () => {
    const active = method();
    const target = targets[active];
    if (!file || job) return;
    const bitrate = active === 'mp3' ? $('mp3-kbps') : $('kbps');
    if (target && !target.byQuality && !bitrate.reportValidity()) return;
    const range = active === 'trim' && interval();
    if (active === 'trim' && !range) return;
    const options = range ? { mode: 'trim', start: range.start, end: to.value === '' ? undefined : range.end }
      : active === 'archive' ? { mode: 'archive', restore: true } : target ? {
      mode: task === 'convert' ? 'convert' : 'manual', format: active, mono: $('mono').checked, rate: Number($('rate').value),
      ...(target.byQuality ? { quality: target.quality } : { kbps: Number(bitrate.value) }),
    } : { mode: active };
    player.pause();
    clearResults();
    choices(original);
    const controller = new AbortController();
    busy(controller);
    status(active === 'adaptive' ? 'Encoding and checking audio…' : 'Processing audio…');
    try {
      const response = await fetch('/__studio', {
        method: 'POST', signal: controller.signal, body: file,
        headers: { 'Content-Type': 'application/octet-stream', 'X-Studio-Import': 'audio', 'X-Audio-Settings': JSON.stringify(options) },
      });
      if (!response.ok) throw new Error((await response.json()).error);
      const { source, trials, variants: outputs } = JSON.parse(response.headers.get('X-Audio-Results'));
      const blob = await response.blob();
      if (job !== controller) return;
      if (outputs.reduce((n, item) => n + item.bytes, 0) !== blob.size) throw new Error('Incomplete audio response.');
      Object.assign(original, source);
      let offset = 0;
      variants = outputs.map(item => {
        const chunk = blob.slice(offset, offset + item.bytes, mime[item.format]);
        offset += item.bytes;
        return { ...item, url: URL.createObjectURL(chunk) };
      });
      if (active === 'trim') updateInterval();
      showTrials(trials, source.layout);
      const playable = variants.find(item => player.canPlayType(mime[item.format]));
      choices(playable ?? variants[0] ?? original);
      if (trials.every(t => t.reason === 'Unavailable')) {
        status('Encoding failed. Check FFmpeg support for libmp3lame and AAC.', true);
      } else if (active === 'trim') {
        status(variants[0].exact ? 'Trimmed without re-encoding. Selected samples match the original.'
          : 'Re-encoded as MP3 at ' + variants[0].streamKbps + ' kbps. Compare the sound before downloading.');
      } else if (active === 'archive') {
        status('MP3 restored and verified.');
      } else if (active === 'frames') {
        const result = variants[0];
        if (!result) {
          status('No smaller copy passed the frame and bitrate checks.');
        } else if (result.exact) {
          status('Audio frames, bitrate and decoded samples match.');
        } else {
          status('Original audio preserved. Playback adds ' + result.leading + ' samples at the start and '
            + result.trailing + ' at the end. Seeking may be less precise.');
        }
      } else if (active === 'smart') {
        status(variants.length ? 'Bitrate and decoded samples match the original.'
          : 'No smaller copy with the same bitrate and decoded samples was found.');
      } else if (active === 'clean' || (variants.length && variants.every(v => v.copy))) {
        const result = variants.length ? 'Decoded samples match the original.'
          : 'No smaller copy with identical decoded samples was found.';
        status(result + (trials.some(t => t.repack && t.reason === 'Unavailable')
          ? ' MP3 repacking unavailable. Check bun run audio:setup.' : ''));
      } else if (!variants.length) {
        status(trials.some(t => t.reason === 'Quality guard')
          ? 'Smaller copies failed the signal check. Keep the original or choose a manual setting.'
          : 'No smaller copy passed. Use Convert to export even if the file grows.');
      } else if (task === 'convert') {
        status('Converted to ' + formats[active] + '. Compare the result with the original before downloading.');
      } else {
        status(variants.some(v => v.bytes >= file.size) ? 'Converted for compatibility. No size reduction.'
          : 'Switch between versions to compare the same passage.');
      }
    } catch (error) {
      if (job === controller) status(error.message, true);
    } finally {
      if (job === controller) busy(null);
    }
  };

  $('preview-trim').onclick = () => {
    const range = interval();
    if (!range) return;
    if (player.src !== original.url) choices(original);
    previewEnd = range.end;
    player.currentTime = range.start;
    player.play().catch(() => status('This browser cannot preview the selection.', true));
    checkPreviewEnd();
  };
  $('compress').onclick = $('convert').onclick = $('trim').onclick = event => {
    const selected = event.currentTarget.id.slice('audio-'.length);
    if (selected === task || job) return;
    player.pause();
    task = selected;
    controls();
  };
  $('by-bitrate').onclick = $('by-quality').onclick = event => {
    const target = targets[method()];
    const byQuality = event.currentTarget === $('by-quality');
    if (target.byQuality === byQuality) return;
    target.byQuality = byQuality;
    controls();
  };
  $('settings').oninput = event => {
    if (event.target === from || event.target === to) player.pause();
    if (event.target === format) pickedFormat = true;
    if (event.target === $('quality')) targets[method()].quality = Number(event.target.value);
    if (event.target === $('rate')) updateMp3Rates();
    controls();
  };
  $('cancel').onclick = () => { stop(); status('Processing canceled.'); };
  $('drop').onclick = $('replace').onclick = () => $('file').click();
  $('file').onchange = () => { if ($('file').files.length) select($('file').files[0]); };
  dialog.ondragover = event => {
    event.preventDefault();
    if (!job) dialog.classList.add('over');
  };
  dialog.ondragleave = () => dialog.classList.remove('over');
  dialog.ondrop = event => {
    event.preventDefault();
    dialog.classList.remove('over');
    if (!job && event.dataTransfer.files.length) select(event.dataTransfer.files[0]);
  };
  $('tools').onclick = () => {
    projectPlayer.pause();
    dialog.showModal();
  };
  $('current').onclick = async () => {
    $('tools').click();
    const { name, url } = current();
    const controller = new AbortController();
    busy(controller);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error('Could not load the project sound.');
      const blob = await response.blob();
      if (job === controller) select(new File([blob], name, { type: blob.type }));
    } catch (error) {
      if (job === controller) { busy(null); status(error.message, true); }
    }
  };
  $('close').onclick = () => dialog.close();
  dialog.onclose = () => {
    select();
    task = 'compress';
    pickedFormat = false;
    format.value = 'mp3';
    controls();
  };
  updateMp3Rates();
  controls();
  return input => {
    $('tools').click();
    task = 'compress';
    mode.value = 'compatible';
    controls();
    select(input);
  };
}
