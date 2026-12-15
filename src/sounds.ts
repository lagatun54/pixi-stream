import { DOMAdapter, Loader } from 'pixi.js';
import { soundIds } from 'virtual:game-assets';
import { sounds } from './gameAssets';
import { trackAddressableLoad } from './addressablesPanel';

const names: Record<string, string> = {
  'sounds/jump': 'Jump', 'sounds/coin': 'Coin', 'sounds/win': 'Level complete',
};
const types = { flac: 'audio/flac', mp3: 'audio/mpeg', wav: 'audio/wav' };
type Format = keyof typeof types;
const format = (url: string) => url.split('.').pop()!.toLowerCase() as Format;

interface LoadedSound {
  buffer: AudioBuffer;
  format: Format;
  fileBytes: number;
}

function createSoundLoader(context: AudioContext) {
  const loader = new Loader();
  loader.parsers.push({
    id: 'game-audio',
    test: url => Object.hasOwn(types, format(url)),
    async load(url): Promise<LoadedSound> {
      const response = await DOMAdapter.get().fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.arrayBuffer();
      const fileBytes = data.byteLength;
      const buffer = await context.decodeAudioData(data);
      return { buffer, format: format(url), fileBytes };
    },
  });
  return loader;
}

async function loadSound(loader: Loader, probe: HTMLAudioElement, urls: string[]) {
  for (const url of urls) {
    if (!probe.canPlayType(types[format(url)])) continue;
    try {
      return await trackAddressableLoad(url, () => loader.load<LoadedSound>(url), sound => sound.fileBytes);
    } catch (error) {
      console.warn('Could not load the sound', url, error);
    }
  }
  throw new Error('No sound variant could be decoded');
}

export async function preloadSounds(onProgress: (count: number) => void) {
  const missing = soundIds.filter(id => !sounds.has(id));
  if (missing.length) throw new Error(`Missing sounds (${missing.join(', ')})`);
  const ready = new Map<string, LoadedSound>();
  if (!sounds.size) return { context: undefined, ready };
  if (!window.AudioContext) throw new Error('Audio is unavailable in this browser');

  const context = new AudioContext();
  const loader = createSoundLoader(context);
  const probe = new Audio();
  const entries = [...sounds];
  const results = await Promise.allSettled(entries.map(async ([id, urls]) => {
    ready.set(id, await loadSound(loader, probe, urls));
    onProgress(ready.size);
  }));
  const failures = entries.filter((_, index) => results[index].status === 'rejected');
  if (failures.length) {
    void context.close().catch(console.warn);
    throw new Error(`Could not load sounds (${failures.map(([id]) => names[id] ?? id).join(', ')})`);
  }
  return { context, ready };
}

export function setupSounds(container: HTMLElement, message: HTMLElement,
  { context, ready }: Awaited<ReturnType<typeof preloadSounds>>) {
  const select = document.createElement('select');
  select.setAttribute('aria-label', 'Sound effect');
  for (const id of [...ready.keys()].sort()) select.add(new Option(names[id] ?? id, id));
  select.disabled = !ready.size;
  const preview = document.createElement('button');
  preview.textContent = '▶ Play';
  preview.disabled = !ready.size;
  const mute = document.createElement('button');
  mute.textContent = 'Sound on';
  mute.setAttribute('aria-pressed', 'true');
  mute.disabled = !ready.size;
  const status = document.createElement('span');
  status.className = 'sound-status';
  status.setAttribute('role', 'status');
  status.textContent = ready.size ? 'All sounds ready' : 'No sounds available';
  const row = document.createElement('div');
  row.className = 'sound-control';
  row.append(select, preview, mute, status);
  container.append(row);

  const output = context?.createGain();
  if (context && output) output.connect(context.destination);
  let muted = false;

  function enable() {
    if (!muted && context?.state === 'suspended') void context.resume().catch(console.warn);
  }
  window.addEventListener('pointerdown', enable);
  window.addEventListener('keydown', enable);

  function play(id: string, manual = false) {
    const sound = ready.get(id);
    if (!sound || muted || !context || !output) return;
    try {
      const voice = context.createBufferSource();
      voice.buffer = sound.buffer;
      voice.connect(output);
      voice.start();
      if (manual) message.textContent = (names[id] ?? id) + ' · ' + sound.format.toUpperCase();
    } catch (error) {
      if (manual) message.textContent = 'Could not play the sound.';
      console.warn(id, error);
    }
  }

  preview.onclick = () => { enable(); play(select.value, true); };
  mute.onclick = () => {
    muted = !muted;
    mute.textContent = muted ? 'Sound off' : 'Sound on';
    mute.setAttribute('aria-pressed', String(!muted));
    if (!muted) enable();
    if (output) output.gain.value = muted ? 0 : 1;
    preview.disabled = muted;
  };
  return play;
}
