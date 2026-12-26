/* LUDO — central audio manager (deterministic Web Audio pipeline).

   ONE audio path, ONE AudioContext, created and resumed on the first gesture:
   1. Sound effects (sfx) — every file in ./sounds (16-bit WAV) is fetched and decoded to an
      AudioBuffer ONCE at load. Playback uses only those buffers. If a file is missing or fails
      to decode, its fallback is rendered ONCE into an AudioBuffer with an OfflineAudioContext
      at the context sample rate (never live oscillators during play). One event never mixes a
      file and a fallback.
   2. Background music (music) — two seamlessly looping arrangements in ./sounds
      (music-menu.mp3 and music-game.mp3, MP3 so iPhone Safari can decode them). Menu and
      gameplay music crossfade smoothly; major game sounds gently duck the music.

   Every asset URL carries ?v=BUILD so a cached old file can never be served. Open the page
   with ?debug=1 to see a panel with each sound, its source (file or fallback), duration and
   the AudioContext sample rate, plus a Play button per sound.

   SFX and music have separate on/off switches and separate volume controls, and muting one
   never silences the other. Public API never throws; errors are logged with console.warn. */

/* Bump BUILD whenever a sound, style or script changes: it is added to every asset URL. */
export const BUILD = '20261226-r10';
const assetUrl = function (rel) { return rel + '?v=' + BUILD; };
/* ---------- helpers ---------- */
const clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
const rnd = function () { return Math.random(); };
const perf = (typeof performance !== 'undefined' && performance.now)
  ? function () { return performance.now(); }
  : function () { return Date.now(); };
const warn = function (e) { try { console.warn('[audio]', e && e.message ? e.message : e); } catch (x) { /* ignore */ } };
const dbToLin = function (db) { return Math.pow(10, db / 20); };

/* ---------- sound catalogue ---------- */
/* Target peak level in dBFS at 100 % SFX volume (master limiter protects overlaps). */
const SAMPLE_DB = {
  'dice-roll-1': -10, 'dice-roll-2': -10, 'dice-roll-3': -10,
  'dice-bounce-1': -13, 'dice-bounce-2': -13,
  'dice-settle-1': -10, 'dice-settle-2': -10,
  'step-1': -17, 'step-2': -17, 'step-3': -17,
  'place': -15, 'enter': -15,
  'home': -12,
  'capture': -6.5, 'capture-return': -11.5,
  'prisoner-free': -15.5,
  'six': -15.5, 'bonus': -16.5, 'your-turn': -17,
  'blocked': -17, 'pass': -20.5,
  'win': -9, 'lose': -15.5,
  'game-start': -12.5,
  'ui-tap': -21, 'ui-select': -20, 'ui-on': -20, 'ui-off': -20,
  'fan': -20, 'pulse': -19
};
const SAMPLE_NAMES = Object.keys(SAMPLE_DB);

/* Event name -> sample base name. */
const SAMPLE_FOR = {
  tap: 'ui-tap', on: 'ui-on', off: 'ui-off', select: 'ui-select', fan: 'fan', pulse: 'pulse', test: 'place',
  hop: 'step-1', enter: 'enter', homeLane: 'step-1', place: 'place',
  diceSettle: 'dice-settle-1', diceImpact: 'dice-settle-1',
  capture: 'capture', captureReturn: 'capture-return', free: 'prisoner-free',
  home: 'home', bonus: 'bonus', six: 'six', turn: 'your-turn',
  blocked: 'blocked', invalid: 'blocked', blockade: 'blocked', pass: 'pass',
  win: 'win', lose: 'lose',
  matchStart: 'game-start', gameStart: 'game-start'
};
/* Rotating variants so repeated moves and rolls never sound identical. */
const VARIANTS = {
  hop: ['step-1', 'step-2', 'step-3'],
  diceSettle: ['dice-settle-1', 'dice-settle-2'],
  diceImpact: ['dice-settle-1', 'dice-settle-2']
};
const RATE = {
  tap: [0.96, 1.04], on: [0.98, 1.02], off: [0.98, 1.02], select: [0.98, 1.03],
  fan: [0.96, 1.04], pulse: [0.99, 1.01], test: [1, 1],
  hop: [0.975, 1.025], enter: [0.985, 1.015], place: [0.985, 1.015], homeLane: [0.98, 1.02],
  diceSettle: [0.985, 1.015], diceImpact: [0.985, 1.015],
  capture: [0.98, 1.02], captureReturn: [0.98, 1.02], free: [0.98, 1.02],
  home: [0.99, 1.01], bonus: [0.985, 1.015], six: [0.985, 1.015],
  turn: [0.99, 1.01], blocked: [0.98, 1.02], invalid: [1.02, 1.06], blockade: [0.97, 1.03],
  pass: [0.985, 1.015], win: [1, 1], lose: [1, 1], matchStart: [1, 1], gameStart: [1, 1]
};

/* Fallback-synth trims: measured so each fallback lands near the same level as its sample. */
const CAL = {
  tap: 0.304, on: 0.260, off: 0.300, select: 0.310, fan: 0.310, pulse: 0.450, test: 0.36,
  hop: 0.330, enter: 0.317, homeLane: 0.280, place: 0.32,
  diceRoll: 1.18, diceSettle: 0.566, diceImpact: 0.62,
  capture: 0.424, captureReturn: 0.30, free: 0.349, home: 0.391, bonus: 0.379, six: 0.42, turn: 0.506,
  pass: 0.462, blocked: 0.543, invalid: 0.646, blockade: 0.591,
  win: 0.406, lose: 0.635, matchStart: 0.515, gameStart: 0.40
};

const ALIAS = {
  rollDice: 'diceRoll', landDice: 'diceSettle', impact: 'diceImpact',
  dicePulse: 'pulse', lane: 'homeLane', homeColumn: 'homeLane', passTurn: 'pass',
  'match-start': 'matchStart', 'game-start': 'gameStart', 'capture-return': 'captureReturn',
  'your-turn': 'turn', 'dice-settle': 'diceSettle', 'dice-impact': 'diceImpact'
};
const MAJOR = {
  capture: 1, free: 1, home: 1, homeLane: 1, bonus: 1, turn: 1, invalid: 1, blockade: 1,
  win: 1, lose: 1, diceRoll: 1, diceSettle: 1, diceImpact: 1, enter: 1, place: 1, pass: 1, test: 1,
  matchStart: 1, gameStart: 1, six: 1
};
const UI = { tap: 1, on: 1, off: 1, select: 1, fan: 1, pulse: 1 };
/* Music ducking [level, hold seconds] for key game sounds (so they never get buried). */
const DUCK = {
  win: [0.32, 3.4], lose: [0.42, 2.4], gameStart: [0.55, 1.8], matchStart: [0.6, 1.4],
  capture: [0.62, 0.42], home: [0.64, 0.5], six: [0.76, 0.28], bonus: [0.8, 0.25],
  diceSettle: [0.68, 0.28], diceImpact: [0.74, 0.22], free: [0.78, 0.3], turn: [0.84, 0.25],
  default: [0.8, 0.22]
};

/* ---------- state ---------- */
const S = {
  ctx: null, g: null,
  sfxOn: true, masterVol: 0.9,
  gain: { sfx: 0.95, ui: 0.76 },
  active: [], noise: null,
  gestured: false, iosDone: false, media: null, listeners: false,
  chip: null, loaded: false,
  bufs: {}, fallbacks: {}, sources: {}, failed: [], loadStarted: false, loadPromise: null, loadProgress: null,
  stepRot: 0, settleRot: 0, rollRot: 0, bounceRot: 0,
  music: {
    enabled: true, volume: 0.40, want: null,
    bufs: {}, loading: {}, tracks: {}, preloadStarted: false, preloadPromise: null
  }
};

function logErr(e) { warn(e); }

/* ---------- tiny silent WAV (keeps the iOS media channel alive, ringer switch on) ---------- */
let SILENT_WAV = '';
(function () {
  try {
    const sr = 8000, n = 160, buf = new ArrayBuffer(44 + n), dv = new DataView(buf);
    const wr = function (o, s) { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    wr(0, 'RIFF'); dv.setUint32(4, 36 + n, true); wr(8, 'WAVE'); wr(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, sr, true); dv.setUint32(28, sr, true); dv.setUint16(32, 1, true);
    dv.setUint16(34, 8, true); wr(36, 'data'); dv.setUint32(40, n, true);
    for (let i = 0; i < n; i++) dv.setUint8(44 + i, 128);
    let bin = ''; const u8 = new Uint8Array(buf);
    for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
    SILENT_WAV = 'data:audio/wav;base64,' + btoa(bin);
  } catch (e) { /* ignore */ }
})();

function setupIOSMedia() {
  if (S.iosDone) return;
  S.iosDone = true;
  try { if (typeof navigator !== 'undefined' && navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* ignore */ }
  try {
    if (typeof Audio === 'function' && SILENT_WAV) {
      if (!S.media) {
        const a = new Audio();
        a.loop = true; a.volume = 0.001; a.preload = 'auto';
        try { a.setAttribute('playsinline', ''); a.setAttribute('webkit-playsinline', ''); } catch (e2) { /* ignore */ }
        a.src = SILENT_WAV;
        S.media = a;
      }
      const pr = S.media.play();
      if (pr && pr.catch) pr.catch(function () { /* needs a gesture, retry next time */ });
    }
  } catch (e) { /* ignore */ }
}

/* ---------- audio graph ---------- */
function makeNoise(ctx) {
  const len = Math.floor(ctx.sampleRate * 2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = rnd() * 2 - 1;
  return buf;
}
function mkGain(ctx, v) { const g = ctx.createGain(); g.gain.value = v; return g; }

/* SFX bus: gate -> soft glue -> limiter.  Music bus: volume -> duck -> limiter.
   The two paths meet only at the final limiter, so muting or changing one never affects the other. */
function buildGraph(ctx, offline) {
  const g = { offline: !!offline, fallback: false };
  g.bus = mkGain(ctx, 1);
  g.sfxBus = mkGain(ctx, offline ? 1 : S.gain.sfx);
  g.uiBus = mkGain(ctx, offline ? 1 : S.gain.ui);
  g.major = mkGain(ctx, 1);
  g.minor = mkGain(ctx, 1);
  g.major.connect(g.sfxBus);
  g.minor.connect(g.sfxBus);
  g.uiBus.connect(g.sfxBus);
  g.sfxGate = mkGain(ctx, offline ? 1 : (S.sfxOn ? 1 : 0));
  g.sfxBus.connect(g.sfxGate);
  g.sfxGate.connect(g.bus);
  g.comp = ctx.createDynamicsCompressor();
  g.comp.threshold.value = -6; g.comp.knee.value = 8; g.comp.ratio.value = 3;
  g.comp.attack.value = 0.002; g.comp.release.value = 0.12;
  g.limiter = ctx.createDynamicsCompressor();
  g.limiter.threshold.value = -1.5; g.limiter.knee.value = 0; g.limiter.ratio.value = 20;
  g.limiter.attack.value = 0.001; g.limiter.release.value = 0.04;
  g.musicVol = mkGain(ctx, offline ? 1 : S.music.volume);
  g.musicDuck = mkGain(ctx, 1);
  g.musicVol.connect(g.musicDuck);
  g.musicDuck.connect(g.limiter);
  g.master = mkGain(ctx, offline ? 1 : S.masterVol);
  g.analyser = null;
  if (typeof ctx.createAnalyser === 'function') {
    try { g.analyser = ctx.createAnalyser(); g.analyser.fftSize = 2048; } catch (e) { g.analyser = null; }
  }
  g.bus.connect(g.comp);
  g.comp.connect(g.limiter);
  g.limiter.connect(g.master);
  if (g.analyser) { g.master.connect(g.analyser); g.analyser.connect(ctx.destination); }
  else g.master.connect(ctx.destination);
  return g;
}

function audioCtor() {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || window.webkitAudioContext || null;
}

function ensureCtx() {
  if (S.ctx) return S.ctx;
  const Ctor = audioCtor();
  if (!Ctor) return null;
  try { S.ctx = new Ctor({ latencyHint: 'interactive' }); }
  catch (e) {
    try { S.ctx = new Ctor(); } catch (e2) { logErr(e2); S.ctx = null; return null; }
  }
  try { S.noise = makeNoise(S.ctx); } catch (e) { logErr(e); S.noise = null; }
  try { S.g = buildGraph(S.ctx, false); }
  catch (e) { logErr(e); S.g = null; }
  try { if (S.g && S.g.master) S.g.master.gain.value = S.masterVol; } catch (e) { /* ignore */ }
  try {
    S.ctx.onstatechange = function () {
      if (!S.ctx) return;
      if (S.ctx.state === 'running') { hideChip(); kickOffLoad(); preloadMusic(); applyMusic(); }
      else if (S.gestured && S.sfxOn) showChip();
    };
  } catch (e) { /* ignore */ }
  return S.ctx;
}

function contextReady() {
  const ctx = S.ctx;
  if (!ctx) return false;
  if (ctx.state === 'suspended' && ctx.resume) {
    try { const p = ctx.resume(); if (p && p.catch) p.catch(function () { /* ignore */ }); } catch (e) { /* ignore */ }
  }
  return ctx.state === 'running';
}

/* ---------- sample loading: fetch + decode once, all before play ---------- */
function decodeBuffer(ctx, ab) {
  return new Promise(function (resolve, reject) {
    let settled = false;
    const ok = function (b) { if (!settled) { settled = true; resolve(b); } };
    const bad = function (e) { if (!settled) { settled = true; reject(e || new Error('decode failed')); } };
    try {
      const p = ctx.decodeAudioData(ab, ok, bad);
      if (p && p.then) p.then(ok, bad);
    } catch (e) { bad(e); }
  });
}
function bufferPeak(buf) {
  let peak = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) { const a = d[i] < 0 ? -d[i] : d[i]; if (a > peak) peak = a; }
  }
  return peak;
}

/* ---------- offline fallback rendering (once, at load) ---------- */
function offlineCtor() {
  if (typeof window === 'undefined') return null;
  return window.OfflineAudioContext || window.webkitOfflineAudioContext || null;
}
/* Every event key that can be played (computed lazily: SYNTH is declared later). */
function eventKeys() { return Object.keys(SYNTH); }
function targetDbFor(key) {
  const nm = key === 'diceRoll' ? 'dice-roll-1' : (SAMPLE_FOR[key] || (VARIANTS[key] && VARIANTS[key][0]) || key);
  return SAMPLE_DB[nm] == null ? -12 : SAMPLE_DB[nm];
}
/* Length of each pre-rendered fallback buffer, in seconds: just the dry sound plus a short tail. */
const FALLBACK_SECS = {
  tap: 0.14, select: 0.14, pass: 0.14, on: 0.2, off: 0.2,
  hop: 0.17, homeLane: 0.17, enter: 0.17, test: 0.26, place: 0.3,
  diceRoll: 0.42, diceSettle: 0.42, diceImpact: 0.42,
  capture: 0.5, captureReturn: 0.36, free: 0.42, blocked: 0.28, invalid: 0.28, blockade: 0.28,
  fan: 0.55, pulse: 0.85, six: 1.05, bonus: 0.75, turn: 1.25, home: 1.35,
  win: 3.6, lose: 2.4, gameStart: 2.3, matchStart: 1.8
};
function fallbackSeconds(key) {
  return FALLBACK_SECS[key] || 0.4;
}
/* Render one event's fallback into an AudioBuffer through the same bus + limiter, then
   normalise its peak to the same target level as the recorded sample. Runs once. */
function renderFallback(key) {
  const OC = offlineCtor();
  if (!OC || !SYNTH[key]) return Promise.resolve(null);
  const sr = S.ctx ? S.ctx.sampleRate : 44100;
  const secs = fallbackSeconds(key);
  let octx;
  try { octx = new OC(2, Math.ceil(sr * secs), sr); } catch (e) { try { octx = new OC(2, Math.ceil(sr * secs), 44100); } catch (e2) { return Promise.resolve(null); } }
  const g = buildGraph(octx, true);
  const out = mkGain(octx, CAL[key] == null ? 1 : CAL[key]);
  out.connect(UI[key] ? g.uiBus : g.major);
  try {
    SYNTH[key](octx, out, 0.05, key === 'diceRoll' ? { ms: 300 } : {});
  } catch (e) { logErr(e); return Promise.resolve(null); }
  return octx.startRendering().then(function (buf) {
    const peak = bufferPeak(buf);
    const target = dbToLin(targetDbFor(key));
    const gain = peak > 0.0001 ? clamp(target / peak, 0.01, 12) : 1;
    const entry = { buffer: buf, gain: gain, source: 'fallback' };
    S.fallbacks[key] = entry;
    S.sources[key] = { source: 'fallback', name: key, duration: buf.duration, sampleRate: buf.sampleRate };
    return entry;
  }).catch(function (e) { logErr(e); return null; });
}

function kickOffLoad() {
  const ctx = S.ctx;
  if (!ctx) return Promise.resolve();
  preloadMusic();
  if (S.loadStarted) return S.loadPromise || Promise.resolve();
  S.loadStarted = true;
  let done = 0;
  const total = SAMPLE_NAMES.length;
  const report = function () {
    S.loadProgress = total ? done / total : 1;
    try { if (typeof S.loadCb === 'function') S.loadCb(S.loadProgress); } catch (e) { /* ignore */ }
  };
  S.loadPromise = Promise.all(SAMPLE_NAMES.map(function (name) {
    const url = assetUrl(name + '.wav');
    return fetch(url).then(function (res) {
      if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : '?') + ' for ' + url);
      return res.arrayBuffer();
    }).then(function (ab) {
      return decodeBuffer(ctx, ab);
    }).then(function (buf) {
      if (!buf || !buf.length) throw new Error('empty ' + url);
      const peak = bufferPeak(buf);
      const target = dbToLin(SAMPLE_DB[name] == null ? -12 : SAMPLE_DB[name]);
      S.bufs[name] = { buffer: buf, gain: peak > 0.0001 ? clamp(target / peak, 0.01, 12) : 1, source: 'file' };
      S.sources[name] = { source: 'file', name: name, duration: buf.duration, sampleRate: buf.sampleRate };
    }).catch(function (e) {
      S.bufs[name] = null;
      S.failed.push(name);
      warn('failed to load ' + url + ' (' + (e && e.message ? e.message : e) + ') — using the pre-rendered fallback');
    }).then(function () { done++; report(); });
  })).then(function () {
    /* Render the fallback for every event that has no usable file, once, into a buffer. */
    const need = eventKeys().filter(function (key) {
      if (key === 'diceRoll') return !availableVariants(['dice-roll-1', 'dice-roll-2', 'dice-roll-3']).length;
      const nm = SAMPLE_FOR[key] || (VARIANTS[key] && VARIANTS[key][0]);
      return !nm || !(S.bufs[nm] && S.bufs[nm].buffer);
    });
    return Promise.all(need.map(function (key) { return renderFallback(key); }));
  }).then(function () {
    S.loaded = true;
    report();
    const files = SAMPLE_NAMES.filter(function (k) { return !!(S.bufs[k] && S.bufs[k].buffer); }).length;
    try {
      console.info('[audio] ready · build ' + BUILD + ' · sampleRate ' + ctx.sampleRate + ' Hz · files ' + files + '/' + SAMPLE_NAMES.length + ' · fallbacks ' + Object.keys(S.fallbacks).length + ' · music ' + (S.music.bufs.menu ? 'menu ' : '') + (S.music.bufs.game ? 'game' : ''));
    } catch (e) { /* ignore */ }
    refreshDebugPanel();
  }).catch(function (e) { logErr(e); S.loaded = true; });
  return S.loadPromise;
}

/* ---------- "Tap to enable sound" round button (lives in the header) ---------- */
function showChip() {
  if (S.sfxOn === false || typeof document === 'undefined' || !document.body) return;
  try {
    if (!S.chip || !S.chip.isConnected) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sound-chip';
      b.setAttribute('aria-label', 'Tap to enable sound');
      b.title = 'Tap to enable sound';
      b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z" fill="currentColor"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.6 7.6 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
      b.addEventListener('click', function (ev) { ev.stopPropagation(); unlockNow(); }, true);
      const bar = document.getElementById('topbar'), snd = document.getElementById('soundBtn');
      if (bar && snd && snd.parentNode === bar) bar.insertBefore(b, snd);
      else document.body.appendChild(b);
      S.chip = b;
    }
    S.chip.hidden = false;
  } catch (e) { /* ignore */ }
}
function hideChip() {
  try { if (S.chip) S.chip.hidden = true; } catch (e) { /* ignore */ }
}

/* ---------- voice bookkeeping ---------- */
function pruneActive() {
  const now = S.ctx ? S.ctx.currentTime : 0;
  if (!S.active.length) return;
  S.active = S.active.filter(function (r) { return r.end > now - 0.15; });
}
function countSource(ctx, src, endT, major) {
  if (ctx !== S.ctx) return;
  const rec = {
    src: src, end: endT, major: major !== false,
    stop: function () { try { src.stop(); } catch (e) { /* ignore */ } }
  };
  S.active.push(rec);
  try {
    src.onended = function () {
      const i = S.active.indexOf(rec);
      if (i >= 0) S.active.splice(i, 1);
      try { src.disconnect(); } catch (e) { /* ignore */ }
    };
  } catch (e) { /* ignore */ }
}
function cutMinors() {
  const minors = S.active.filter(function (r) { return !r.major; });
  minors.sort(function (a, b) { return a.end - b.end; });
  while (S.active.length >= 150 && minors.length) {
    const r = minors.shift();
    r.stop();
    const i = S.active.indexOf(r);
    if (i >= 0) S.active.splice(i, 1);
  }
}
function duckMinor(now, dur) {
  try {
    const p = S.g && S.g.minor && S.g.minor.gain;
    if (!p) return;
    const d = clamp(dur || 0.3, 0.16, 0.7);
    p.cancelScheduledValues(now);
    p.setValueAtTime(1, now);
    p.linearRampToValueAtTime(0.45, now + 0.02);
    p.setTargetAtTime(1, now + d, 0.08);
  } catch (e) { /* ignore */ }
}
function duckMusic(amount, hold) {
  try {
    const ctx = S.ctx, g = S.g;
    if (!ctx || !g || !g.musicDuck) return;
    const p = g.musicDuck.gain;
    const now = ctx.currentTime;
    let cur = 1;
    try { cur = p.value; } catch (e) { cur = 1; }
    p.cancelScheduledValues(now);
    p.setValueAtTime(cur, now);
    p.linearRampToValueAtTime(clamp(amount, 0, 1), now + 0.035);
    p.setTargetAtTime(1, now + Math.max(0.07, hold || 0.2), 0.3);
  } catch (e) { /* ignore */ }
}

/* ---------- physical-model primitives (used when sample files are missing) ---------- */
function partial(ctx, out, t, o) {
  try {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const f = Math.max(20, o.freq || 440);
    osc.frequency.setValueAtTime(f, t);
    if (o.arch && o.arch.length) {
      for (let i = 0; i < o.arch.length; i++) {
        const a = o.arch[i];
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, f * a.m), t + Math.max(0.001, a.t));
      }
    } else if (o.endFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.endFreq), t + Math.max(0.005, o.decay || 0.1));
    }
    const g = ctx.createGain();
    const peak = Math.max(0.0002, o.peak == null ? 0.3 : o.peak);
    const atk = Math.max(0.0004, o.attack == null ? 0.001 : o.attack);
    const dec = Math.max(0.012, o.decay || 0.1);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
    g.gain.linearRampToValueAtTime(0, t + dec + 0.003);
    osc.connect(g); g.connect(out);
    osc.start(t); osc.stop(t + dec + 0.02);
    countSource(ctx, osc, t + dec + 0.02, o.major);
  } catch (e) { logErr(e); }
}
function noiseHit(ctx, out, t, o) {
  try {
    const dur = Math.max(0.002, o.dur || 0.006);
    const src = ctx.createBufferSource();
    src.buffer = (ctx === S.ctx && S.noise) ? S.noise : makeNoise(ctx);
    const fl = ctx.createBiquadFilter();
    fl.type = o.type || 'bandpass';
    fl.frequency.setValueAtTime(Math.max(30, o.freq || 2000), t);
    if (o.endFreq) fl.frequency.exponentialRampToValueAtTime(Math.max(30, o.endFreq), t + dur);
    fl.Q.value = o.q == null ? 1 : o.q;
    const g = ctx.createGain();
    const peak = Math.max(0.0002, o.gain == null ? 0.3 : o.gain);
    const atk = Math.min(dur * 0.45, o.attack == null ? 0.0005 : o.attack);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + Math.max(0.0002, atk));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.002);
    src.connect(fl); fl.connect(g); g.connect(out);
    src.start(t, rnd() * 1.5, Math.min(1.9, dur + 0.015));
    countSource(ctx, src, t + dur + 0.02, o.major);
  } catch (e) { logErr(e); }
}
function woodTock(ctx, out, t, o) {
  const f = o.freq || 500;
  const g0 = o.gain == null ? 0.36 : o.gain;
  const len = o.len || 0.105;
  const bright = o.bright == null ? 1 : o.bright;
  const ratios = [1, 2.4, 4.1, 6.3];
  const amps = [1, 0.46 * bright, 0.24 * bright, 0.11 * bright];
  const decs = [len, len * 0.64, len * 0.44, len * 0.3];
  for (let i = 0; i < 4; i++) {
    const fq = f * ratios[i];
    if (fq > 4400) continue;
    partial(ctx, out, t, {
      freq: fq, peak: g0 * amps[i], attack: 0.001, decay: decs[i],
      arch: [{ t: i === 0 ? 0.02 : 0.012, m: 1.34 }, { t: Math.min(len, 0.1), m: 1.0 }]
    });
  }
  noiseHit(ctx, out, t, { dur: 0.004, freq: Math.min(4000, f * 5.6), q: 1.2, gain: g0 * 0.5, attack: 0.0003 });
}
function woodKnock(ctx, out, t, o) {
  const g0 = o.gain == null ? 0.8 : o.gain;
  woodTock(ctx, out, t, { freq: o.freq || 200, gain: g0 * 0.72, len: o.len || 0.12, bright: 0.75 });
  partial(ctx, out, t, { freq: (o.freq || 200) * 0.46, peak: g0 * 0.5, attack: 0.0015, decay: 0.18 });
  noiseHit(ctx, out, t, { dur: 0.014, freq: 1300, q: 1.0, gain: g0 * 0.4, attack: 0.0004 });
}
function thud(ctx, out, t, o) {
  const g0 = o.gain == null ? 0.7 : o.gain;
  const f = o.freq || 120;
  const d = o.len || 0.3;
  partial(ctx, out, t, { freq: f, endFreq: f * 0.55, peak: g0, attack: 0.004, decay: d });
  noiseHit(ctx, out, t, { dur: Math.min(0.06, d * 0.4), freq: 260, q: 0.7, type: 'lowpass', gain: g0 * 0.5, attack: 0.002 });
}
function dullThud(ctx, out, t, o) {
  const g0 = o.gain == null ? 0.6 : o.gain;
  const f = o.freq || 120;
  const d = o.len || 0.1;
  partial(ctx, out, t, { freq: f, endFreq: f * 0.7, peak: g0, attack: 0.003, decay: d });
  noiseHit(ctx, out, t, { dur: 0.022, freq: 420, q: 0.8, type: 'lowpass', gain: g0 * 0.4, attack: 0.001 });
}
function mutedTap(ctx, out, t, o) {
  const g0 = o.gain == null ? 0.35 : o.gain;
  const f = o.freq || 330;
  const d = o.len || 0.1;
  partial(ctx, out, t, { freq: f, peak: g0, attack: 0.002, decay: d });
  partial(ctx, out, t, { freq: f * 2.1, peak: g0 * 0.25, attack: 0.002, decay: d * 0.5 });
  noiseHit(ctx, out, t, { dur: 0.009, freq: 650, q: 0.9, type: 'lowpass', gain: g0 * 0.4 });
}
function ceramicClick(ctx, out, t, o) {
  const g0 = o.gain == null ? 0.4 : o.gain;
  const f = o.freq || 1300;
  partial(ctx, out, t, { freq: f, peak: g0, attack: 0.001, decay: 0.09 });
  partial(ctx, out, t, { freq: f * 2.76, peak: g0 * 0.4, attack: 0.001, decay: 0.045 });
  noiseHit(ctx, out, t, { dur: 0.006, freq: Math.min(6000, f * 2.4), q: 2.0, gain: g0 * 0.5, attack: 0.0004 });
}
function mallet(ctx, out, t, o) {
  const g0 = o.gain == null ? 0.3 : o.gain;
  const f = o.freq || 523.25;
  const len = o.len || 0.4;
  partial(ctx, out, t, { freq: f, peak: g0, attack: 0.002, decay: len });
  partial(ctx, out, t, { freq: f * 4, peak: g0 * 0.26, attack: 0.001, decay: len * 0.2 });
  partial(ctx, out, t, { freq: f * 9.2, peak: g0 * 0.09, attack: 0.001, decay: len * 0.09 });
  noiseHit(ctx, out, t, { dur: 0.006, freq: Math.min(5000, f * 3), q: 1.0, gain: g0 * 0.22, attack: 0.0004 });
}
function diceClack(ctx, out, t, o) {
  const g0 = o.gain == null ? 0.6 : o.gain;
  const body = o.body || (1300 + rnd() * 900);
  partial(ctx, out, t, { freq: 130 + rnd() * 50, peak: g0 * 0.5, attack: 0.001, decay: 0.055 });
  noiseHit(ctx, out, t, { dur: 0.012, freq: body, q: 2.2, gain: g0 * 0.8, attack: 0.0005 });
  woodTock(ctx, out, t, { freq: 560 + rnd() * 160, gain: g0 * 0.55, len: 0.05, bright: 1.25 });
}
function diceRattle(ctx, out, t, o) {
  const dur = o.dur || 0.28;
  const count = o.count || 34;
  const g0 = o.gain == null ? 0.5 : o.gain;
  for (let i = 0; i < count; i++) {
    const at = t + rnd() * Math.max(0.01, dur - 0.008);
    const body = 600 + rnd() * 5400;
    const d = 0.003 + rnd() * 0.005;
    const amp = g0 * (0.35 + rnd() * 0.65);
    noiseHit(ctx, out, at, { dur: d, freq: body, q: 4 + rnd() * 5, gain: amp, attack: 0.0004 });
    partial(ctx, out, at, { freq: body * (0.42 + rnd() * 0.2), peak: amp * 0.35, attack: 0.0006, decay: d * 2.4 });
  }
}
function uiClick(ctx, out, t, o) {
  const g0 = o.gain == null ? 0.5 : o.gain;
  const f = o.freq || 1500;
  partial(ctx, out, t, { freq: f, endFreq: f * 0.62, peak: g0, attack: 0.0008, decay: 0.04 });
  noiseHit(ctx, out, t, { dur: 0.009, freq: 3200, q: 1.2, gain: g0 * 0.55, attack: 0.0004 });
}
function whoosh(ctx, out, t, o) {
  try {
    const dur = o.len || 0.55;
    const g0 = o.gain == null ? 0.3 : o.gain;
    const src = ctx.createBufferSource();
    src.buffer = (ctx === S.ctx && S.noise) ? S.noise : makeNoise(ctx);
    const fl = ctx.createBiquadFilter();
    fl.type = 'bandpass'; fl.Q.value = 0.7;
    fl.frequency.setValueAtTime(o.f0 || 420, t);
    fl.frequency.exponentialRampToValueAtTime(o.f1 || 2600, t + dur * 0.55);
    fl.frequency.exponentialRampToValueAtTime(o.f2 || 900, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(g0, t + dur * 0.32);
    g.gain.linearRampToValueAtTime(g0 * 0.7, t + dur * 0.62);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.01);
    src.connect(fl); fl.connect(g); g.connect(out);
    src.start(t, rnd() * 0.8, Math.min(1.9, dur + 0.03));
    countSource(ctx, src, t + dur + 0.03, true);
  } catch (e) { logErr(e); }
}

/* ---------- event synths (used only when a sample file is missing) ---------- */
function winFallback(c, o, t) {
  const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98];
  notes.forEach(function (f, i) {
    mallet(c, o, t + i * 0.095, { freq: f, gain: 0.26 + i * 0.012, len: i === notes.length - 1 ? 0.7 : 0.34 });
  });
  [523.25, 659.25, 783.99, 1046.5].forEach(function (f) {
    mallet(c, o, t + 0.62, { freq: f, gain: 0.19, len: 0.95 });
  });
}
function diceSettleFallback(c, o, t) {
  diceClack(c, o, t, { gain: 0.62, body: 1650 });
  diceClack(c, o, t + 0.055, { gain: 0.42, body: 2100 });
  diceClack(c, o, t + 0.12, { gain: 0.22, body: 1450 });
}

const SYNTH = {
  tap: function (c, o, t) { uiClick(c, o, t, { freq: 1500, gain: 0.5 }); },
  on: function (c, o, t) { uiClick(c, o, t, { freq: 1750, gain: 0.5 }); },
  off: function (c, o, t) { uiClick(c, o, t, { freq: 1150, gain: 0.5 }); },
  select: function (c, o, t) { uiClick(c, o, t, { freq: 1650, gain: 0.45 }); },
  fan: function (c, o, t) {
    uiClick(c, o, t, { freq: 1400, gain: 0.4 });
    uiClick(c, o, t + 0.045, { freq: 1900, gain: 0.34 });
  },
  pulse: function (c, o, t) { uiClick(c, o, t, { freq: 2100, gain: 0.3 }); },
  test: function (c, o, t) { woodTock(c, o, t, { freq: 470, gain: 0.34, len: 0.105 }); },
  hop: function (c, o, t) { woodTock(c, o, t, { freq: 505 * (0.98 + rnd() * 0.04), gain: 0.32, len: 0.085 }); },
  place: function (c, o, t) {
    woodTock(c, o, t, { freq: 460, gain: 0.34, len: 0.11 });
    woodTock(c, o, t + 0.02, { freq: 520, gain: 0.16, len: 0.08 });
  },
  enter: function (c, o, t) {
    woodTock(c, o, t, { freq: 600, gain: 0.32, len: 0.1 });
    woodTock(c, o, t + 0.017, { freq: 650, gain: 0.18, len: 0.085 });
  },
  homeLane: function (c, o, t) {
    woodTock(c, o, t, { freq: 560, gain: 0.3, len: 0.1 });
    woodTock(c, o, t + 0.085, { freq: 700, gain: 0.28, len: 0.1 });
  },
  diceRoll: function (c, o, t, p) {
    const ms = p.ms != null ? Number(p.ms) : 1080;
    const total = isFinite(ms) ? Math.max(200, ms) : 1080;
    diceRattle(c, o, t, { dur: Math.min(0.42, total / 3000), gain: 0.5, count: 30 });
    if (total > 520) diceRattle(c, o, t + 0.26, { dur: Math.min(0.30, total / 4200), gain: 0.4, count: 22 });
    if (total > 700) {
      const b0 = Math.max(0.45, total / 1000 - 0.34);
      diceClack(c, o, t + b0, { gain: 0.32, body: 1700 });
      diceClack(c, o, t + b0 + 0.12, { gain: 0.22, body: 2000 });
      diceClack(c, o, t + b0 + 0.21, { gain: 0.14, body: 1550 });
    }
  },
  diceSettle: function (c, o, t) { diceSettleFallback(c, o, t); },
  diceImpact: function (c, o, t) { diceClack(c, o, t, { gain: 0.55, body: 1700 }); },
  capture: function (c, o, t) {
    woodKnock(c, o, t, { freq: 205, gain: 0.72, len: 0.125 });
    thud(c, o, t + 0.012, { freq: 100, gain: 0.68, len: 0.30 });
  },
  captureReturn: function (c, o, t) {
    ceramicClick(c, o, t, { freq: 620, gain: 0.36 });
    ceramicClick(c, o, t + 0.078, { freq: 740, gain: 0.28 });
  },
  free: function (c, o, t) {
    ceramicClick(c, o, t, { freq: 1250, gain: 0.42 });
    ceramicClick(c, o, t + 0.075, { freq: 1520, gain: 0.42 });
    ceramicClick(c, o, t + 0.15, { freq: 1840, gain: 0.4 });
  },
  home: function (c, o, t) {
    woodTock(c, o, t, { freq: 430, gain: 0.22, len: 0.075 });
    [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) { mallet(c, o, t + 0.02 + i * 0.1, { freq: f, gain: 0.26, len: 0.45 }); });
  },
  six: function (c, o, t) {
    mallet(c, o, t + 0.01, { freq: 783.99, gain: 0.32, len: 0.32 });
    mallet(c, o, t + 0.12, { freq: 1046.5, gain: 0.34, len: 0.46 });
  },
  bonus: function (c, o, t) {
    woodTock(c, o, t, { freq: 620, gain: 0.36, len: 0.07 });
    mallet(c, o, t + 0.1, { freq: 783.99, gain: 0.28, len: 0.28 });
  },
  turn: function (c, o, t) {
    mallet(c, o, t, { freq: 440, gain: 0.3, len: 0.4 });
    mallet(c, o, t + 0.015, { freq: 659.25, gain: 0.12, len: 0.32 });
  },
  pass: function (c, o, t) { mutedTap(c, o, t, { freq: 330, gain: 0.34, len: 0.09 }); },
  blocked: function (c, o, t) { mutedTap(c, o, t, { freq: 265, gain: 0.36, len: 0.085 }); },
  invalid: function (c, o, t) { mutedTap(c, o, t, { freq: 280, gain: 0.34, len: 0.08 }); },
  blockade: function (c, o, t) { mutedTap(c, o, t, { freq: 250, gain: 0.34, len: 0.09 }); },
  lose: function (c, o, t) {
    mallet(c, o, t, { freq: 329.63, gain: 0.28, len: 0.4 });
    mallet(c, o, t + 0.23, { freq: 293.66, gain: 0.26, len: 0.42 });
    mallet(c, o, t + 0.48, { freq: 261.63, gain: 0.24, len: 0.7 });
  },
  win: function (c, o, t) { winFallback(c, o, t); },
  gameStart: function (c, o, t) {
    [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) { mallet(c, o, t + 0.05 + i * 0.16, { freq: f, gain: 0.3, len: 0.45 }); });
  },
  matchStart: function (c, o, t) {
    thud(c, o, t, { freq: 95, gain: 0.5, len: 0.2 });
    woodTock(c, o, t + 0.06, { freq: 470, gain: 0.3, len: 0.1 });
    diceClack(c, o, t + 0.2, { gain: 0.4, body: 1600 });
    whoosh(c, o, t + 0.4, { gain: 0.2, len: 0.5, f0: 520, f1: 2400, f2: 800 });
  }
};

/* ============================================================
   MUSIC ENGINE — seamless loops, menu/game crossfade, gentle ducking
   ============================================================ */
const MUSIC_TRACKS = { menu: 'music-menu', game: 'music-game' };

function loadMusicTrack(scene) {
  const base = MUSIC_TRACKS[scene];
  const M = S.music;
  if (!base) return Promise.resolve(null);
  if (M.bufs[scene]) return Promise.resolve(M.bufs[scene]);
  if (M.loading[scene]) return M.loading[scene];
  const ctx = S.ctx || ensureCtx();
  if (!ctx) return Promise.resolve(null);
  const tryExt = function (exts, i) {
    if (i >= exts.length) return Promise.resolve(null);
    const url = assetUrl(base + '.' + exts[i]);
    return fetch(url).then(function (res) {
      if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : '?') + ' for ' + url);
      return res.arrayBuffer();
    }).then(function (ab) { return decodeBuffer(ctx, ab); })
      .then(function (buf) {
        if (!buf || !buf.length) throw new Error('empty ' + url);
        M.bufs[scene] = buf;
        return buf;
      }).catch(function (e) { warn('music ' + url + ' failed: ' + (e && e.message ? e.message : e)); return tryExt(exts, i + 1); });
  };
  /* MP3 only: Ogg Vorbis does not decode on many iPhones. */
  M.loading[scene] = tryExt(['mp3'], 0).then(function (buf) {
    if (!buf) warn('music track missing: ' + base);
    return buf;
  }).catch(function (e) { logErr(e); return null; });
  return M.loading[scene];
}
function preloadMusic() {
  const M = S.music;
  if (M.preloadStarted || !S.ctx) return;
  M.preloadStarted = true;
  loadMusicTrack('menu');
  loadMusicTrack('game');
}
function startTrack(scene, fadeIn) {
  const M = S.music, ctx = S.ctx, g = S.g, buf = M.bufs[scene];
  if (!ctx || !g || !buf || ctx.state !== 'running') return false;
  const cur = M.tracks[scene];
  if (cur && !cur.stopping) {
    try {
      cur.gain.gain.cancelScheduledValues(ctx.currentTime);
      cur.gain.gain.setTargetAtTime(1, ctx.currentTime, 0.35);
    } catch (e) { /* ignore */ }
    return true;
  }
  try {
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true; src.loopStart = 0; src.loopEnd = buf.duration;
    const gain = mkGain(ctx, 0.0001);
    src.connect(gain); gain.connect(g.musicVol);
    const now = ctx.currentTime;
    const fi = Math.max(0.15, fadeIn == null ? 1.6 : fadeIn);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(1, now + fi);
    src.start(now + 0.04);
    const rec = { src: src, gain: gain, scene: scene, startedAt: now + 0.04, stopping: false };
    M.tracks[scene] = rec;
    src.onended = function () {
      try { gain.disconnect(); } catch (e) { /* ignore */ }
      if (M.tracks[scene] === rec) delete M.tracks[scene];
    };
    return true;
  } catch (e) { logErr(e); return false; }
}
function fadeOutTrack(scene, sec) {
  const M = S.music, ctx = S.ctx, tr = M.tracks[scene];
  if (!ctx || !tr || tr.stopping) return;
  tr.stopping = true;
  try {
    const now = ctx.currentTime, s = Math.max(0.05, sec == null ? 1.2 : sec);
    const p = tr.gain.gain;
    let cur = 1;
    try { cur = Math.max(0.0001, p.value); } catch (e) { cur = 1; }
    p.cancelScheduledValues(now);
    p.setValueAtTime(cur, now);
    p.linearRampToValueAtTime(0.0001, now + s);
    tr.src.stop(now + s + 0.12);
  } catch (e) { logErr(e); }
}
function applyMusic() {
  const M = S.music, ctx = S.ctx;
  if (!ctx || ctx.state !== 'running') return;
  const want = (M.enabled && (M.want === 'menu' || M.want === 'game')) ? M.want : null;
  const offSec = M.enabled ? 1.2 : 0.4;
  Object.keys(M.tracks).forEach(function (scene) {
    if (scene !== want) {
      const tr = M.tracks[scene];
      if (tr && !tr.stopping) fadeOutTrack(scene, offSec);
    }
  });
  if (!want) return;
  if (M.bufs[want]) { startTrack(want, 1.6); return; }
  loadMusicTrack(want).then(function (buf) {
    if (!buf) return;
    if (S.music.enabled && S.music.want === want && S.ctx && S.ctx.state === 'running') startTrack(want, 1.6);
  });
}
function stopAllMusic(sec) {
  const M = S.music;
  Object.keys(M.tracks).forEach(function (scene) { fadeOutTrack(scene, sec == null ? 0.4 : sec); });
}

/* ---------- playback ---------- */
function canonicalKey(name) {
  if (!name) return null;
  if (name === 'match-start' || name === 'matchStart') return 'matchStart';
  if (name === 'game-start') return 'gameStart';
  if (SYNTH[name]) return name;
  if (ALIAS[name] && SYNTH[ALIAS[name]]) return ALIAS[name];
  return null;
}

/* Last used source per event key, for the debug panel and sfx.debug(). */
function noteSource(key, entry) {
  if (!S.sources[key]) S.sources[key] = { source: entry.source || 'file', name: key, duration: entry.buffer ? entry.buffer.duration : 0, sampleRate: entry.buffer ? entry.buffer.sampleRate : 0 };
  S.lastSource = S.lastSource || {};
  S.lastSource[key] = entry.source || 'file';
}
function playEntry(key, entry, ctx, out, t, ev, gainMul) {
  if (!entry || !entry.buffer || ctx !== S.ctx) return false;
  try {
    const src = ctx.createBufferSource();
    src.buffer = entry.buffer;
    const rr = ev && ev.rate ? ev.rate : [1, 1];
    const rate = clamp(rr[0] + rnd() * (rr[1] - rr[0]), 0.5, 2);
    src.playbackRate.value = rate;
    const gn = mkGain(ctx, entry.gain * (gainMul == null ? 1 : gainMul));
    src.connect(gn); gn.connect(out);
    src.start(t);
    countSource(ctx, src, t + entry.buffer.duration / rate, true);
    noteSource(key, entry);
    return true;
  } catch (e) { logErr(e); return false; }
}
function playSample(name, ctx, out, t, ev, gainMul) {
  const entry = S.bufs[name];
  return playEntry(name, entry, ctx, out, t, ev, gainMul);
}
/* Fallback buffer for one event, pre-rendered at load. Returns true if one was scheduled. */
function playFallback(key, ctx, out, t, ev, gainMul) {
  const fb = S.fallbacks[key];
  if (!fb || !fb.buffer) return false;
  elogFallback(key, fb);
  return playEntry(key, fb, ctx, out, t, ev, gainMul);
}
function elogFallback(key, fb) {
  if (!S.fallbackLogged) S.fallbackLogged = {};
  if (S.fallbackLogged[key]) return;
  S.fallbackLogged[key] = true;
  try { console.warn('[audio] ' + key + ' plays its pre-rendered fallback buffer (no sample file)'); } catch (e) { /* ignore */ }
}

function availableVariants(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) if (S.bufs[list[i]] && S.bufs[list[i]].buffer) out.push(list[i]);
  return out;
}

/* Full roll: ONE real two-dice throw recording covers release, irregular clatter and its own
   slowing knocks. A different variation is picked at random on each roll. If the recording is
   shorter than the roll animation, real bounce tails fill the gap. The caller's diceSettle
   knock then lands on the exact frame the dice stop on screen. */
function playDiceRoll(ctx, out, t, params) {
  const ms = params && params.ms != null ? Number(params.ms) : 1000;
  const total = isFinite(ms) ? clamp(ms, 150, 4000) / 1000 : 1.0;
  const rolls = availableVariants(['dice-roll-1', 'dice-roll-2', 'dice-roll-3']);
  const bounces = availableVariants(['dice-bounce-1', 'dice-bounce-2']);
  if (!rolls.length) return false; /* no roll recordings -> one fallback buffer for the whole event */
  if (total < 0.5 || !rolls.length) {
    /* very short cue (intro / match splash): one light bounce only */
    if (bounces.length) {
      S.bounceRot = (S.bounceRot + 1) % bounces.length;
      playSample(bounces[S.bounceRot], ctx, out, t, { rate: [0.97, 1.04] }, 1);
      noteSource('diceRoll', S.bufs[bounces[S.bounceRot]]);
      return true;
    }
    playSample(rolls[0], ctx, out, t, { rate: [0.97, 1.03] }, 0.9);
    noteSource('diceRoll', S.bufs[rolls[0]]);
    return true;
  }
  let pick = Math.floor(rnd() * rolls.length);
  if (rolls.length > 1 && pick === S.rollRot) pick = (pick + 1) % rolls.length;
  S.rollRot = pick;
  const nm = rolls[pick];
  const dur = (S.bufs[nm] && S.bufs[nm].buffer ? S.bufs[nm].buffer.duration : 0.86);
  playSample(nm, ctx, out, t, { rate: [0.985, 1.015] }, 1);
  noteSource('diceRoll', S.bufs[nm]);
  if (bounces.length) {
    const bounceDur = (S.bufs[bounces[0]] && S.bufs[bounces[0]].buffer ? S.bufs[bounces[0]].buffer.duration : 0.28);
    let at = dur - 0.01, n = 0;
    while (total - at >= bounceDur * 0.9 && n < 3) {
      S.bounceRot = (S.bounceRot + 1) % bounces.length;
      playSample(bounces[S.bounceRot], ctx, out, t + at, { rate: [0.98, 1.03] }, 0.6 - n * 0.12);
      at += bounceDur - 0.02; n++;
    }
  }
  return true;
}

function play(name, params) {
  try {
    params = params || {};
    if (!S.sfxOn) return false;
    const ctx = S.ctx || ensureCtx();
    if (!ctx) return false;
    if (ctx.state !== 'running') {
      try { const p = ctx.resume && ctx.resume(); if (p && p.catch) p.catch(function () { /* ignore */ }); } catch (e) { /* ignore */ }
      if (S.gestured && S.sfxOn) showChip();
      return false;
    }
    if (!S.loadStarted) kickOffLoad();
    const g = S.g;
    if (!g) return false;
    const key = canonicalKey(name);
    if (!key) { warn('unknown sound: ' + name); return false; }
    pruneActive();
    if (S.active.length >= 160) {
      if (!MAJOR[key]) return false;
      cutMinors();
      if (S.active.length >= 160) return false;
    }
    const delaySec = clamp(Number(params.delay) || 0, 0, 8);
    const now = ctx.currentTime + 0.006 + delaySec;
    const trim = mkGain(ctx, 1);
    const dest = UI[key] ? (g.uiBus || g.sfxBus) : (MAJOR[key] ? g.major : g.minor);
    if (params.pan && typeof ctx.createStereoPanner === 'function') {
      try {
        const pan = ctx.createStereoPanner();
        pan.pan.value = clamp(Number(params.pan) || 0, -1, 1);
        trim.connect(pan); pan.connect(dest);
      } catch (e) { trim.connect(dest); }
    } else trim.connect(dest);
    if (MAJOR[key]) {
      duckMinor(now, 0.3);
      const d = DUCK[key] || DUCK.default;
      duckMusic(d[0], d[1]);
    }

    /* 1) recorded sample buffer (or the dice roll recordings) */
    let played = false;
    if (key === 'diceRoll') {
      played = playDiceRoll(ctx, trim, now, params);
    } else {
      let sampleName = SAMPLE_FOR[key] || null;
      if (VARIANTS[key]) {
        const avail = availableVariants(VARIANTS[key]);
        if (avail.length) {
          if (key === 'hop') { S.stepRot = (S.stepRot + 1) % avail.length; sampleName = avail[S.stepRot]; }
          else if (key === 'diceSettle') { S.settleRot = (S.settleRot + 1) % avail.length; sampleName = avail[S.settleRot]; }
          else sampleName = avail[Math.floor(rnd() * avail.length)];
        }
      }
      if (sampleName) played = playSample(sampleName, ctx, trim, now, { rate: RATE[key] }, 1);
    }

    /* 2) pre-rendered fallback buffer (never live synthesis, never mixed with a file) */
    if (!played) played = playFallback(key, ctx, trim, now, { rate: [1, 1] }, 1);
    return played;
  } catch (e) { logErr(e); return false; }
}

/* ---------- gestures / unlock ---------- */
function unlockNow() {
  try {
    setupIOSMedia();
    const ctx = ensureCtx();
    if (!ctx) return Promise.resolve();
    if (ctx.state === 'suspended' && ctx.resume) {
      let p;
      try { p = ctx.resume(); } catch (e) { p = null; }
      const done = function () {
        if (!S.ctx) return;
        if (S.ctx.state === 'running') { hideChip(); kickOffLoad(); preloadMusic(); applyMusic(); }
        else if (S.gestured && S.sfxOn) showChip();
      };
      const timeout = new Promise(function (resolve) { setTimeout(resolve, 140); });
      if (p && p.then) return Promise.race([p.then(done, done), timeout.then(done)]);
      return timeout.then(done);
    }
    if (ctx.state === 'running') { hideChip(); kickOffLoad(); preloadMusic(); applyMusic(); }
    return Promise.resolve();
  } catch (e) { logErr(e); return Promise.resolve(); }
}

function installGestures() {
  if (S.listeners || typeof window === 'undefined' || !window.addEventListener) return;
  S.listeners = true;
  const onGesture = function () {
    S.gestured = true;
    unlockNow();
  };
  try {
    window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
    window.addEventListener('touchend', onGesture, { capture: true, passive: true });
    window.addEventListener('keydown', onGesture, { capture: true });
    window.addEventListener('click', onGesture, { capture: true });
  } catch (e) { /* ignore */ }
  /* iOS can set the context to "interrupted" after a call or an app switch. Resume on return. */
  const wake = function () {
    try {
      if (!S.gestured || !S.ctx) return;
      if (S.ctx.state !== 'running' && S.ctx.resume) {
        const p = S.ctx.resume();
        if (p && p.catch) p.catch(function () { /* ignore */ });
      }
    } catch (e) { /* ignore */ }
  };
  try {
    document.addEventListener('visibilitychange', function () { if (!document.hidden) wake(); });
    window.addEventListener('focus', wake);
    window.addEventListener('pageshow', wake);
    document.addEventListener('touchend', wake, { capture: true, passive: true });
  } catch (e) { /* ignore */ }
}

/* ---------- hidden debug panel (open the page with ?debug=1) ---------- */
const DEBUG_ON = (function () { try { return /[?&]debug=1(?:&|$)/.test(location.search); } catch (e) { return false; } })();
let dbgPanel = null, dbgTimer = 0;
function debugRowList() {
  const keys = eventKeys().slice();
  if (keys.indexOf('diceRoll') < 0) keys.push('diceRoll');
  return keys.map(function (key) {
    let entry = null, label = key;
    if (key === 'diceRoll') {
      const avail = availableVariants(['dice-roll-1', 'dice-roll-2', 'dice-roll-3']);
      if (avail.length) { entry = S.bufs[avail[0]]; label = 'dice-roll (' + avail.length + ' files)'; }
      else entry = S.fallbacks[key];
    } else {
      const nm = SAMPLE_FOR[key] || (VARIANTS[key] && VARIANTS[key][0]);
      entry = (nm && S.bufs[nm] && S.bufs[nm].buffer) ? S.bufs[nm] : S.fallbacks[key];
      label = nm || key;
    }
    return { key: key, label: label, entry: entry };
  });
}
function refreshDebugPanel() {
  if (!dbgPanel) return;
  try {
    const ctx = S.ctx;
    const head = dbgPanel.querySelector('.adb-head');
    const files = SAMPLE_NAMES.filter(function (k) { return !!(S.bufs[k] && S.bufs[k].buffer); }).length;
    if (head) head.textContent = 'Audio · build ' + BUILD + ' · context ' + (ctx ? ctx.state + ' ' + ctx.sampleRate + ' Hz' : 'not started') + ' · files ' + files + '/' + SAMPLE_NAMES.length + ' · fallbacks ' + Object.keys(S.fallbacks).length + ' · music ' + (S.music.bufs.menu ? 'menu ' : '') + (S.music.bufs.game ? 'game' : 'none');
    const body = dbgPanel.querySelector('.adb-rows');
    if (!body) return;
    const rows = debugRowList();
    if (body.children.length !== rows.length) {
      body.innerHTML = rows.map(function (r) { return '<div class="adb-row" data-dbg-key="' + r.key + '"><b>' + r.key + '</b><span class="adb-src"></span><span class="adb-dur"></span><button type="button" data-dbg-play="' + r.key + '">Play</button></div>'; }).join('');
      body.querySelectorAll('[data-dbg-play]').forEach(function (b) {
        b.addEventListener('click', function () { sfx.unlock(); sfx.play(b.getAttribute('data-dbg-play')); });
      });
    }
    rows.forEach(function (r, i) {
      const row = body.children[i]; if (!row) return;
      const src = r.entry && r.entry.buffer ? ((r.entry.source || 'file') + (r.entry.source === 'fallback' ? '' : ' · ' + r.label)) : 'not ready';
      const dur = r.entry && r.entry.buffer ? Math.round(r.entry.buffer.duration * 1000) + ' ms' : '—';
      const sEl = row.querySelector('.adb-src'), dEl = row.querySelector('.adb-dur');
      if (sEl.textContent !== src) sEl.textContent = src;
      if (dEl.textContent !== dur) dEl.textContent = dur;
      row.classList.toggle('is-file', !!(r.entry && r.entry.source !== 'fallback'));
      row.classList.toggle('is-fallback', !!(r.entry && r.entry.source === 'fallback'));
    });
  } catch (e) { /* ignore */ }
}
function installDebugPanel() {
  if (!DEBUG_ON || typeof document === 'undefined' || dbgPanel) return;
  const make = function () {
    try {
      if (!document.body) return;
      const p = document.createElement('div');
      p.id = 'audioDebugPanel';
      p.className = 'audio-debug';
      p.innerHTML = '<div class="adb-head">Audio</div><div class="adb-tools"><button type="button" class="adb-close">Hide</button></div><div class="adb-rows"></div>';
      p.querySelector('.adb-close').addEventListener('click', function () { p.classList.toggle('is-min'); });
      document.body.appendChild(p);
      dbgPanel = p;
      refreshDebugPanel();
      if (!dbgTimer) dbgTimer = setInterval(refreshDebugPanel, 800);
    } catch (e) { /* ignore */ }
  };
  if (document.body) make(); else document.addEventListener('DOMContentLoaded', make);
}

/* ---------- public API: sound effects ---------- */
export const sfx = {
  /* sfx.play(name, params) — the single entry point for every game sound. */
  play: play,

  unlock: function () {
    S.gestured = true;
    return unlockNow();
  },

  /* Fetch + decode all sample files. Missing files stay silent and use the fallback. */
  load: function (onProgress) {
    S.loadCb = typeof onProgress === 'function' ? onProgress : null;
    const ctx = S.ctx || ensureCtx();
    if (!ctx) { S.loaded = true; return Promise.resolve(); }
    return kickOffLoad().then(function () { S.loaded = true; });
  },
  isLoaded: function () { return !!S.loaded; },
  samples: function () {
    const out = {};
    SAMPLE_NAMES.forEach(function (nm) { out[nm] = !!(S.bufs[nm] && S.bufs[nm].buffer); });
    return out;
  },
  /* Source map for the debug panel: event key -> {source: 'file'|'fallback', name, duration}. */
  sources: function () {
    const out = {};
    debugRowList().forEach(function (r) {
      out[r.key] = { source: r.entry && r.entry.buffer ? (r.entry.source || 'file') : 'missing', name: r.label, duration: r.entry && r.entry.buffer ? Number(r.entry.buffer.duration.toFixed(3)) : 0 };
    });
    return out;
  },

  /* Sound effects on/off (music keeps its own switch). */
  setEnabled: function (on) {
    S.sfxOn = !!on;
    try {
      if (!S.sfxOn) {
        hideChip();
        S.active.slice().forEach(function (r) { try { r.stop(); } catch (e) { /* ignore */ } });
        S.active = [];
      }
      const ctx = S.ctx, g = S.g;
      if (ctx && g && g.sfxGate) {
        const now = ctx.currentTime;
        const p = g.sfxGate.gain;
        let cur = S.sfxOn ? 0 : 1;
        try { cur = p.value; } catch (e) { /* ignore */ }
        p.cancelScheduledValues(now);
        p.setValueAtTime(cur, now);
        p.linearRampToValueAtTime(S.sfxOn ? 1 : 0, now + 0.03);
      }
    } catch (e) { logErr(e); }
    return S.sfxOn;
  },
  isEnabled: function () { return S.sfxOn; },
  /* Legacy aliases (kept for older callers). */
  setMuted: function (muted) { return sfx.setEnabled(!muted); },
  isMuted: function () { return !S.sfxOn; },

  setVolume: function (channel, v) {
    const ch = channel === 'ui' ? 'ui' : 'sfx';
    const val = clamp(Number(v), 0, 1);
    if (!isFinite(val)) return;
    S.gain[ch] = val;
    try {
      const ctx = S.ctx, g = S.g;
      const node = ctx && g && (ch === 'ui' ? g.uiBus : g.sfxBus);
      if (node) node.gain.setTargetAtTime(val, ctx.currentTime, 0.03);
    } catch (e) { logErr(e); }
  },
  getVolume: function (channel) { return S.gain[channel === 'ui' ? 'ui' : 'sfx']; },

  /* Compatibility wrappers (prefer sfx.play). */
  hop: function (i, pan) { return play('hop', { i: i, pan: pan || 0 }); },
  rollDice: function (ms) { return play('diceRoll', { ms: ms }); },
  landDice: function (delaySec, pan, dice) {
    const delay = Math.max(0, Number(delaySec) || 0);
    if (delay > 0) { setTimeout(function () { play('diceSettle', { pan: pan || 0, dice: dice }); }, delay * 1000); return true; }
    return play('diceSettle', { pan: pan || 0, dice: dice });
  },

  stopAll: function () {
    try {
      S.active.slice().forEach(function (r) { try { r.stop(); } catch (e) { /* ignore */ } });
      S.active = [];
    } catch (e) { logErr(e); }
  },

  /* Debug helper: logs the context state, SFX voices, music state and measured output peak. */
  debug: function () {
    const ctx = S.ctx, g = S.g;
    const info = {
      state: ctx ? ctx.state : 'none',
      sampleRate: ctx ? ctx.sampleRate : 0,
      currentTime: ctx ? Number(ctx.currentTime.toFixed(3)) : 0,
      sfxEnabled: S.sfxOn, sfxVolume: S.gain.sfx, uiVolume: S.gain.ui,
      voices: S.active.length,
      build: BUILD,
      samplesLoaded: SAMPLE_NAMES.filter(function (k) { return !!(S.bufs[k] && S.bufs[k].buffer); }).length,
      samplesTotal: SAMPLE_NAMES.length,
      samples: sfx.samples(),
      sources: sfx.sources(),
      failed: S.failed.slice(),
      music: music.status(),
      peak: 0, peakDb: -Infinity
    };
    if (!ctx || !g || !g.analyser) { try { console.log('[audio debug]', info); } catch (e) { /* ignore */ } return Promise.resolve(info); }
    return new Promise(function (resolve) {
      const buf = new Float32Array(g.analyser.fftSize);
      let peak = 0;
      const until = perf() + 700;
      (function poll() {
        try { g.analyser.getFloatTimeDomainData(buf); } catch (e) { /* ignore */ }
        for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > peak) peak = a; }
        if (perf() < until) { setTimeout(poll, 16); return; }
        info.peak = Number(peak.toFixed(4));
        info.peakDb = peak > 0 ? Number((20 * Math.log10(peak)).toFixed(2)) : -Infinity;
        try { console.log('[audio debug]', info); } catch (e) { /* ignore */ }
        resolve(info);
      })();
    });
  },

  /* Offline measurement helper for the fallback synths: returns peak/avg level of one effect. */
  _render: function (name, params, seconds) {
    const OC = (typeof window !== 'undefined') && (window.OfflineAudioContext || window.webkitOfflineAudioContext);
    if (!OC) return Promise.reject(new Error('OfflineAudioContext unavailable'));
    const key = canonicalKey(name);
    if (!key || !SYNTH[key]) return Promise.reject(new Error('unknown sound: ' + name));
    const sec = seconds || (key === 'win' || key === 'lose' || key === 'gameStart' ? 3.6 : 1.6);
    const ctx = new OC(2, Math.ceil(44100 * sec), 44100);
    const g = buildGraph(ctx, true);
    const out = mkGain(ctx, CAL[key] == null ? 1 : CAL[key]);
    out.connect(UI[key] ? g.uiBus : g.major);
    try { SYNTH[key](ctx, out, 0.05, params || {}); } catch (e) { return Promise.reject(e); }
    return ctx.startRendering().then(function (buf) {
      let peak = 0, sum = 0, count = 0;
      for (let ch = 0; ch < buf.numberOfChannels; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; sum += d[i] * d[i]; count++; }
      }
      const rms = Math.sqrt(sum / Math.max(1, count));
      return {
        peak: Number(peak.toFixed(4)),
        peakDb: peak > 0 ? Number((20 * Math.log10(peak)).toFixed(2)) : -99,
        avgDb: rms > 0 ? Number((20 * Math.log10(rms)).toFixed(1)) : -99
      };
    });
  }
};

/* ---------- public API: background music ---------- */
export const music = {
  /* Load both loops ahead of time (safe to call any time). */
  load: function () {
    preloadMusic();
    const ctx = S.ctx || ensureCtx();
    if (!ctx) return Promise.resolve({ menu: false, game: false });
    return Promise.all([loadMusicTrack('menu'), loadMusicTrack('game')]).then(function (r) {
      return { menu: !!(r[0] && r[0].length), game: !!(r[1] && r[1].length) };
    });
  },
  setEnabled: function (on) {
    S.music.enabled = !!on;
    try { applyMusic(); } catch (e) { logErr(e); }
    return S.music.enabled;
  },
  isEnabled: function () { return S.music.enabled; },
  setVolume: function (v) {
    const val = clamp(Number(v), 0, 1);
    if (!isFinite(val)) return;
    S.music.volume = val;
    try {
      const ctx = S.ctx, g = S.g;
      if (ctx && g && g.musicVol) g.musicVol.gain.setTargetAtTime(val, ctx.currentTime, 0.06);
    } catch (e) { logErr(e); }
  },
  getVolume: function () { return S.music.volume; },
  /* 'menu' (home, setup, lobby and opening), 'game' (match + winner overlay), or 'none'. */
  setScene: function (name) {
    const want = (name === 'game' || name === 'menu') ? name : null;
    if (S.music.want === want) { try { applyMusic(); } catch (e) { /* ignore */ } return; }
    S.music.want = want;
    try { applyMusic(); } catch (e) { logErr(e); }
  },
  getScene: function () { return S.music.want; },
  isPlaying: function () {
    return Object.keys(S.music.tracks).some(function (k) { const t = S.music.tracks[k]; return t && !t.stopping; });
  },
  /* Softly lower the music for a moment (also called automatically by major SFX). */
  duck: function (level, hold) { duckMusic(level == null ? 0.6 : level, hold == null ? 0.5 : hold); },
  status: function () {
    const M = S.music, ctx = S.ctx;
    const playing = Object.keys(M.tracks).filter(function (k) { return M.tracks[k] && !M.tracks[k].stopping; });
    const tr = playing.length ? M.tracks[playing[0]] : null;
    return {
      enabled: M.enabled, volume: M.volume, scene: M.want, playing: playing,
      loopTime: (tr && ctx) ? Number(Math.max(0, ctx.currentTime - tr.startedAt).toFixed(2)) : 0,
      loaded: { menu: !!(M.bufs.menu && M.bufs.menu.length), game: !!(M.bufs.game && M.bufs.game.length) },
      durations: {
        menu: M.bufs.menu ? Number(M.bufs.menu.duration.toFixed(2)) : 0,
        game: M.bufs.game ? Number(M.bufs.game.duration.toFixed(2)) : 0
      }
    };
  }
};

/* Backwards-compatible alias: the rest of the app can use sound or sfx. */
export const sound = sfx;
export default sfx;

installGestures();
installDebugPanel();
if (typeof window !== 'undefined') {
  try {
    window.LudoSfx = sfx;
    window.LudoMusic = music;
    window.sfxDebug = function () { return sfx.debug(); };
  } catch (e) { /* ignore */ }
}
