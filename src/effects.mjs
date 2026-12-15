export const rate = 48000;
const tau = 2 * Math.PI;
const sine = cycles => Math.sin(tau * cycles);
const note = midi => 440 * 2 ** ((midi - 69) / 12);
const attack = t => Math.min(1, t / .004);

// An upward glide with a short, rounded attack and a softer second harmonic.
function jump(t) {
  const phase = 225 * t + 1250 * t ** 2 - 460 * t ** 3;
  return attack(t) * Math.exp(-10 * t) * (sine(phase) + .23 * sine(phase * 2) + .1 * sine(phase * 3));
}

// Slightly inharmonic bell partials decay faster than the fundamental.
function bell(t, pitch) {
  if (t <= 0) return 0;
  const phase = note(pitch) * t;
  return attack(t) * (sine(phase) * Math.exp(-8 * t) +
    .35 * sine(phase * 2.013) * Math.exp(-18 * t) + .2 * sine(phase * 3.94) * Math.exp(-28 * t));
}

function win(t) {
  const lead = [74, 78, 81, 88, 86].reduce((sum, pitch, i) => sum + bell(t - i * .112, pitch), 0);
  const u = t - .448;
  if (u < 0) return lead;
  const chord = [50, 57, 66, 71].reduce((sum, pitch) => sum + sine(note(pitch) * u), 0);
  return lead + .26 * chord * attack(u) * Math.exp(-4.7 * u);
}

const effects = {
  'sounds/jump': [.235, jump],
  'sounds/coin': [.485, t => .75 * (bell(t, 83) + bell(t - .063, 90))],
  'sounds/win': [1.32, win],
};

export const effectIds = Object.keys(effects);

// The WAV writer and the Web Audio player use the same quantized samples.
export function renderEffect(id) {
  const [duration, signal] = effects[id];
  const samples = new Int16Array(Math.round(rate * duration));
  for (let i = 0; i < samples.length; i++) {
    const fade = Math.min(1, (samples.length - 1 - i) / (.04 * rate));
    samples[i] = Math.round(12500 * signal(i / rate) * fade);
  }
  return samples;
}
