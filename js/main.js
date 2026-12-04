import { engine, initAudio, playPad, stopVoice, click, Scheduler, Recorder, autoTrim, detectOnsets, activeVoices } from './audio.js';
import { buildKit, demoPattern, KIT_SIZE } from './kit.js';
import { kvGet, kvSet, bufPut, bufGet, bufKeys, bufDel } from './store.js';
import { exportMix, exportStems, exportMidi, patternHasNotes } from './export.js';

const $ = id => document.getElementById(id);
const capture = (el, e) => { try { el.setPointerCapture(e.pointerId); } catch (err) { /* nincs aktív mutató */ } };
const PAD_KEYS = '1234qwerasdfzxcv';
const ROW_COLORS = ['var(--c0)', 'var(--c1)', 'var(--c2)', 'var(--c3)'];
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const PAT_NAMES = ['A', 'B', 'C', 'D'];
const VEL_NORMAL = 0.8, VEL_ACCENT = 1;

// ---------- állapot ----------
let state = null;
const buffers = new Map();
let sel = 0;
let undoStack = [], redoStack = [], lastSnap = '';
const voices = new Array(16).fill(null);
const future = new Map();
const skip = new Map();
let playing = false, liveRec = false, queuedPattern = null, firstLoop = true;
let stutter = null, tapeStop = false, lastVisualStep = 0, shownPattern = -1;
let recorder = null, recSource = null, recCount = 0;

const defaultPad = (name = '', buf = null) => ({
  name, buf, start: 0, end: 1, pitch: 0, gain: 0.9, pan: 0, release: 0.1,
  reverse: false, gate: false, mono: true, keys: false,
});
const emptyGrid = () => Array.from({ length: 16 }, () => new Array(16).fill(0));
const emptyPattern = () => ({ grid: emptyGrid(), notes: emptyGrid() });
const defaultFx = () => ({ filter: 0, delay: 0, delayTime: 0.75, reverb: 0.12, drive: 0, crush: 0, master: 0.9 });

async function kitBuffers() {
  const kit = await buildKit();
  kit.forEach((k, i) => buffers.set(`kit-${i}`, k.buffer));
  return kit;
}

async function newProject() {
  const kit = await kitBuffers();
  const pads = [];
  for (let i = 0; i < 16; i++) {
    const k = kit[i];
    pads.push(k ? Object.assign(defaultPad(k.name, `kit-${i}`), { keys: k.keys }) : defaultPad(''));
  }
  const patterns = [demoPattern(), emptyPattern(), emptyPattern(), emptyPattern()];
  return { v: 1, bpm: 92, swing: 54, pattern: 0, chain: false, metro: false, pads, patterns, fx: defaultFx() };
}

function toAudioBuffer(stored) {
  const b = new AudioBuffer({ length: stored.channels[0].length, numberOfChannels: stored.channels.length, sampleRate: stored.sampleRate });
  stored.channels.forEach((d, c) => b.copyToChannel(d, c));
  return b;
}

async function load() {
  let saved = null;
  try { saved = await kvGet('project'); } catch (e) { /* nincs tároló */ }
  if (saved && saved.v === 1) {
    state = saved;
    let kitLoaded = false;
    for (const id of new Set(state.pads.map(p => p.buf).filter(Boolean))) {
      if (id.startsWith('kit-')) {
        if (!kitLoaded) { await kitBuffers(); kitLoaded = true; }
        continue;
      }
      const stored = await bufGet(id).catch(() => null);
      if (stored) buffers.set(id, toAudioBuffer(stored));
    }
    // hivatkozás nélküli felvételek törlése
    const used = new Set(state.pads.map(p => p.buf));
    for (const id of await bufKeys().catch(() => [])) if (!used.has(id)) bufDel(id);
  } else {
    state = await newProject();
  }
  lastSnap = snap();
}

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => kvSet('project', state).catch(() => {}), 400);
}

const snap = () => JSON.stringify(state);

function commit() {
  const s = snap();
  if (s === lastSnap) return;
  undoStack.push(lastSnap);
  if (undoStack.length > 80) undoStack.shift();
  redoStack = [];
  lastSnap = s;
  scheduleSave();
  updateUndoButtons();
}

function restore(s) {
  const pat = state.pattern;
  state = JSON.parse(s);
  if (playing) state.pattern = pat;
  lastSnap = snap();
  scheduleSave();
  applyFx();
  renderAll();
}
function undo() { if (!undoStack.length) return; redoStack.push(lastSnap); restore(undoStack.pop()); toast('Visszavonva'); }
function redo() { if (!redoStack.length) return; undoStack.push(lastSnap); restore(redoStack.pop()); }
function updateUndoButtons() { $('undoBtn').disabled = !undoStack.length; $('redoBtn').disabled = !redoStack.length; }

function addBuffer(buf) {
  const id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  buffers.set(id, buf);
  bufPut(id, buf).catch(() => toast('Nem sikerült menteni a hangot'));
  return id;
}

// ---------- hang ----------
function ensureAudio() {
  if (!engine.ctx) initAudio(state.fx, state.bpm);
  if (engine.ctx.state !== 'running') engine.ctx.resume();
  return engine.ctx;
}
function applyFx(tmp) { if (engine.fx) engine.fx.set(tmp || state.fx, state.bpm); }

const sched = new Scheduler(() => state, onStep);

function onStep(step, t) {
  const ctx = engine.ctx;
  if (step === 0) {
    if (!firstLoop) {
      if (queuedPattern !== null) { state.pattern = queuedPattern; queuedPattern = null; }
      else if (state.chain) {
        for (let k = 1; k <= 4; k++) {
          const n = (state.pattern + k) % 4;
          if (patternHasNotes(state.patterns[n])) { state.pattern = n; break; }
        }
      }
    }
    firstLoop = false;
  }
  const s = stutter ? stutter.base + (step % stutter.len) : step;
  if (state.metro && step % 4 === 0) click(ctx, t, step === 0);
  if (tapeStop) return { pat: state.pattern, step: s };
  const pat = state.patterns[state.pattern];
  for (let p = 0; p < 16; p++) {
    const v = pat.grid[p][s];
    if (!v) continue;
    const pad = state.pads[p], buf = buffers.get(pad.buf);
    if (!buf) continue;
    const key = p + ':' + s;
    if (skip.has(key)) {
      const until = skip.get(key);
      skip.delete(key);
      if (t <= until) continue;
    }
    if (pad.mono && voices[p]) stopVoice(ctx, voices[p], t);
    const src = playPad(ctx, engine.input, pad, buf, t, v, pat.notes[p][s]);
    voices[p] = src;
    future.set(key, { src, time: t });
    const delay = Math.max(0, (t - ctx.currentTime) * 1000);
    setTimeout(() => flashPad(p, pat.notes[p][s]), delay);
  }
  return { pat: state.pattern, step: s };
}

function startPlay() {
  ensureAudio();
  firstLoop = true;
  playing = true;
  sched.start();
  $('playBtn').classList.add('on');
}
function stopPlay() {
  playing = false;
  sched.stop();
  const ctx = engine.ctx;
  activeVoices.forEach(v => stopVoice(ctx, v));
  future.clear(); skip.clear();
  queuedPattern = null;
  if (liveRec) setLiveRec(false);
  $('playBtn').classList.remove('on');
  renderPatterns();
  markNow(-1);
}
function setLiveRec(on) {
  liveRec = on;
  $('recBtn').classList.toggle('on', on);
  if (on && !playing) startPlay();
}

function keysModeActive() { return state.pads[sel].keys && currentView === 'pads'; }

function hitPad(p, semis = 0) {
  const ctx = ensureAudio();
  const pad = state.pads[p];
  const buf = buffers.get(pad.buf);
  if (!buf || tapeStop) return;
  const now = ctx.currentTime;
  if (pad.mono && voices[p]) stopVoice(ctx, voices[p], now);
  voices[p] = playPad(ctx, engine.input, pad, buf, now, 1, semis);
  if (liveRec && playing) recordHit(p, semis, now);
}
function releasePad(p) {
  const pad = state.pads[p];
  if (pad.gate && voices[p]) { stopVoice(engine.ctx, voices[p]); voices[p] = null; }
}

function recordHit(p, semis, now) {
  const { step, time } = sched.nearestStep(now);
  const pat = state.patterns[state.pattern];
  pat.grid[p][step] = VEL_NORMAL;
  pat.notes[p][step] = semis;
  if (time > now + 0.001) {
    const key = p + ':' + step;
    const f = future.get(key);
    if (f && Math.abs(f.time - time) < 0.05 && f.time > now) stopVoice(engine.ctx, f.src, now);
    else skip.set(key, time + 0.2);
  }
  commit();
  renderSeq();
  renderPatterns();
}

// ---------- UI: segédek ----------
function toast(msg, ms = 1800) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms);
}
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const padColor = p => ROW_COLORS[Math.floor(p / 4)];
const noteName = semis => { const n = ((semis % 12) + 12) % 12; return NOTE_NAMES[n] + (3 + Math.floor(semis / 12)); };
const keySemis = k => (3 - Math.floor(k / 4)) * 4 + (k % 4);

function fitCanvas(cv) {
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  return { w, h, dpr };
}

const peakCache = new WeakMap();
function peaks(buf, n) {
  let m = peakCache.get(buf);
  if (!m) { m = new Map(); peakCache.set(buf, m); }
  if (m.has(n)) return m.get(n);
  const d = buf.getChannelData(0), out = new Float32Array(n), step = d.length / n;
  for (let i = 0; i < n; i++) {
    let mx = 0;
    const a = Math.floor(i * step), b = Math.min(d.length, Math.floor((i + 1) * step));
    for (let j = a; j < b; j += 4) { const v = Math.abs(d[j]); if (v > mx) mx = v; }
    out[i] = mx;
  }
  m.set(n, out);
  return out;
}

// ---------- UI: padek ----------
const padEls = [];
function buildPads() {
  const wrap = $('pads');
  for (let k = 0; k < 16; k++) {
    const b = document.createElement('button');
    b.className = 'pad';
    b.style.setProperty('--pc', padColor(k));
    b.innerHTML = `<canvas></canvas><span class="pkey">${PAD_KEYS[k].toUpperCase()}</span><span class="pname"></span>`;
    b.addEventListener('pointerdown', e => {
      e.preventDefault();
      capture(b, e);
      padDown(k);
    });
    const up = () => padUp(k);
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('contextmenu', e => e.preventDefault());
    wrap.appendChild(b);
    padEls.push(b);
  }
}
function padDown(k) {
  if (keysModeActive()) { hitPad(sel, keySemis(k)); flashEl(k); return; }
  if (sel !== k) { sel = k; renderPads(); renderEditor(); renderSeq(); }
  hitPad(k);
  flashEl(k);
}
function padUp(k) { releasePad(keysModeActive() ? sel : k); }

const flashTimers = [];
function flashEl(k) {
  const el = padEls[k];
  if (!el) return;
  el.classList.add('hit');
  clearTimeout(flashTimers[k]);
  flashTimers[k] = setTimeout(() => el.classList.remove('hit'), 110);
}
function flashPad(p, semis) {
  if (currentView !== 'pads') return;
  if (keysModeActive()) { if (p === sel) flashEl(PAD_KEYS.split('').findIndex((_, k) => keySemis(k) === semis)); }
  else flashEl(p);
}

function renderPads() {
  const km = keysModeActive();
  const base = state.pads[sel];
  padEls.forEach((el, k) => {
    const pad = state.pads[k];
    const empty = km ? !base.buf : !pad.buf;
    el.classList.toggle('empty', empty);
    el.classList.toggle('sel', km ? keySemis(k) === 0 : k === sel);
    el.style.setProperty('--pc', km ? padColor(sel) : padColor(k));
    el.querySelector('.pname').textContent = km ? noteName(keySemis(k) + base.pitch) : (pad.name || 'Üres');
    drawThumb(el.querySelector('canvas'), km ? null : pad);
  });
}
function drawThumb(cv, pad) {
  const { w, h } = fitCanvas(cv);
  const g = cv.getContext('2d');
  g.clearRect(0, 0, w, h);
  const buf = pad && buffers.get(pad.buf);
  if (!buf) return;
  const all = peaks(buf, 256);
  const a = Math.floor(pad.start * 256), b = Math.max(a + 1, Math.ceil(pad.end * 256));
  const seg = all.subarray(a, b);
  g.fillStyle = '#f1ebe3';
  const bw = w / seg.length;
  let mx = 0.001; seg.forEach(v => { if (v > mx) mx = v; });
  for (let i = 0; i < seg.length; i++) {
    const v = (pad.reverse ? seg[seg.length - 1 - i] : seg[i]) / mx;
    const bh = Math.max(1, v * h);
    g.fillRect(i * bw, (h - bh) / 2, Math.max(1, bw - 0.5), bh);
  }
}

// ---------- UI: szerkesztő ----------
function renderEditor() {
  const pad = state.pads[sel];
  $('edSwatch').style.background = padColor(sel);
  $('edName').value = pad.name;
  $('edName').placeholder = `Pad ${sel + 1}`;
  $('edPitch').value = pad.pitch; $('edPitchV').textContent = (pad.pitch > 0 ? '+' : '') + pad.pitch;
  $('edGain').value = pad.gain; $('edGainV').textContent = Math.round(pad.gain * 100) + '%';
  $('edPan').value = pad.pan; $('edPanV').textContent = pad.pan === 0 ? 'K' : (pad.pan < 0 ? 'B' : 'J') + Math.round(Math.abs(pad.pan) * 100);
  $('edRelease').value = pad.release; $('edReleaseV').textContent = Math.round(pad.release * 100) + '%';
  $('edReverse').classList.toggle('on', pad.reverse);
  $('edGate').classList.toggle('on', pad.gate);
  $('edMono').classList.toggle('on', pad.mono);
  $('edKeys').classList.toggle('on', pad.keys);
  $('waveEmpty').hidden = !!pad.buf;
  $('sliceBtn').disabled = !pad.buf;
  $('clearPadBtn').disabled = !pad.buf;
  drawWave();
}

function drawWave() {
  const cv = $('wave');
  const { w, h, dpr } = fitCanvas(cv);
  const g = cv.getContext('2d');
  g.clearRect(0, 0, w, h);
  const pad = state.pads[sel];
  const buf = buffers.get(pad.buf);
  if (!buf) return;
  const n = Math.min(1200, Math.floor(w / (2 * dpr)) * 2 || 200);
  const pk = peaks(buf, n);
  const bw = w / n;
  const x0 = pad.start * w, x1 = pad.end * w;
  for (let i = 0; i < n; i++) {
    const x = i * bw, inside = x >= x0 && x <= x1;
    g.fillStyle = inside ? '#f1ebe3' : '#4a423a';
    const bh = Math.max(1, pk[i] * h * 0.92);
    g.fillRect(x, (h - bh) / 2, Math.max(1, bw - 0.5), bh);
  }
  g.fillStyle = 'rgba(0,0,0,0.45)';
  g.fillRect(0, 0, x0, h); g.fillRect(x1, 0, w - x1, h);
  const col = getComputedStyle(document.documentElement).getPropertyValue(['--c0', '--c1', '--c2', '--c3'][Math.floor(sel / 4)]).trim();
  g.fillStyle = col;
  [x0, x1].forEach((x, i) => {
    g.fillRect(x - dpr, 0, 2 * dpr, h);
    const hw = 12 * dpr;
    g.fillRect(i ? x - hw : x, 0, hw, 14 * dpr);
  });
}

function bindEditor() {
  const pad = () => state.pads[sel];
  const slider = (id, key, fmt) => {
    $(id).addEventListener('input', e => { pad()[key] = parseFloat(e.target.value); renderEditor(); if (key === 'pitch') renderPads(); });
    $(id).addEventListener('change', () => { commit(); hitPad(sel); });
  };
  slider('edPitch', 'pitch'); slider('edGain', 'gain'); slider('edPan', 'pan'); slider('edRelease', 'release');
  const chip = (id, key, after) => $(id).addEventListener('click', () => {
    pad()[key] = !pad()[key]; commit(); renderEditor(); renderPads(); after && after();
  });
  chip('edReverse', 'reverse', () => hitPad(sel));
  chip('edGate', 'gate'); chip('edMono', 'mono');
  chip('edKeys', 'keys', () => toast(pad().keys ? 'Billentyűs mód: a 16 pad most hangmagasságokat játszik' : 'Billentyűs mód kikapcsolva'));
  $('edName').addEventListener('input', e => { pad().name = e.target.value; renderPads(); renderSeqLabels(); });
  $('edName').addEventListener('change', () => commit());
  $('edName').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
  $('edPreview').addEventListener('click', () => hitPad(sel));
  $('clearPadBtn').addEventListener('click', () => {
    state.pads[sel] = defaultPad(''); commit(); renderAll(); toast('Pad törölve (visszavonható)');
  });

  // hullámforma kezelők húzása
  const wrap = document.querySelector('.wave-wrap');
  let drag = null;
  wrap.addEventListener('pointerdown', e => {
    const p = pad();
    if (!p.buf) return;
    const r = wrap.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    drag = Math.abs(x - p.start) <= Math.abs(x - p.end) ? 'start' : 'end';
    capture(wrap, e);
    moveHandle(x);
  });
  const moveHandle = x => {
    const p = pad();
    x = Math.max(0, Math.min(1, x));
    if (drag === 'start') p.start = Math.min(x, p.end - 0.002);
    else p.end = Math.max(x, p.start + 0.002);
    drawWave();
  };
  wrap.addEventListener('pointermove', e => {
    if (!drag) return;
    const r = wrap.getBoundingClientRect();
    moveHandle((e.clientX - r.left) / r.width);
  });
  const end = () => { if (!drag) return; drag = null; commit(); renderPads(); hitPad(sel); };
  wrap.addEventListener('pointerup', end);
  wrap.addEventListener('pointercancel', end);

  // felvétel
  $('micBtn').addEventListener('click', () => toggleRecord('mic'));
  $('resampleBtn').addEventListener('click', () => toggleRecord('master'));
  $('fileIn').addEventListener('change', async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    ensureAudio();
    try {
      const buf = await engine.ctx.decodeAudioData(await f.arrayBuffer());
      assignBuffer(buf, f.name.replace(/\.[^.]+$/, '').slice(0, 16), [0, 1]);
    } catch (err) { toast('Ezt a fájlt nem tudom beolvasni'); }
  });

  // szeletelés
  $('sliceBtn').addEventListener('click', () => { $('sliceSheet').hidden = false; });
  $('sliceCancel').addEventListener('click', () => { $('sliceSheet').hidden = true; });
  $('sliceGo').addEventListener('click', () => { $('sliceSheet').hidden = true; slicePad(); });
}

async function toggleRecord(source) {
  ensureAudio();
  if (recorder) {
    if (recSource !== source) return;
    const btn = source === 'mic' ? $('micBtn') : $('resampleBtn');
    btn.classList.remove('on');
    const r = recorder; recorder = null; recSource = null;
    const buf = await r.stop();
    if (!buf || buf.duration < 0.03) { toast('Nem lett hang a felvételen'); return; }
    const trim = autoTrim(buf, source === 'mic' ? 0.02 : 0.004);
    assignBuffer(buf, (source === 'mic' ? 'Felvétel ' : 'Resample ') + (++recCount), trim);
    return;
  }
  try {
    recorder = new Recorder();
    recSource = source;
    await recorder.start(source);
    const btn = source === 'mic' ? $('micBtn') : $('resampleBtn');
    btn.classList.add('on', 'rec-btn');
    toast(source === 'mic' ? 'Felvétel… koppints újra a leállításhoz' : 'A kimenet felvétele… koppints újra a leállításhoz');
  } catch (err) {
    recorder = null; recSource = null;
    toast(source === 'mic' ? 'A mikrofon nem érhető el' : 'A resample nem indult el');
  }
}

function assignBuffer(buf, name, [start, end]) {
  const id = addBuffer(buf);
  const old = state.pads[sel];
  state.pads[sel] = Object.assign(defaultPad(name, id), { start, end, mono: old.mono });
  commit();
  renderAll();
  hitPad(sel);
}

function slicePad() {
  const pad = state.pads[sel], buf = buffers.get(pad.buf);
  if (!buf) return;
  const count = parseInt($('sliceCount').value, 10);
  const maxSlices = Math.min(count, 16 - sel);
  let pts;
  if ($('sliceMode').value === 'auto') pts = detectOnsets(buf, pad.start, pad.end, maxSlices);
  else pts = Array.from({ length: maxSlices }, (_, k) => pad.start + (pad.end - pad.start) * k / maxSlices);
  const base = (pad.name || 'Szelet').slice(0, 12);
  pts.forEach((s, k) => {
    const e = k + 1 < pts.length ? pts[k + 1] : pad.end;
    state.pads[sel + k] = Object.assign(defaultPad(`${base} ${k + 1}`, pad.buf), {
      start: s, end: e, pitch: pad.pitch, gain: pad.gain, reverse: false, mono: true,
    });
  });
  commit();
  renderAll();
  toast(`${pts.length} szelet a ${sel + 1}–${sel + pts.length}. padeken (visszavonható)`, 2600);
}

// ---------- UI: szekvencer ----------
let rows = [], stepMarks = [];
function buildGrid() {
  const grid = $('grid');
  const sr = document.createElement('div');
  sr.className = 'steprow';
  sr.appendChild(document.createElement('div'));
  for (let s = 0; s < 16; s++) { const m = document.createElement('span'); sr.appendChild(m); stepMarks.push(m); }
  grid.appendChild(sr);
  for (let p = 0; p < 16; p++) {
    const row = document.createElement('div');
    row.className = 'grow';
    row.style.setProperty('--pc', padColor(p));
    const lab = document.createElement('button');
    lab.className = 'glabel';
    lab.innerHTML = '<i></i><span></span>';
    lab.addEventListener('click', () => { sel = p; renderSeq(); renderPads(); renderEditor(); hitPad(p); });
    row.appendChild(lab);
    const cells = [];
    for (let s = 0; s < 16; s++) {
      const c = document.createElement('button');
      c.className = 'cell' + (s % 4 === 0 ? ' beat' : '');
      c.setAttribute('aria-label', `${p + 1}. pad, ${s + 1}. lépés`);
      let timer = null, long = false;
      c.addEventListener('pointerdown', e => {
        e.preventDefault();
        long = false;
        timer = setTimeout(() => {
          long = true;
          const pat = state.patterns[state.pattern];
          pat.grid[p][s] = pat.grid[p][s] >= VEL_ACCENT ? VEL_NORMAL : VEL_ACCENT;
          commit(); renderSeq(); renderPatterns();
          if (navigator.vibrate) navigator.vibrate(10);
        }, 380);
      });
      const cancel = () => clearTimeout(timer);
      c.addEventListener('pointerup', () => {
        clearTimeout(timer);
        if (long) return;
        const pat = state.patterns[state.pattern];
        if (pat.grid[p][s]) pat.grid[p][s] = 0;
        else {
          pat.grid[p][s] = VEL_NORMAL;
          pat.notes[p][s] = 0;
          if (!playing) hitPad(p);
        }
        commit(); renderSeq(); renderPatterns();
      });
      c.addEventListener('pointerleave', cancel);
      c.addEventListener('pointercancel', cancel);
      c.addEventListener('contextmenu', e => e.preventDefault());
      row.appendChild(c);
      cells.push(c);
    }
    grid.appendChild(row);
    rows.push({ row, lab, cells });
  }
}
function renderSeqLabels() {
  rows.forEach(({ lab }, p) => { lab.querySelector('span').textContent = state.pads[p].name || `Pad ${p + 1}`; });
}
function renderSeq() {
  const pat = state.patterns[state.pattern];
  shownPattern = state.pattern;
  rows.forEach(({ row, cells }, p) => {
    row.classList.toggle('sel', p === sel);
    row.classList.toggle('empty', !state.pads[p].buf);
    cells.forEach((c, s) => {
      const v = pat.grid[p][s];
      c.classList.toggle('on', v > 0 && v < VEL_ACCENT);
      c.classList.toggle('acc', v >= VEL_ACCENT);
    });
  });
  renderSeqLabels();
}
let markedStep = -1;
function markNow(step) {
  if (step === markedStep) return;
  if (markedStep >= 0) {
    stepMarks[markedStep].classList.remove('now');
    rows.forEach(r => r.cells[markedStep].classList.remove('now'));
  }
  markedStep = step;
  if (step >= 0) {
    stepMarks[step].classList.add('now');
    rows.forEach(r => r.cells[step].classList.add('now'));
  }
}

// ---------- UI: transport ----------
function renderPatterns() {
  const wrap = $('patterns');
  if (!wrap.children.length) {
    PAT_NAMES.forEach((n, i) => {
      const b = document.createElement('button');
      b.className = 'pat'; b.textContent = n;
      b.addEventListener('click', () => {
        if (playing && i !== state.pattern) { queuedPattern = i; renderPatterns(); toast(`${n} pattern a ciklus végén indul`, 1200); }
        else { state.pattern = i; queuedPattern = null; renderPatterns(); renderSeq(); scheduleSave(); }
      });
      wrap.appendChild(b);
    });
  }
  [...wrap.children].forEach((b, i) => {
    b.classList.toggle('active', i === state.pattern);
    b.classList.toggle('queued', i === queuedPattern);
    b.classList.toggle('has', patternHasNotes(state.patterns[i]));
  });
}
function renderTransport() {
  $('bpm').value = state.bpm;
  $('swing').value = state.swing;
  $('metroBtn').classList.toggle('on', state.metro);
  $('chainBtn').classList.toggle('on', state.chain);
  renderPatterns();
  updateUndoButtons();
}

function bindTransport() {
  $('playBtn').addEventListener('click', () => playing ? stopPlay() : startPlay());
  $('recBtn').addEventListener('click', () => setLiveRec(!liveRec));
  $('bpm').addEventListener('change', e => {
    state.bpm = Math.max(40, Math.min(240, Math.round(+e.target.value || 92)));
    e.target.value = state.bpm; applyFx(); commit();
  });
  let taps = [];
  $('tapBtn').addEventListener('click', () => {
    const now = performance.now();
    taps = taps.filter(t => now - t < 2500);
    taps.push(now);
    if (taps.length >= 3) {
      const iv = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
      state.bpm = Math.max(40, Math.min(240, Math.round(60000 / iv)));
      $('bpm').value = state.bpm; applyFx(); commit();
    }
  });
  $('swing').addEventListener('input', e => { state.swing = +e.target.value; });
  $('swing').addEventListener('change', () => { commit(); toast(`Swing ${state.swing}%`, 900); });
  $('metroBtn').addEventListener('click', () => { state.metro = !state.metro; renderTransport(); commit(); });
  $('chainBtn').addEventListener('click', () => {
    state.chain = !state.chain; renderTransport(); commit();
    toast(state.chain ? 'Lánc: a nem üres patternek egymás után szólnak' : 'Lánc kikapcsolva');
  });
  $('undoBtn').addEventListener('click', undo);
  $('redoBtn').addEventListener('click', redo);

  // menü
  $('menuBtn').addEventListener('click', () => { $('menuSheet').hidden = false; });
  $('menuClose').addEventListener('click', () => { $('menuSheet').hidden = true; });
  document.querySelectorAll('.sheet').forEach(s => s.addEventListener('click', e => { if (e.target === s) s.hidden = true; }));
  const cycles = () => parseInt($('exportBars').value, 10);
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const busy = async (btn, fn) => {
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Készül…';
    try { await fn(); } catch (e) { console.error(e); toast('Az export nem sikerült'); }
    btn.disabled = false; btn.textContent = label;
  };
  $('exportWavBtn').addEventListener('click', e => busy(e.currentTarget, async () => {
    download(await exportMix(state, buffers, cycles()), `minta-${stamp()}.wav`);
  }));
  $('exportStemsBtn').addEventListener('click', e => busy(e.currentTarget, async () => {
    download(await exportStems(state, buffers, cycles()), `minta-savok-${stamp()}.zip`);
  }));
  $('exportMidiBtn').addEventListener('click', e => busy(e.currentTarget, async () => {
    download(exportMidi(state, cycles()), `minta-${stamp()}.mid`);
  }));
  let confirmNew = 0;
  $('newProjectBtn').addEventListener('click', async e => {
    const now = Date.now();
    if (now - confirmNew > 3000) { confirmNew = now; e.currentTarget.textContent = 'Biztos? Koppints újra'; return; }
    confirmNew = 0;
    e.currentTarget.textContent = 'Új projekt (alap készlettel)';
    if (playing) stopPlay();
    undoStack.push(lastSnap);
    state = await newProject();
    lastSnap = snap(); sel = 0;
    scheduleSave(); applyFx(); renderAll();
    $('menuSheet').hidden = true;
    toast('Új projekt (visszavonható)');
  });

  // pattern törlés / másolás
  $('seqClearBtn').addEventListener('click', () => {
    state.patterns[state.pattern] = emptyPattern(); commit(); renderSeq(); renderPatterns();
    toast('Pattern törölve (visszavonható)');
  });
  $('seqCopyBtn').addEventListener('click', () => {
    const wrap = $('copyTargets');
    wrap.innerHTML = '';
    PAT_NAMES.forEach((n, i) => {
      if (i === state.pattern) return;
      const b = document.createElement('button');
      b.className = 'pat'; b.textContent = n;
      b.addEventListener('click', () => {
        state.patterns[i] = JSON.parse(JSON.stringify(state.patterns[state.pattern]));
        commit(); renderPatterns(); $('copySheet').hidden = true;
        toast(`${PAT_NAMES[state.pattern]} → ${n} másolva`);
      });
      wrap.appendChild(b);
    });
    $('copySheet').hidden = false;
  });
  $('copyCancel').addEventListener('click', () => { $('copySheet').hidden = true; });
}

// ---------- UI: effektek ----------
const FX_FMT = {
  filter: v => Math.abs(v) < 0.02 ? 'ki' : (v < 0 ? 'Mély ' : 'Magas ') + Math.round(Math.abs(v) * 100),
  delay: v => Math.round(v * 100) + '%', reverb: v => Math.round(v * 100) + '%',
  drive: v => Math.round(v * 100) + '%', crush: v => Math.round(v * 100) + '%', master: v => Math.round(v * 100) + '%',
};
const FX_IDS = { filter: 'fxFilter', delay: 'fxDelay', reverb: 'fxReverb', drive: 'fxDrive', crush: 'fxCrush', master: 'fxMaster' };
function renderFx() {
  Object.entries(FX_IDS).forEach(([k, id]) => { $(id).value = state.fx[k]; $(id + 'V').textContent = FX_FMT[k](state.fx[k]); });
  $('fxDelayTime').value = String(state.fx.delayTime);
}
function bindFx() {
  Object.entries(FX_IDS).forEach(([k, id]) => {
    $(id).addEventListener('input', e => { state.fx[k] = +e.target.value; $(id + 'V').textContent = FX_FMT[k](state.fx[k]); applyFx(); });
    $(id).addEventListener('change', () => commit());
  });
  $('fxFilter').addEventListener('dblclick', () => { state.fx.filter = 0; renderFx(); applyFx(); commit(); });
  $('fxDelayTime').addEventListener('change', e => { state.fx.delayTime = +e.target.value; applyFx(); commit(); });

  const xy = $('xy'), dot = $('xyDot');
  let active = false;
  const move = e => {
    const r = xy.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const y = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
    dot.style.left = x * 100 + '%'; dot.style.top = (1 - y) * 100 + '%';
    applyFx({ ...state.fx, filter: x * 2 - 1, delay: Math.max(state.fx.delay, y), delayBoost: y * 0.25 });
  };
  xy.addEventListener('pointerdown', e => { ensureAudio(); active = true; capture(xy, e); xy.classList.add('on'); move(e); });
  xy.addEventListener('pointermove', e => active && move(e));
  const up = () => { if (!active) return; active = false; xy.classList.remove('on'); applyFx(); };
  xy.addEventListener('pointerup', up); xy.addEventListener('pointercancel', up);

  const hold = (id, down, release) => {
    const el = $(id);
    el.addEventListener('pointerdown', e => { e.preventDefault(); capture(el, e); el.classList.add('on'); down(); });
    const u = () => { if (!el.classList.contains('on')) return; el.classList.remove('on'); release(); };
    el.addEventListener('pointerup', u); el.addEventListener('pointercancel', u);
    el.addEventListener('contextmenu', e => e.preventDefault());
  };
  hold('fxStutter', () => {
    if (!playing) { toast('Az ismétlés lejátszás közben működik'); return; }
    stutter = { base: lastVisualStep - (lastVisualStep % 2), len: 2 };
  }, () => { stutter = null; });
  hold('fxTape', () => {
    if (!engine.ctx) return;
    tapeStop = true;
    const t = engine.ctx.currentTime;
    activeVoices.forEach(v => {
      v.playbackRate.cancelScheduledValues(t);
      v.playbackRate.setValueAtTime(v.playbackRate.value, t);
      v.playbackRate.linearRampToValueAtTime(0.02, t + 0.7);
    });
  }, () => { tapeStop = false; });
}

// ---------- nézetek, billentyűzet, rajzolás ----------
let currentView = 'pads';
function bindTabs() {
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
    currentView = t.dataset.view;
    document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + currentView));
    if (currentView === 'pads') { renderPads(); renderEditor(); }
    if (currentView === 'seq') renderSeq();
  }));
}

function bindKeys() {
  const down = new Set();
  window.addEventListener('keydown', e => {
    if (e.target.matches('input[type=number], input:not([type]), input[type=text], select')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space') { e.preventDefault(); playing ? stopPlay() : startPlay(); return; }
    const k = PAD_KEYS.indexOf(e.key.toLowerCase());
    if (k < 0 || e.repeat || down.has(k)) return;
    down.add(k);
    padDown(k);
  });
  window.addEventListener('keyup', e => {
    const k = PAD_KEYS.indexOf(e.key.toLowerCase());
    if (k < 0) return;
    down.delete(k);
    padUp(k);
  });
}

function frame() {
  if (engine.ctx && playing) {
    const v = sched.currentVisual(engine.ctx.currentTime);
    if (v) {
      lastVisualStep = v.pat.step;
      if (v.pat.pat !== shownPattern) { renderSeq(); renderPatterns(); }
      if (currentView === 'seq') markNow(v.pat.step);
    }
  }
  drawScope();
  requestAnimationFrame(frame);
}
let scopeData = null;
function drawScope() {
  const cv = $('scope');
  const { w, h } = fitCanvas(cv);
  const g = cv.getContext('2d');
  g.clearRect(0, 0, w, h);
  if (!engine.analyser) return;
  if (!scopeData) scopeData = new Float32Array(engine.analyser.fftSize);
  engine.analyser.getFloatTimeDomainData(scopeData);
  g.strokeStyle = '#ff6b3d';
  g.lineWidth = 1.5 * (window.devicePixelRatio || 1);
  g.beginPath();
  for (let i = 0; i < scopeData.length; i++) {
    const x = i / (scopeData.length - 1) * w, y = h / 2 - scopeData[i] * h * 0.48;
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  }
  g.stroke();
}

function renderAll() {
  if (sel > 15) sel = 0;
  renderTransport(); renderPads(); renderEditor(); renderSeq(); renderFx();
}

// ---------- indulás ----------
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('installBtn').hidden = false; });

async function boot() {
  buildPads(); buildGrid();
  bindEditor(); bindTransport(); bindFx(); bindTabs(); bindKeys();
  await load();
  renderAll();
  $('installBtn').addEventListener('click', async () => { if (installEvt) { installEvt.prompt(); installEvt = null; $('installBtn').hidden = true; } });
  const start = () => {
    ensureAudio();
    $('start').classList.add('hidden');
    renderPads(); renderEditor();
  };
  $('startBtn').addEventListener('click', start);
  $('start').addEventListener('pointerdown', e => { if (e.target === $('start')) start(); });
  window.addEventListener('resize', () => { renderPads(); drawWave(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) kvSet('project', state).catch(() => {});
  });
  requestAnimationFrame(frame);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

boot();
// fejlesztéshez/teszthez
window.__minta = { get state() { return state; }, buffers, KIT_SIZE };
