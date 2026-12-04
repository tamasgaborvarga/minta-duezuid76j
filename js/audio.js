// Audiomotor: effektlánc, hangindítás, ütemező, offline export, felvétel.

export const engine = {
  ctx: null,
  input: null,      // padek ide szólnak
  fx: null,         // effektlánc vezérlői
  analyser: null,
  streamDest: null, // resample-höz
};

export const activeVoices = new Set();

const reversedCache = new WeakMap();
export function reversed(buf) {
  let r = reversedCache.get(buf);
  if (r) return r;
  r = new AudioBuffer({ length: buf.length, numberOfChannels: buf.numberOfChannels, sampleRate: buf.sampleRate });
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const src = buf.getChannelData(c), dst = r.getChannelData(c);
    for (let i = 0, n = src.length; i < n; i++) dst[i] = src[n - 1 - i];
  }
  reversedCache.set(buf, r);
  return r;
}

function impulse(ctx, seconds = 2.4, decay = 3) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return b;
}

function driveCurve(amount) {
  const k = 1 + amount * 30, n = 2048, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k); }
  return c;
}

function crushCurve(amount) {
  const steps = amount <= 0 ? 0 : Math.round(Math.pow(2, 12 - amount * 9));
  const n = 4096, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = steps ? Math.round(x * steps) / steps : x; }
  return c;
}

// Effektlánc felépítése adott contextben (élő és offline exporthoz is).
export function buildChain(ctx, fxState, bpm) {
  const input = ctx.createGain();
  const drive = ctx.createWaveShaper(); drive.oversample = '2x';
  const crush = ctx.createWaveShaper();
  const crushLp = ctx.createBiquadFilter(); crushLp.type = 'lowpass';
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.9;
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.Q.value = 0.9;
  const pre = ctx.createGain();
  const delay = ctx.createDelay(3);
  const fb = ctx.createGain();
  const delayTone = ctx.createBiquadFilter(); delayTone.type = 'lowpass'; delayTone.frequency.value = 3500;
  const delaySend = ctx.createGain();
  const verb = ctx.createConvolver(); verb.buffer = impulse(ctx);
  const verbSend = ctx.createGain();
  const sum = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -10; comp.knee.value = 8; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.15;
  const master = ctx.createGain();

  input.connect(drive); drive.connect(crush); crush.connect(crushLp); crushLp.connect(lp); lp.connect(hp); hp.connect(pre);
  pre.connect(sum);
  pre.connect(delaySend); delaySend.connect(delay); delay.connect(delayTone); delayTone.connect(fb); fb.connect(delay); delayTone.connect(sum);
  pre.connect(verbSend); verbSend.connect(verb); verb.connect(sum);
  sum.connect(comp); comp.connect(master); master.connect(ctx.destination);

  const fx = {
    input, master, pre,
    set(state, bpmNow, immediate = false) {
      const t = ctx.currentTime, tc = 0.02;
      // indításkor/exportnál azonnali érték, egyébként simított váltás
      const tp = param => immediate
        ? { setTargetAtTime(v) { param.cancelScheduledValues(0); param.value = v; } }
        : param;
      const lpf = tp(lp.frequency), hpf = tp(hp.frequency), lpq = tp(lp.Q), hpq = tp(hp.Q);
      const dS = tp(delaySend.gain), fbG = tp(fb.gain), dT = tp(delay.delayTime), vS = tp(verbSend.gain);
      const cL = tp(crushLp.frequency), pG = tp(pre.gain), mG = tp(master.gain);
      // szűrő: negatív = aluláteresztő, pozitív = felüláteresztő
      const f = state.filter;
      const lpF = f < 0 ? 20000 * Math.pow(0.006, -f) : 20000;
      const hpF = f > 0 ? 20 * Math.pow(250, f) : 20;
      lpf.setTargetAtTime(lpF, t, tc);
      hpf.setTargetAtTime(hpF, t, tc);
      lpq.setTargetAtTime(f < -0.05 ? 4 : 0.7, t, tc);
      hpq.setTargetAtTime(f > 0.05 ? 4 : 0.7, t, tc);
      dS.setTargetAtTime(state.delay * 0.8, t, tc);
      fbG.setTargetAtTime(Math.min(0.85, 0.25 + state.delay * 0.55 + (state.delayBoost || 0)), t, tc);
      dT.setTargetAtTime(Math.min(2.9, (60 / bpmNow) * state.delayTime), t, 0.05);
      vS.setTargetAtTime(state.reverb * 0.9, t, tc);
      const dk = Math.round(state.drive * 50), ck = Math.round(state.crush * 50);
      if (drive._k !== dk) { drive._k = dk; drive.curve = dk ? driveCurve(state.drive) : null; }
      if (crush._k !== ck) { crush._k = ck; crush.curve = ck ? crushCurve(state.crush) : null; }
      cL.setTargetAtTime(ck ? 18000 * Math.pow(0.2, state.crush) : 20000, t, tc);
      pG.setTargetAtTime(dk ? 1 - state.drive * 0.35 : 1, t, tc);
      mG.setTargetAtTime(state.master, t, tc);
    },
  };
  fx.set(fxState, bpm, true);
  return fx;
}

export function initAudio(fxState, bpm) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
  engine.ctx = ctx;
  engine.fx = buildChain(ctx, fxState, bpm);
  engine.input = engine.fx.input;
  engine.analyser = ctx.createAnalyser();
  engine.analyser.fftSize = 1024;
  engine.fx.master.connect(engine.analyser);
  engine.streamDest = ctx.createMediaStreamDestination();
  engine.fx.master.connect(engine.streamDest);
  return ctx;
}

// Egy pad megszólaltatása. Visszaadja a hangforrást (leállításhoz).
export function playPad(ctx, dest, pad, buffer, time, velocity = 1, semis = 0) {
  if (!buffer) return null;
  const buf = pad.reverse ? reversed(buffer) : buffer;
  const dur = buf.duration;
  let s0 = pad.start, s1 = pad.end;
  if (pad.reverse) { const a = 1 - s1, b = 1 - s0; s0 = a; s1 = b; }
  const offset = s0 * dur;
  const length = Math.max(0.005, (s1 - s0) * dur);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const rate = Math.pow(2, (pad.pitch + semis) / 12);
  src.playbackRate.value = rate;
  const g = ctx.createGain();
  const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  const level = pad.gain * velocity;
  const realLen = length / rate;
  // kattanásmentes fel- és lefutás, választható lecsengés
  const fadeOut = Math.min(realLen * 0.9, 0.004 + pad.release * realLen);
  g.gain.setValueAtTime(0, time);
  g.gain.linearRampToValueAtTime(level, time + 0.002);
  g.gain.setValueAtTime(level, Math.max(time + 0.002, time + realLen - fadeOut));
  g.gain.linearRampToValueAtTime(0, time + realLen);
  src.connect(g);
  if (pan) { pan.pan.value = pad.pan; g.connect(pan); pan.connect(dest); } else g.connect(dest);
  src.start(time, offset, length);
  src._gain = g;
  if (ctx === engine.ctx) {
    activeVoices.add(src);
    src.onended = () => activeVoices.delete(src);
  }
  return src;
}

export function stopVoice(ctx, src, when) {
  if (!src) return;
  const t = Math.max(when ?? ctx.currentTime, ctx.currentTime);
  try {
    src._gain.gain.cancelScheduledValues(t);
    src._gain.gain.setValueAtTime(src._gain.gain.value, t);
    src._gain.gain.linearRampToValueAtTime(0, t + 0.012);
    src.stop(t + 0.015);
  } catch (e) { /* már leállt */ }
}

export function click(ctx, time, accent) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = accent ? 1800 : 1200;
  g.gain.setValueAtTime(0.0001, time);
  g.gain.exponentialRampToValueAtTime(0.25, time + 0.001);
  g.gain.exponentialRampToValueAtTime(0.0001, time + 0.04);
  o.connect(g); g.connect(ctx.destination);
  o.start(time); o.stop(time + 0.05);
}

// Swinges lépésidő a ciklus elejétől számítva
export function stepOffset(step, stepDur, swing) {
  const base = step * stepDur;
  return step % 2 === 1 ? base + (2 * (swing / 100) - 1) * stepDur : base;
}

// --- Ütemező (lookahead) ---
export class Scheduler {
  constructor(getState, onStep) {
    this.getState = getState;
    this.onStep = onStep; // (step, time, patternIndex) => void, hangok ütemezése
    this.timer = null;
    this.playing = false;
    this.lookahead = 0.12;
    this.visual = []; // {step, time, pat}
  }
  start() {
    const ctx = engine.ctx;
    this.playing = true;
    this.step = 0;
    this.loopStart = ctx.currentTime + 0.06;
    this.prevLoopStart = this.loopStart;
    this.visual = [];
    this.tick();
    this.timer = setInterval(() => this.tick(), 25);
  }
  stop() {
    this.playing = false;
    clearInterval(this.timer);
    this.timer = null;
    this.visual = [];
  }
  stepDur() { return 60 / this.getState().bpm / 4; }
  tick() {
    const ctx = engine.ctx, st = this.getState();
    const sd = this.stepDur();
    while (true) {
      const t = this.loopStart + stepOffset(this.step, sd, st.swing);
      if (t > ctx.currentTime + this.lookahead) break;
      const pat = this.onStep(this.step, t);
      this.visual.push({ step: this.step, time: t, pat });
      this.step++;
      if (this.step >= 16) {
        this.step = 0;
        this.prevLoopStart = this.loopStart;
        this.loopStart += 16 * sd;
      }
    }
  }
  // Élő felvételhez: legközelebbi lépés és annak időpontja
  nearestStep(now) {
    const sd = this.stepDur();
    const base = now >= this.loopStart ? this.loopStart : this.prevLoopStart;
    let pos = Math.round((now - base) / sd);
    let time = base + pos * sd;
    pos = ((pos % 16) + 16) % 16;
    return { step: pos, time };
  }
  currentVisual(now) {
    let cur = null;
    while (this.visual.length && this.visual[0].time <= now) cur = this.visual.shift();
    return cur;
  }
}

// --- WAV kódoló ---
export function encodeWav(buffer) {
  const ch = Math.min(2, buffer.numberOfChannels), sr = buffer.sampleRate, n = buffer.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, sr, true); out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
  w(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const data = []; for (let c = 0; c < ch; c++) data.push(buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    const v = Math.max(-1, Math.min(1, data[c][i]));
    out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2;
  }
  return new Blob([out], { type: 'audio/wav' });
}

// --- Mikrofon / resample felvétel ---
export class Recorder {
  constructor() { this.rec = null; this.chunks = []; this.stream = null; }
  async start(source /* 'mic' | 'master' */) {
    if (source === 'mic') {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } else {
      this.stream = engine.streamDest.stream;
    }
    this.source = source;
    this.chunks = [];
    this.rec = new MediaRecorder(this.stream);
    this.rec.ondataavailable = e => e.data.size && this.chunks.push(e.data);
    this.rec.start();
  }
  stop() {
    return new Promise(resolve => {
      this.rec.onstop = async () => {
        if (this.source === 'mic') this.stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(this.chunks, { type: this.rec.mimeType });
        const ab = await blob.arrayBuffer();
        try { resolve(await engine.ctx.decodeAudioData(ab)); } catch (e) { resolve(null); }
      };
      this.rec.stop();
    });
  }
}

// Csend levágása az elejéről és a végéről; [start, end] arány
export function autoTrim(buf, threshold = 0.02) {
  const d = buf.getChannelData(0), n = d.length;
  let a = 0, b = n - 1;
  while (a < n && Math.abs(d[a]) < threshold) a++;
  while (b > a && Math.abs(d[b]) < threshold * 0.5) b--;
  if (a >= b) return [0, 1];
  a = Math.max(0, a - Math.floor(buf.sampleRate * 0.005));
  b = Math.min(n - 1, b + Math.floor(buf.sampleRate * 0.05));
  return [a / n, (b + 1) / n];
}

// Ütés-detektálás szeleteléshez: energiaugrások, max N szelet
export function detectOnsets(buf, start, end, maxSlices) {
  const d = buf.getChannelData(0), sr = buf.sampleRate;
  const i0 = Math.floor(start * d.length), i1 = Math.floor(end * d.length);
  const hop = 512, win = 1024;
  const energies = [];
  for (let i = i0; i + win < i1; i += hop) {
    let e = 0; for (let j = 0; j < win; j++) e += d[i + j] * d[i + j];
    energies.push({ i, e: Math.sqrt(e / win) });
  }
  const flux = energies.map((x, k) => ({ i: x.i, f: k ? Math.max(0, x.e - energies[k - 1].e) : x.e }));
  const minGap = Math.floor(sr * 0.06);
  const sorted = [...flux].sort((a, b) => b.f - a.f);
  const maxF = sorted[0]?.f || 0;
  const picks = [];
  for (const x of sorted) {
    if (x.f < maxF * 0.12) break;
    if (picks.every(p => Math.abs(p - x.i) > minGap)) picks.push(x.i);
    if (picks.length >= maxSlices) break;
  }
  if (!picks.some(p => p - i0 < minGap)) picks.push(i0);
  picks.sort((a, b) => a - b);
  return picks.slice(0, maxSlices).map(p => Math.max(i0, p - 64) / d.length);
}
