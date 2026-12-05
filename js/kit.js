// Default kit: synthesised drums and tones so the app plays on first open.
const SR = 44100;

function render(seconds, build, channels = 1) {
  const ctx = new OfflineAudioContext(channels, Math.ceil(SR * seconds), SR);
  build(ctx, ctx.destination);
  return ctx.startRendering();
}

function noise(ctx, seconds) {
  const b = ctx.createBuffer(1, Math.ceil(SR * seconds), SR);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = ctx.createBufferSource();
  s.buffer = b;
  return s;
}

function env(ctx, out, attack, decay, peak = 1, t0 = 0) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + Math.max(attack, 0.001));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  g.connect(out);
  return g;
}

function filt(ctx, type, freq, q = 0.7) {
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  return f;
}

function sat(ctx, amount) {
  const ws = ctx.createWaveShaper();
  const n = 1024, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; curve[i] = Math.tanh(x * amount) / Math.tanh(amount); }
  ws.curve = curve;
  return ws;
}

const midi = n => 440 * Math.pow(2, (n - 69) / 12);

const SOUNDS = [
  { name: 'Kick', len: 0.7, build: (c, o) => {
    const s = sat(c, 2.2); s.connect(o);
    const g = env(c, s, 0.002, 0.6, 1);
    const osc = c.createOscillator();
    osc.frequency.setValueAtTime(160, 0);
    osc.frequency.exponentialRampToValueAtTime(48, 0.11);
    osc.connect(g); osc.start(0); osc.stop(0.7);
    const n = noise(c, 0.02), ng = env(c, o, 0.001, 0.015, 0.4); const hp = filt(c, 'highpass', 2000);
    n.connect(hp); hp.connect(ng); n.start(0);
  }},
  { name: 'Snare', len: 0.35, build: (c, o) => {
    const n = noise(c, 0.35), hp = filt(c, 'highpass', 1400), g = env(c, o, 0.001, 0.22, 0.8);
    n.connect(hp); hp.connect(g); n.start(0);
    const t = c.createOscillator(); t.type = 'triangle';
    t.frequency.setValueAtTime(230, 0); t.frequency.exponentialRampToValueAtTime(170, 0.08);
    const tg = env(c, o, 0.001, 0.1, 0.7); t.connect(tg); t.start(0); t.stop(0.3);
  }},
  { name: 'Clap', len: 0.45, build: (c, o) => {
    const bp = filt(c, 'bandpass', 1300, 1.2); bp.connect(o);
    [0, 0.011, 0.023].forEach(t0 => {
      const n = noise(c, 0.02), g = env(c, bp, 0.001, 0.012, 1.3, t0); n.connect(g); n.start(t0);
    });
    const n = noise(c, 0.4), g = env(c, bp, 0.002, 0.25, 1.1, 0.03); n.connect(g); n.start(0.03);
  }},
  { name: 'Closed hat', len: 0.12, build: (c, o) => {
    const n = noise(c, 0.12), hp = filt(c, 'highpass', 7500), g = env(c, o, 0.001, 0.05, 0.6);
    n.connect(hp); hp.connect(g); n.start(0);
  }},
  { name: 'Open hat', len: 0.5, build: (c, o) => {
    const n = noise(c, 0.5), hp = filt(c, 'highpass', 6500), g = env(c, o, 0.001, 0.4, 0.5);
    n.connect(hp); hp.connect(g); n.start(0);
  }},
  { name: 'Rim', len: 0.12, build: (c, o) => {
    const bp = filt(c, 'bandpass', 1800, 3); bp.connect(o);
    const g = env(c, bp, 0.001, 0.04, 1.5);
    const osc = c.createOscillator(); osc.type = 'square'; osc.frequency.value = 1750;
    osc.connect(g); osc.start(0); osc.stop(0.1);
  }},
  { name: 'Low tom', len: 0.6, build: (c, o) => {
    const g = env(c, o, 0.002, 0.5, 0.9); const osc = c.createOscillator();
    osc.frequency.setValueAtTime(130, 0); osc.frequency.exponentialRampToValueAtTime(80, 0.3);
    osc.connect(g); osc.start(0); osc.stop(0.6);
  }},
  { name: 'High tom', len: 0.45, build: (c, o) => {
    const g = env(c, o, 0.002, 0.38, 0.9); const osc = c.createOscillator();
    osc.frequency.setValueAtTime(220, 0); osc.frequency.exponentialRampToValueAtTime(150, 0.25);
    osc.connect(g); osc.start(0); osc.stop(0.45);
  }},
  { name: 'Shaker', len: 0.15, build: (c, o) => {
    const n = noise(c, 0.15), bp = filt(c, 'bandpass', 6500, 1), g = env(c, o, 0.02, 0.08, 0.6);
    n.connect(bp); bp.connect(g); n.start(0);
  }},
  { name: 'Cowbell', len: 0.4, build: (c, o) => {
    const bp = filt(c, 'bandpass', 900, 1.5); bp.connect(o);
    const g = env(c, bp, 0.001, 0.32, 0.6);
    [545, 815].forEach(f => { const osc = c.createOscillator(); osc.type = 'square'; osc.frequency.value = f; osc.connect(g); osc.start(0); osc.stop(0.4); });
  }},
  { name: '808 bass', len: 1.4, keys: true, build: (c, o) => {
    const s = sat(c, 1.8); s.connect(o);
    const g = env(c, s, 0.003, 1.3, 0.9);
    const osc = c.createOscillator();
    osc.frequency.setValueAtTime(midi(36) * 1.5, 0); osc.frequency.exponentialRampToValueAtTime(midi(36), 0.05);
    osc.connect(g); osc.start(0); osc.stop(1.4);
  }},
  { name: 'Pluck bass', len: 0.6, keys: true, build: (c, o) => {
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 4;
    lp.frequency.setValueAtTime(2200, 0); lp.frequency.exponentialRampToValueAtTime(180, 0.3);
    lp.connect(o);
    const g = env(c, lp, 0.002, 0.5, 0.7);
    const osc = c.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = midi(36);
    osc.connect(g); osc.start(0); osc.stop(0.6);
  }},
  { name: 'Chord', len: 0.9, keys: true, channels: 2, build: (c, o) => {
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 2;
    lp.frequency.setValueAtTime(3200, 0); lp.frequency.exponentialRampToValueAtTime(500, 0.6);
    lp.connect(o);
    const g = env(c, lp, 0.004, 0.8, 0.22);
    [60, 63, 67, 70].forEach((n, i) => {
      [-7, 7].forEach(det => {
        const osc = c.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = midi(n); osc.detune.value = det + i;
        osc.connect(g); osc.start(0); osc.stop(0.9);
      });
    });
  }},
  { name: 'Pling', len: 0.6, keys: true, build: (c, o) => {
    const g = env(c, o, 0.001, 0.5, 0.45);
    const osc = c.createOscillator(); osc.type = 'triangle'; osc.frequency.value = midi(72);
    const m = c.createOscillator(); m.frequency.value = midi(72) * 2; const mg = c.createGain();
    mg.gain.setValueAtTime(600, 0); mg.gain.exponentialRampToValueAtTime(1, 0.3);
    m.connect(mg); mg.connect(osc.frequency);
    osc.connect(g); osc.start(0); m.start(0); osc.stop(0.6); m.stop(0.6);
  }},
  { name: 'Pad', len: 2.6, keys: true, channels: 2, build: (c, o) => {
    const lp = filt(c, 'lowpass', 1400); lp.connect(o);
    const g = c.createGain(); g.connect(lp);
    g.gain.setValueAtTime(0.0001, 0); g.gain.linearRampToValueAtTime(0.13, 0.6); g.gain.setValueAtTime(0.13, 1.6); g.gain.linearRampToValueAtTime(0.0001, 2.6);
    [48, 55, 63, 70].forEach(n => [-9, 0, 9].forEach(det => {
      const osc = c.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = midi(n); osc.detune.value = det;
      osc.connect(g); osc.start(0); osc.stop(2.6);
    }));
  }},
];

export const KIT_SIZE = SOUNDS.length;
// names used before the UI switched to English, for migrating saved projects
export const KIT_NAMES_HU = ['Lábdob', 'Pergő', 'Taps', 'Zárt cin', 'Nyitott cin', 'Perem', 'Mély tam', 'Magas tam', 'Shaker', 'Kolomp', '808 basszus', 'Pengetett b.', 'Akkord', 'Pling', 'Pad'];

export async function buildKit() {
  return Promise.all(SOUNDS.map(async s => ({
    name: s.name,
    keys: !!s.keys,
    buffer: await render(s.len, s.build, s.channels || 1),
  })));
}

// Demo beat, 92 BPM, boom-bap
export function demoPattern() {
  const g = Array.from({ length: 16 }, () => new Array(16).fill(0));
  const n = Array.from({ length: 16 }, () => new Array(16).fill(0));
  [0, 7, 10].forEach(s => g[0][s] = 1);
  [4, 12].forEach(s => g[1][s] = 1);
  [0, 2, 4, 6, 8, 10, 12].forEach(s => g[3][s] = s % 4 === 0 ? 1 : 0.6);
  g[4][14] = 0.8;
  g[8][15] = 0.6;
  [[0, 0], [10, 3], [13, -2]].forEach(([s, note]) => { g[10][s] = 1; n[10][s] = note; });
  return { grid: g, notes: n };
}
