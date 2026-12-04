// Export: mix WAV, sávonkénti WAV (ZIP-ben), MIDI.
import { buildChain, playPad, stopVoice, stepOffset, encodeWav } from './audio.js';

const SR = 44100;

export function patternHasNotes(p) {
  return p.grid.some(row => row.some(v => v > 0));
}

// Lejátszási sorrend: lánc módban a nem üres patternek az aktuálistól kezdve, egyébként az aktuális ismételve.
export function playOrder(state, cycles) {
  const order = [];
  if (state.chain) {
    const used = state.patterns.map((p, i) => patternHasNotes(p) ? i : -1).filter(i => i >= 0);
    if (!used.length) used.push(state.pattern);
    let k = Math.max(0, used.indexOf(state.pattern));
    for (let c = 0; c < cycles; c++) { order.push(used[k % used.length]); k++; }
  } else {
    for (let c = 0; c < cycles; c++) order.push(state.pattern);
  }
  return order;
}

async function render(state, buffers, cycles, onlyPad = -1) {
  const sd = 60 / state.bpm / 4;
  const order = playOrder(state, cycles);
  const len = order.length * 16 * sd + 2.5;
  const ctx = new OfflineAudioContext(2, Math.ceil(len * SR), SR);
  const fx = buildChain(ctx, state.fx, state.bpm);
  const last = new Array(16).fill(null);
  order.forEach((pi, c) => {
    const pat = state.patterns[pi];
    for (let s = 0; s < 16; s++) {
      const t = 0.02 + c * 16 * sd + stepOffset(s, sd, state.swing);
      for (let p = 0; p < 16; p++) {
        if (onlyPad >= 0 && p !== onlyPad) continue;
        const v = pat.grid[p][s];
        const pad = state.pads[p];
        if (!v || !pad.buf || !buffers.get(pad.buf)) continue;
        if (pad.mono && last[p]) stopVoice(ctx, last[p], t);
        last[p] = playPad(ctx, fx.input, pad, buffers.get(pad.buf), t, v, pat.notes[p][s]);
      }
    }
  });
  return ctx.startRendering();
}

export async function exportMix(state, buffers, cycles) {
  return encodeWav(await render(state, buffers, cycles));
}

export async function exportStems(state, buffers, cycles) {
  const files = [];
  const used = new Set();
  playOrder(state, cycles).forEach(pi => state.patterns[pi].grid.forEach((row, p) => { if (row.some(v => v > 0)) used.add(p); }));
  for (const p of [...used].sort((a, b) => a - b)) {
    const pad = state.pads[p];
    if (!pad.buf) continue;
    const wav = await render(state, buffers, cycles, p);
    const name = `${String(p + 1).padStart(2, '0')}-${safe(pad.name)}.wav`;
    files.push({ name, data: new Uint8Array(await encodeWav(wav).arrayBuffer()) });
  }
  return zip(files);
}

function safe(s) {
  return (s || 'pad').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 24);
}

// --- Minimális ZIP (tömörítés nélkül) ---
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(d) { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC_TABLE[(c ^ d[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function zip(files) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
    h.setUint32(14, crc, true); h.setUint32(18, size, true); h.setUint32(22, size, true); h.setUint16(26, name.length, true);
    parts.push(h, name, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint32(16, crc, true); c.setUint32(20, size, true); c.setUint32(24, size, true); c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    central.push(c, name);
    offset += 30 + name.length + size;
  }
  const cSize = central.reduce((a, p) => a + p.byteLength, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, cSize, true); e.setUint32(16, offset, true);
  return new Blob([...parts, ...central, e], { type: 'application/zip' });
}

// --- MIDI (type 1, sávonként egy pad) ---
export function exportMidi(state, cycles) {
  const PPQ = 96, STEP = PPQ / 4;
  const order = playOrder(state, cycles);
  const vlq = n => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
  const str = s => [...new TextEncoder().encode(s)];
  const tracks = [];
  const tempo = Math.round(60000000 / state.bpm);
  tracks.push([0, 0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255,
    0, 0xff, 0x58, 4, 4, 2, 24, 8, 0, 0xff, 0x2f, 0]);
  state.pads.forEach((pad, p) => {
    const events = [];
    order.forEach((pi, c) => {
      const pat = state.patterns[pi];
      for (let s = 0; s < 16; s++) {
        const v = pat.grid[p][s];
        if (!v) continue;
        const note = Math.max(0, Math.min(127, (pad.keys ? 60 : 36 + p) + pat.notes[p][s] + (pad.keys ? pad.pitch : 0)));
        const tick = (c * 16 + s) * STEP;
        events.push([tick, 0x90, note, Math.round(Math.min(1, v) * 120)]);
        events.push([tick + STEP - 1, 0x80, note, 0]);
      }
    });
    if (!events.length) return;
    events.sort((a, b) => a[0] - b[0] || (a[1] === 0x80 ? -1 : 1));
    const name = str(pad.name || `Pad ${p + 1}`);
    const data = [0, 0xff, 0x03, ...vlq(name.length), ...name];
    let last = 0;
    for (const [t, st, n, v] of events) { data.push(...vlq(t - last), st, n, v); last = t; }
    data.push(0, 0xff, 0x2f, 0);
    tracks.push(data);
  });
  const out = [...str('MThd'), 0, 0, 0, 6, 0, 1, 0, tracks.length, 0, PPQ];
  for (const t of tracks) {
    out.push(...str('MTrk'), (t.length >>> 24) & 255, (t.length >>> 16) & 255, (t.length >>> 8) & 255, t.length & 255, ...t);
  }
  return new Blob([new Uint8Array(out)], { type: 'audio/midi' });
}
