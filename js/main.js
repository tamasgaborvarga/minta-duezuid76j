import { engine, initAudio, playPad, stopVoice, click, Scheduler, Recorder, autoTrim, detectOnsets, activeVoices } from './audio.js';
import { buildKit, demoPattern, KIT_SIZE, KIT_NAMES_HU } from './kit.js';
import { kvGet, kvSet, bufPut, bufGet, bufKeys, bufDel } from './store.js';
import { exportMix, exportStems, exportMidi, patternHasNotes } from './export.js';

const $ = id => document.getElementById(id);
const capture = (el, e) => { try { el.setPointerCapture(e.pointerId); } catch (err) { /* no active pointer */ } };
const PAD_KEYS = '1234qwerasdfzxcv';
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const PAT_NAMES = ['A', 'B', 'C', 'D'];
const CAT_NO = 'MNT 001';
const VEL_NORMAL = 0.8, VEL_ACCENT = 1;

// ---------- state ----------
let state = null;
const buffers = new Map();
let sel = 0;
let undoStack = [], redoStack = [], lastSnap = '';
const voices = new Array(16).fill(null);
const future = new Map();
const skip = new Map();
const hitTimes = new Array(16).fill(0);
let playing = false, liveRec = false, queuedPattern = null, firstLoop = true;
let stutter = null, tapeStop = false, lastVisualStep = 0, shownPattern = -1;
let recorder = null, recSource = null, recCount = 0;
let ridgesDirty = true;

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
  try { saved = await kvGet('project'); } catch (e) { /* no storage */ }
  if (saved && saved.v === 1) {
    state = saved;
    let kit = null;
    for (const id of new Set(state.pads.map(p => p.buf).filter(Boolean))) {
      if (id.startsWith('kit-')) {
        if (!kit) kit = await kitBuffers();
        continue;
      }
      const stored = await bufGet(id).catch(() => null);
      if (stored) buffers.set(id, toAudioBuffer(stored));
    }
    // projects saved before the English UI keep the old Hungarian kit names
    state.pads.forEach(p => {
      const m = /^kit-(\d+)$/.exec(p.buf || '');
      if (m && kit && p.name === KIT_NAMES_HU[+m[1]]) p.name = kit[+m[1]].name;
    });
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
  ridgesDirty = true;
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
function undo() { if (!undoStack.length) return; redoStack.push(lastSnap); restore(undoStack.pop()); toast('Undone'); }
function redo() { if (!redoStack.length) return; undoStack.push(lastSnap); restore(redoStack.pop()); }
function updateUndoButtons() { $('undoBtn').disabled = !undoStack.length; $('redoBtn').disabled = !redoStack.length; }

function addBuffer(buf) {
  const id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  buffers.set(id, buf);
  bufPut(id, buf).catch(() => toast('Could not save the sound. Storage may be full.'));
  return id;
}

// ---------- audio ----------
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
  $('playLabel').textContent = 'Stop';
  $('playBtn').setAttribute('aria-label', 'Stop');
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
  $('playLabel').textContent = 'Play';
  $('playBtn').setAttribute('aria-label', 'Play');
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
  hitTimes[p] = performance.now();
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

// ---------- UI helpers ----------
function toast(msg, ms = 2000) {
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
const row = p => Math.floor(p / 4);
const padColor = p => `var(--r${row(p)})`;
const padOn = p => `var(--on-r${row(p)})`;
const cssCache = {};
const cssVar = name => cssCache[name] || (cssCache[name] = getComputedStyle(document.documentElement).getPropertyValue(name).trim());
const padHex = p => cssVar(`--r${row(p)}`);
const two = n => String(n).padStart(2, '0');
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

// Envelope of a pad's playable region, resampled to n points
function envelope(pad, n) {
  const buf = buffers.get(pad.buf);
  if (!buf) return null;
  const all = peaks(buf, 512);
  const a = pad.start * 512, b = Math.max(a + 1, pad.end * 512);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = pad.reverse ? 1 - i / (n - 1) : i / (n - 1);
    const x = Math.min(511, Math.floor(a + t * (b - a - 1)));
    out[i] = all[x];
  }
  return out;
}

// ---------- signature: the ridge plot ----------
function drawRidgePlot(cv, { selected = -1, hits = null, alpha = 1 } = {}) {
  const { w, h, dpr } = fitCanvas(cv);
  const g = cv.getContext('2d');
  g.clearRect(0, 0, w, h);
  const n = 160, rows = 16;
  const top = 26 * dpr, bottom = h - 6 * dpr;
  const gap = (bottom - top) / (rows - 1);
  const amp = gap * 3.2;
  const x0 = w * 0.08, x1 = w * 0.92;
  const now = performance.now();
  const ink = cssVar('--ink'), white = cssVar('--white'), grey = cssVar('--grey');
  g.lineJoin = 'round';
  for (let p = 0; p < rows; p++) {
    const pad = state.pads[p];
    const env = envelope(pad, n);
    const base = top + p * gap;
    let mx = 0.0001;
    if (env) env.forEach(v => { if (v > mx) mx = v; });
    const struck = hits && now - hits[p] < 180;
    const ys = [];
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      // taper the edges so each ridge rises out of a flat line
      const win = Math.sin(Math.PI * t) ** 0.6;
      const v = env ? (env[i] / mx) * win * Math.min(1, pad.gain + 0.2) : 0;
      ys.push(base - v * amp * (struck ? 1.25 : 1));
    }
    g.beginPath();
    g.moveTo(0, base);
    g.lineTo(x0, base);
    for (let i = 0; i < n; i++) g.lineTo(x0 + (x1 - x0) * i / (n - 1), ys[i]);
    g.lineTo(x1, base);
    g.lineTo(w, base);
    g.lineTo(w, base + gap);
    g.lineTo(0, base + gap);
    g.closePath();
    g.fillStyle = ink;
    g.fill();
    g.beginPath();
    g.moveTo(0, base); g.lineTo(x0, base);
    for (let i = 0; i < n; i++) g.lineTo(x0 + (x1 - x0) * i / (n - 1), ys[i]);
    g.lineTo(x1, base); g.lineTo(w, base);
    const isSel = p === selected;
    g.globalAlpha = alpha;
    g.strokeStyle = struck || isSel ? padHex(p) : (env ? white : grey);
    g.lineWidth = (isSel || struck ? 2 : 1) * dpr;
    g.stroke();
    g.globalAlpha = 1;
  }
  return { top, gap, dpr };
}

let ridgeGeom = null;
function drawRidges() {
  ridgeGeom = drawRidgePlot($('ridges'), { selected: keysModeActive() ? sel : sel, hits: hitTimes });
  ridgesDirty = false;
}

// ---------- UI: pads ----------
const padEls = [];
function buildPads() {
  const wrap = $('pads');
  for (let k = 0; k < 16; k++) {
    const b = document.createElement('button');
    b.className = 'pad';
    b.innerHTML = `<span class="pno"><span class="pnum"></span><span class="pkey">${PAD_KEYS[k].toUpperCase()}</span></span><span class="pname"></span><i class="pcode"></i>`;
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
  const plot = $('ridges').parentElement;
  plot.addEventListener('pointerdown', e => {
    if (!ridgeGeom) return;
    const r = plot.getBoundingClientRect();
    const y = (e.clientY - r.top) * ridgeGeom.dpr;
    const p = Math.max(0, Math.min(15, Math.round((y - ridgeGeom.top + ridgeGeom.gap * 0.6) / ridgeGeom.gap)));
    selectPad(p);
    hitPad(p);
  });
}
function selectPad(k) {
  if (sel === k) return;
  sel = k;
  renderPads(); renderEditor(); renderSeq();
  ridgesDirty = true;
}
function padDown(k) {
  if (keysModeActive()) { hitPad(sel, keySemis(k)); flashEl(k); return; }
  selectPad(k);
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
  hitTimes[p] = performance.now();
  if (currentView !== 'pads') return;
  if (keysModeActive()) { if (p === sel) flashEl([...Array(16).keys()].find(k => keySemis(k) === semis)); }
  else flashEl(p);
}

function renderPads() {
  const km = keysModeActive();
  const base = state.pads[sel];
  padEls.forEach((el, k) => {
    const pad = state.pads[k];
    const src = km ? sel : k;
    const empty = km ? !base.buf : !pad.buf;
    el.classList.toggle('empty', empty);
    el.classList.toggle('sel', km ? keySemis(k) === 0 : k === sel);
    el.style.setProperty('--pc', padColor(src));
    el.style.setProperty('--pon', padOn(src));
    el.querySelector('.pnum').textContent = two(k + 1);
    el.querySelector('.pname').textContent = km ? noteName(keySemis(k) + base.pitch) : (pad.name || 'Empty');
    el.setAttribute('aria-label', km ? `Play ${noteName(keySemis(k) + base.pitch)}` : `Pad ${k + 1}, ${pad.name || 'empty'}`);
  });
  ridgesDirty = true;
}

// ---------- UI: editor ----------
function renderEditor() {
  const pad = state.pads[sel];
  const buf = buffers.get(pad.buf);
  document.querySelector('.ed-head').style.setProperty('--pc', padColor(sel));
  $('edNo').textContent = two(sel + 1);
  $('edName').value = pad.name;
  $('edName').placeholder = `Pad ${sel + 1}`;
  $('edPitch').value = pad.pitch; $('edPitchV').textContent = (pad.pitch > 0 ? '+' : '') + pad.pitch + ' st';
  $('edGain').value = pad.gain; $('edGainV').textContent = Math.round(pad.gain * 100) + '%';
  $('edPan').value = pad.pan; $('edPanV').textContent = pad.pan === 0 ? 'C' : (pad.pan < 0 ? 'L' : 'R') + Math.round(Math.abs(pad.pan) * 100);
  $('edRelease').value = pad.release; $('edReleaseV').textContent = Math.round(pad.release * 100) + '%';
  $('edReverse').classList.toggle('on', pad.reverse);
  $('edGate').classList.toggle('on', pad.gate);
  $('edMono').classList.toggle('on', pad.mono);
  $('edKeys').classList.toggle('on', pad.keys);
  const len = buf ? ((pad.end - pad.start) * buf.duration).toFixed(2) + ' s' : '—';
  const mode = [pad.keys ? 'Keys' : 'Pad', pad.gate ? 'Hold' : 'One-shot'].join(' / ');
  $('edMeta').innerHTML = `<div><dt>Length</dt><dd>${len}</dd></div><div><dt>Region</dt><dd>${Math.round(pad.start * 100)}–${Math.round(pad.end * 100)}%</dd></div><div><dt>Mode</dt><dd>${mode}</dd></div>`;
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
  g.strokeStyle = cssVar('--line');
  g.lineWidth = dpr;
  g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  if (!buf) return;
  const n = Math.max(60, Math.floor(w / (2 * dpr)));
  const pk = peaks(buf, n);
  const x0 = pad.start * w, x1 = pad.end * w;
  const white = cssVar('--white'), grey = cssVar('--grey'), hue = padHex(sel);
  for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * (w / n);
    const v = Math.max(0.5 * dpr, pk[i] * h * 0.44);
    g.strokeStyle = x >= x0 && x <= x1 ? white : grey;
    g.beginPath(); g.moveTo(x, h / 2 - v); g.lineTo(x, h / 2 + v); g.stroke();
  }
  g.fillStyle = hue;
  [x0, x1].forEach((x, i) => {
    g.fillRect(Math.round(x - (i ? dpr : 0)), 0, dpr * 1.5, h);
    const tw = 14 * dpr, th = 14 * dpr;
    g.fillRect(i ? x - tw : x, 0, tw, th);
  });
}

function bindEditor() {
  const pad = () => state.pads[sel];
  const slider = (id, key) => {
    $(id).addEventListener('input', e => { pad()[key] = parseFloat(e.target.value); renderEditor(); if (key === 'pitch') renderPads(); ridgesDirty = true; });
    $(id).addEventListener('change', () => { commit(); hitPad(sel); });
  };
  slider('edPitch', 'pitch'); slider('edGain', 'gain'); slider('edPan', 'pan'); slider('edRelease', 'release');
  const chip = (id, key, after) => $(id).addEventListener('click', () => {
    pad()[key] = !pad()[key]; commit(); renderEditor(); renderPads(); after && after();
  });
  chip('edReverse', 'reverse', () => hitPad(sel));
  chip('edGate', 'gate'); chip('edMono', 'mono');
  chip('edKeys', 'keys', () => toast(pad().keys ? 'Keys mode: the sixteen pads now play this sound chromatically' : 'Keys mode off'));
  $('edName').addEventListener('input', e => { pad().name = e.target.value; renderPads(); renderSeqLabels(); });
  $('edName').addEventListener('change', () => commit());
  $('edName').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
  $('edPreview').addEventListener('click', () => hitPad(sel));
  $('clearPadBtn').addEventListener('click', () => {
    state.pads[sel] = defaultPad(''); commit(); renderAll(); toast('Pad cleared. Undo brings it back.');
  });

  // dragging the start and end handles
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
  const end = () => { if (!drag) return; drag = null; commit(); renderEditor(); renderPads(); hitPad(sel); };
  wrap.addEventListener('pointerup', end);
  wrap.addEventListener('pointercancel', end);

  // recording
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
    } catch (err) { toast('This file could not be read. Try WAV, MP3 or M4A.'); }
  });

  // slicing
  $('sliceBtn').addEventListener('click', () => { $('sliceSheet').hidden = false; });
  $('sliceCancel').addEventListener('click', () => { $('sliceSheet').hidden = true; });
  $('sliceGo').addEventListener('click', () => { $('sliceSheet').hidden = true; slicePad(); });
}

async function toggleRecord(source) {
  ensureAudio();
  const btn = source === 'mic' ? $('micBtn') : $('resampleBtn');
  if (recorder) {
    if (recSource !== source) return;
    btn.classList.remove('on');
    const r = recorder; recorder = null; recSource = null;
    const buf = await r.stop();
    if (!buf || buf.duration < 0.03) { toast('Nothing was recorded. Check the input and try again.'); return; }
    const trim = autoTrim(buf, source === 'mic' ? 0.02 : 0.004);
    assignBuffer(buf, (source === 'mic' ? 'Rec ' : 'Resample ') + (++recCount), trim);
    return;
  }
  try {
    recorder = new Recorder();
    recSource = source;
    await recorder.start(source);
    btn.classList.add('on', 'rec-btn');
    toast(source === 'mic' ? 'Recording. Tap again to stop.' : 'Recording the output. Tap again to stop.');
  } catch (err) {
    recorder = null; recSource = null;
    toast(source === 'mic' ? 'Microphone unavailable. Allow access in the browser settings.' : 'Resample could not start.');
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
  const base = (pad.name || 'Slice').slice(0, 12);
  pts.forEach((s, k) => {
    const e = k + 1 < pts.length ? pts[k + 1] : pad.end;
    state.pads[sel + k] = Object.assign(defaultPad(`${base} ${k + 1}`, pad.buf), {
      start: s, end: e, pitch: pad.pitch, gain: pad.gain, reverse: false, mono: true,
    });
  });
  commit();
  renderAll();
  toast(`${pts.length} slices on pads ${two(sel + 1)}–${two(sel + pts.length)}. Undo reverts.`, 2600);
}

// ---------- UI: sequencer ----------
let rows = [], stepMarks = [];
function buildGrid() {
  const grid = $('grid');
  const sr = document.createElement('div');
  sr.className = 'steprow';
  sr.appendChild(document.createElement('div'));
  for (let s = 0; s < 16; s++) {
    const m = document.createElement('span');
    m.textContent = s + 1;
    if (s % 4 === 0) m.className = 'beat';
    sr.appendChild(m); stepMarks.push(m);
  }
  grid.appendChild(sr);
  for (let p = 0; p < 16; p++) {
    const rowEl = document.createElement('div');
    rowEl.className = 'grow';
    rowEl.style.setProperty('--pc', padColor(p));
    const lab = document.createElement('button');
    lab.className = 'glabel';
    lab.innerHTML = `<i></i><span class="gno">${two(p + 1)}</span><span class="gname"></span>`;
    lab.addEventListener('click', () => { selectPad(p); renderSeq(); hitPad(p); });
    rowEl.appendChild(lab);
    const cells = [];
    for (let s = 0; s < 16; s++) {
      const c = document.createElement('button');
      c.className = 'cell' + (s % 4 === 0 ? ' beat' : '');
      c.setAttribute('aria-label', `Pad ${p + 1}, step ${s + 1}`);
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
      rowEl.appendChild(c);
      cells.push(c);
    }
    grid.appendChild(rowEl);
    rows.push({ row: rowEl, lab, cells });
  }
}
function renderSeqLabels() {
  rows.forEach(({ lab }, p) => { lab.querySelector('.gname').textContent = state.pads[p].name || `Pad ${p + 1}`; });
}
function renderSeq() {
  const pat = state.patterns[state.pattern];
  shownPattern = state.pattern;
  rows.forEach(({ row: r, cells }, p) => {
    r.classList.toggle('sel', p === sel);
    r.classList.toggle('empty', !state.pads[p].buf);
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
      b.setAttribute('aria-label', `Pattern ${n}`);
      b.addEventListener('click', () => {
        if (playing && i !== state.pattern) { queuedPattern = i; renderPatterns(); toast(`Pattern ${n} starts at the end of this loop`, 1400); }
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
  $('catNo').textContent = `${CAT_NO} · ${PAT_NAMES[state.pattern]}`;
}
function renderTransport() {
  $('bpm').value = state.bpm;
  $('swing').value = state.swing;
  $('swingV').textContent = state.swing + '%';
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
  $('swing').addEventListener('input', e => { state.swing = +e.target.value; $('swingV').textContent = state.swing + '%'; });
  $('swing').addEventListener('change', () => commit());
  $('metroBtn').addEventListener('click', () => { state.metro = !state.metro; renderTransport(); commit(); });
  $('chainBtn').addEventListener('click', () => {
    state.chain = !state.chain; renderTransport(); commit();
    toast(state.chain ? 'Chain on: patterns with notes play in order' : 'Chain off');
  });
  $('undoBtn').addEventListener('click', undo);
  $('redoBtn').addEventListener('click', redo);

  // project menu
  $('menuBtn').addEventListener('click', () => { $('menuSheet').hidden = false; });
  $('menuClose').addEventListener('click', () => { $('menuSheet').hidden = true; });
  document.querySelectorAll('.sheet').forEach(s => s.addEventListener('click', e => { if (e.target === s) s.hidden = true; }));
  const cycles = () => parseInt($('exportBars').value, 10);
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const busy = async (btn, fn) => {
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Rendering…';
    try { await fn(); } catch (e) { console.error(e); toast('Export failed. Try a shorter length.'); }
    btn.disabled = false; btn.textContent = label;
  };
  $('exportWavBtn').addEventListener('click', e => busy(e.currentTarget, async () => {
    download(await exportMix(state, buffers, cycles()), `minta-mnt001-${stamp()}.wav`);
  }));
  $('exportStemsBtn').addEventListener('click', e => busy(e.currentTarget, async () => {
    download(await exportStems(state, buffers, cycles()), `minta-mnt001-stems-${stamp()}.zip`);
  }));
  $('exportMidiBtn').addEventListener('click', e => busy(e.currentTarget, async () => {
    download(exportMidi(state, cycles()), `minta-mnt001-${stamp()}.mid`);
  }));
  let confirmNew = 0;
  $('newProjectBtn').addEventListener('click', async e => {
    const now = Date.now();
    const btn = e.currentTarget;
    if (now - confirmNew > 3000) { confirmNew = now; btn.textContent = 'Tap again to replace this project'; return; }
    confirmNew = 0;
    btn.textContent = 'New project with the default kit';
    if (playing) stopPlay();
    undoStack.push(lastSnap);
    state = await newProject();
    lastSnap = snap(); sel = 0;
    scheduleSave(); applyFx(); renderAll();
    $('menuSheet').hidden = true;
    toast('New project. Undo brings the old one back.');
  });

  // pattern clear / copy
  $('seqClearBtn').addEventListener('click', () => {
    state.patterns[state.pattern] = emptyPattern(); commit(); renderSeq(); renderPatterns();
    toast(`Pattern ${PAT_NAMES[state.pattern]} cleared. Undo reverts.`);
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
        toast(`Copied ${PAT_NAMES[state.pattern]} to ${n}`);
      });
      wrap.appendChild(b);
    });
    $('copySheet').hidden = false;
  });
  $('copyCancel').addEventListener('click', () => { $('copySheet').hidden = true; });
}

// ---------- UI: effects ----------
const pct = v => Math.round(v * 100) + '%';
const FX_FMT = {
  filter: v => Math.abs(v) < 0.02 ? 'Off' : (v < 0 ? 'LP ' : 'HP ') + Math.round(Math.abs(v) * 100),
  delay: pct, reverb: pct, drive: pct, crush: pct, master: pct,
};
const FX_IDS = { filter: 'fxFilter', delay: 'fxDelay', reverb: 'fxReverb', drive: 'fxDrive', crush: 'fxCrush', master: 'fxMaster' };
function renderFx() {
  Object.entries(FX_IDS).forEach(([k, id]) => { $(id).value = state.fx[k]; $(id + 'V').textContent = FX_FMT[k](state.fx[k]); });
  $('fxDelayTime').value = String(state.fx.delayTime);
}

function drawPolar(px = null, py = null) {
  const cv = $('xyPlot');
  const { w, h, dpr } = fitCanvas(cv);
  const g = cv.getContext('2d');
  g.clearRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.44;
  g.strokeStyle = cssVar('--line');
  g.lineWidth = dpr;
  for (let i = 1; i <= 8; i++) { g.beginPath(); g.arc(cx, cy, R * i / 8, 0, Math.PI * 2); g.stroke(); }
  for (let i = 0; i < 24; i++) {
    const a = i / 24 * Math.PI * 2;
    g.beginPath(); g.moveTo(cx + Math.cos(a) * R * 0.125, cy + Math.sin(a) * R * 0.125); g.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); g.stroke();
  }
  if (px === null) return;
  g.strokeStyle = cssVar('--white');
  g.beginPath(); g.moveTo(px * dpr, 0); g.lineTo(px * dpr, h); g.moveTo(0, py * dpr); g.lineTo(w, py * dpr); g.stroke();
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
    drawPolar(x * r.width, (1 - y) * r.height);
    applyFx({ ...state.fx, filter: x * 2 - 1, delay: Math.max(state.fx.delay, y), delayBoost: y * 0.25 });
  };
  xy.addEventListener('pointerdown', e => { ensureAudio(); active = true; capture(xy, e); xy.classList.add('on'); move(e); });
  xy.addEventListener('pointermove', e => active && move(e));
  const up = () => { if (!active) return; active = false; xy.classList.remove('on'); drawPolar(); applyFx(); };
  xy.addEventListener('pointerup', up); xy.addEventListener('pointercancel', up);

  const hold = (id, down, release) => {
    const el = $(id);
    el.addEventListener('pointerdown', e => { e.preventDefault(); capture(el, e); el.classList.add('on'); down(); });
    const u = () => { if (!el.classList.contains('on')) return; el.classList.remove('on'); release(); };
    el.addEventListener('pointerup', u); el.addEventListener('pointercancel', u);
    el.addEventListener('contextmenu', e => e.preventDefault());
  };
  hold('fxStutter', () => {
    if (!playing) { toast('Repeat works while the pattern plays'); return; }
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

// ---------- views, keyboard, frame loop ----------
let currentView = 'pads';
function bindTabs() {
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
    currentView = t.dataset.view;
    document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + currentView));
    if (currentView === 'pads') { renderPads(); renderEditor(); drawRidges(); }
    if (currentView === 'seq') renderSeq();
    if (currentView === 'fx') drawPolar();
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
  if (currentView === 'pads') {
    const now = performance.now();
    if (ridgesDirty || hitTimes.some(t => now - t < 260)) drawRidges();
  }
  requestAnimationFrame(frame);
}

function renderAll() {
  if (sel > 15) sel = 0;
  renderTransport(); renderPads(); renderEditor(); renderSeq(); renderFx();
  ridgesDirty = true;
}

// ---------- boot ----------
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('installBtn').hidden = false; });

async function boot() {
  buildPads(); buildGrid();
  bindEditor(); bindTransport(); bindFx(); bindTabs(); bindKeys();
  await load();
  await document.fonts.ready.catch(() => {});
  renderAll();
  drawRidgePlot($('startPlot'), { alpha: 0.9 });
  $('installBtn').addEventListener('click', async () => { if (installEvt) { installEvt.prompt(); installEvt = null; $('installBtn').hidden = true; } });
  const start = () => {
    ensureAudio();
    $('start').classList.add('hidden');
    renderPads(); renderEditor(); drawRidges();
  };
  $('startBtn').addEventListener('click', start);
  window.addEventListener('resize', () => { ridgesDirty = true; drawWave(); if (currentView === 'fx') drawPolar(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) kvSet('project', state).catch(() => {});
  });
  requestAnimationFrame(frame);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

boot();
// test hook
window.__minta = { get state() { return state; }, buffers, KIT_SIZE };
