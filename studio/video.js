const size = bytes => (bytes / (bytes < 1024 ** 2 ? 1024 : 1024 ** 2))
  .toLocaleString('en-US', { maximumFractionDigits: 2 }) + (bytes < 1024 ** 2 ? ' KiB' : ' MiB');

export function setupVideo(audio, openAudio) {
  const $ = id => document.getElementById('video-' + id);
  const dialog = $('dialog');
  const player = dialog.querySelector('video');
  const preset = $('preset');
  const form = $('form');
  const download = $('download');
  const track = $('track');
  let task = 'compress';
  let file, original, result, worker, duration;

  function settings() {
    const number = id => $(id).value === '' ? undefined : Number($(id).value);
    const audio = $('audio').value;
    return {
      mode: $('mode').value, kbps: number('kbps'), mib: number('mib'), quality: number('quality'),
      codec: $('codec').value, resolution: number('resolution'), fps: number('fps'), keyInterval: number('key'),
      audio: Number(audio) || audio, mono: audio !== 'mute' && $('mono').checked,
      start: number('from'), end: number('to'),
    };
  }

  function updateControls() {
    const { mode, kbps, quality, audio, start = 0, end = duration } = settings();
    const manual = mode === 'constant' || mode === 'variable';
    $('rate').hidden = $('kbps').disabled = !manual;
    $('cap').hidden = $('mib').disabled = mode !== 'size';
    $('level').hidden = mode !== 'quality';
    $('quality-value').textContent = quality + '%';
    $('mono').disabled = audio === 'mute';
    const seconds = end - start;
    let hint = 'Auto adjusts bitrate for resolution, frame rate and source size.';
    if (manual && kbps > 0) {
      // A logarithmic scale keeps low bitrates easy to select.
      $('slider').value = 1000 * Math.log(kbps / 32) / Math.log(50000 / 32);
      $('slider').setAttribute('aria-valuetext', kbps + ' kbps');
    }
    if (manual) {
      hint = mode === 'constant' ? 'CBR aims for a steady data rate.' : 'VBR gives complex scenes more bits.';
      if (seconds > 0 && Number.isFinite(seconds) && kbps > 0) {
        hint += ' Estimated video only · ' + size(seconds * kbps * 1000 / 8);
      }
    } else if (mode === 'size') {
      hint = 'Includes audio and container overhead. Studio may retry twice to fit the limit.';
    } else if (mode === 'quality') {
      hint = 'Higher quality retains more detail. File size depends on the footage.';
    }
    $('hint').textContent = hint;
  }

  function status(text, error = false) {
    $('status').textContent = text;
    $('status').classList.toggle('error', error);
  }

  function preview(compressed = false, time = 0) {
    player.pause();
    player.hidden = false;
    const url = compressed ? result.url : original;
    const label = !compressed ? 'Original' : result.silent ? 'No audio' : 'Compressed';
    const bytes = compressed ? result.bytes : file.size;
    $('info').textContent = label + ' · ' + size(bytes);
    player.onloadedmetadata = () => {
      if (!compressed) {
        duration = player.duration;
        updateControls();
      }
      const length = Number.isFinite(player.duration) && player.duration > 0
        ? ' · ' + player.duration.toFixed(2) + ' s · ' + Math.round(bytes * 8 / player.duration / 1000).toLocaleString('en-US') + ' kbps total' : '';
      $('info').textContent = label + ' · ' + size(bytes) + ' · ' + player.videoWidth + ' × ' + player.videoHeight + length;
      if (time) player.currentTime = Math.min(time, player.duration);
    };
    player.onerror = () => { $('info').textContent = label + ' · Preview unavailable'; };
    player.src = url;
    $('compare').hidden = !result;
    $('compare').textContent = compressed ? 'Show original' : result?.silent ? 'Show silent video' : 'Show compressed';
  }

  function finish() {
    worker?.terminate();
    worker = undefined;
    $('progress').hidden = $('stop').hidden = true;
    $('start').hidden = false;
    $('change').disabled = $('settings').disabled = $('reset').disabled = false;
    for (const button of $('tasks').children) button.disabled = false;
    player.hidden = false;
  }

  function clearResult() {
    $('to-audio').hidden = true;
    $('to-audio').onclick = null;
    if (!track.hidden) {
      track.pause();
      track.removeAttribute('src');
      track.load();
      track.hidden = true;
    }
    if (result) URL.revokeObjectURL(result.url);
    result = undefined;
    download.removeAttribute('href');
    download.hidden = $('compare').hidden = true;
    status('');
  }

  function select(next) {
    finish();
    clearResult();
    player.onerror = player.onloadedmetadata = null;
    player.removeAttribute('src');
    player.load();
    if (original) URL.revokeObjectURL(original);
    file = next;
    duration = undefined;
    $('from').value = $('to').value = '';
    updateControls();
    original = file && URL.createObjectURL(file);
    $('file').value = '';
    $('drop').hidden = !!file;
    $('start').disabled = $('preview').hidden = !file;
    if (file) {
      $('name').textContent = file.name;
      preview();
    }
  }

  function fail(message) {
    finish();
    preview();
    status(message, true);
  }

  function complete(output) {
    finish();
    if (!output) {
      preview();
      status('No size reduction. Keep the original or try a lighter profile.');
      return;
    }
    const { data, format, preset, fps, codec, videoKbps, start = 0, extension = format } = output;
    const blob = new Blob([data], { type: output.mime ?? 'video/' + format });
    result = { url: URL.createObjectURL(blob), bytes: blob.size, start, silent: task === 'silent' };
    download.href = result.url;
    const suffix = { compress: '-compressed', silent: '-silent', extract: '-audio' }[task];
    download.download = file.name.replace(/\.[^.]+$/, '') + suffix + '.' + extension;
    download.textContent = 'Download ' + extension.toUpperCase();
    download.hidden = false;
    if (task === 'extract') {
      $('to-audio').hidden = blob.size > 64 * 1024 ** 2;
      $('to-audio').onclick = () => {
        track.pause();
        openAudio(new File([blob], download.download, { type: blob.type }));
      };
      player.hidden = true;
      track.src = result.url;
      track.hidden = false;
      $('info').textContent = 'Extracted audio · ' + codec.toUpperCase() + ' · ' + size(blob.size);
      status('Audio track copied without re-encoding.');
      return;
    }
    preview(true);
    if (task === 'silent') {
      status('Audio removed · ' + size(blob.size) + ' · Original video quality');
      return;
    }
    const saving = (1 - blob.size / file.size).toLocaleString('en-US', { style: 'percent', maximumFractionDigits: 1 });
    const rate = fps.toLocaleString('en-US', { maximumFractionDigits: 2 });
    status(`${size(file.size)} → ${size(blob.size)} · ${saving} smaller · ${preset} · ${rate} fps · ${codec.toUpperCase()} video · ${videoKbps.toLocaleString('en-US')} kbps avg`);
  }

  $('start').onclick = () => {
    if (task === 'compress' && !form.checkValidity()) {
      $('more').open = true;
      form.reportValidity();
      return;
    }
    const options = settings();
    clearResult();
    // Release the preview decoder before starting WebCodecs on resource-constrained devices.
    player.onerror = player.onloadedmetadata = null;
    player.removeAttribute('src');
    player.load();
    player.hidden = $('start').hidden = $('change').disabled = $('settings').disabled = $('reset').disabled = true;
    for (const button of $('tasks').children) button.disabled = true;
    $('info').textContent = 'Original · ' + size(file.size);
    $('progress').removeAttribute('value');
    $('stop').hidden = $('progress').hidden = false;
    status('Reading video…');
    try {
      const job = new Worker(new URL('./video.worker.js', import.meta.url), { type: 'module' });
      worker = job;
      job.onerror = () => {
        if (worker === job) fail('Could not start video compression. Check browser support for WebCodecs.');
      };
      job.onmessage = ({ data }) => {
        if (worker !== job) return;
        if (data.error) return fail(data.error);
        if ('result' in data) return complete(data.result);
        const { progress, plan } = data;
        $('progress').value = progress;
        if (!plan) return status(progress + '% · Copying ' + (task === 'extract' ? 'audio' : 'video') + ' track');
        const target = plan.bitrate ? ' · ' + Math.round(plan.bitrate / 1000) + ' kbps target' : '';
        const retry = plan.pass > 1 ? ' · Attempt ' + plan.pass : '';
        status(progress + '% · ' + plan.codec.toUpperCase() + ' · ' + plan.preset + ' · ' + plan.width + ' × ' + plan.height + target + retry);
      };
      job.postMessage({ file, preset: preset.value, options, task });
    } catch (error) {
      fail(error.message);
    }
  };
  $('stop').onclick = () => {
    finish();
    preview();
    status('Compression canceled.');
  };
  $('compare').onclick = () => {
    const compressed = player.src === original;
    preview(compressed, Math.max(0, player.currentTime + (compressed ? -result.start : result.start)));
  };
  function changed() {
    const showingResult = result && player.src === result.url;
    clearResult();
    if (showingResult) preview();
    updateControls();
  }
  form.oninput = event => {
    if (event.target === $('slider')) $('kbps').value = Math.round(32 * (50000 / 32) ** ($('slider').value / 1000));
    changed();
  };
  $('reset').onclick = () => {
    form.reset();
    changed();
  };
  for (const button of $('tasks').children) {
    button.onclick = () => {
      if (worker || task === button.dataset.task) return;
      task = button.dataset.task;
      for (const item of $('tasks').children) item.setAttribute('aria-pressed', String(item === button));
      clearResult();
      if (file) preview();
      form.hidden = $('reset').hidden = task !== 'compress';
      $('track-help').hidden = task === 'compress';
      $('track-help').textContent = task === 'extract'
        ? 'Save the full main audio track as a separate file. Studio copies the original audio without re-encoding.'
        : 'Save the full video without sound. Studio copies the original frames without re-encoding.';
      $('start').textContent = { compress: 'Compress', extract: 'Export audio', silent: 'Export silent video' }[task];
    };
  }
  updateControls();
  $('drop').onclick = $('change').onclick = () => $('file').click();
  $('file').onchange = () => { if ($('file').files.length) select($('file').files[0]); };
  dialog.ondragover = event => {
    event.preventDefault();
    if (!worker) dialog.classList.add('over');
  };
  dialog.ondragleave = () => dialog.classList.remove('over');
  dialog.ondrop = event => {
    event.preventDefault();
    dialog.classList.remove('over');
    if (!worker && event.dataTransfer.files.length) select(event.dataTransfer.files[0]);
  };
  document.getElementById('video').onclick = () => {
    audio.pause();
    dialog.showModal();
  };
  $('close').onclick = () => dialog.close();
  dialog.onclose = () => select();
}
