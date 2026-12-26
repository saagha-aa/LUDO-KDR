#!/usr/bin/env node
/* LUDO — original audio builder.
   Renders the chimes, UI ticks, releases and the two seamless music loops (stereo Ogg Vorbis,
   44.1 kHz) into ./sounds, synthesized from scratch (modal / additive models, noise shaping,
   a circular room reverb).
   The dice clatter (dice-roll-*, dice-bounce-*, dice-settle-*) and the token/capture clicks
   (step-*, place, enter, capture, capture-return) are REAL CC0 recordings that ship in
   ./sounds; this builder never overwrites them. See sounds/README.txt for the sources.

   Usage:
     node tools/build-audio.mjs

   The Ogg Vorbis encoder is optional at runtime but required to rebuild the two music loops:
     npm install --no-save wasm-media-encoders
   If the package is not resolvable from this folder, set LUDO_OGG_ENCODER to the file URL of
   its ESM entry, for example:
     LUDO_OGG_ENCODER=file:///C:/Temp/node_modules/wasm-media-encoders/dist/es/index.mjs \
       node tools/build-audio.mjs
*/

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '..', 'sounds');
const SR = 44100;
const TAU = Math.PI * 2;

/* ---------- small utilities ---------- */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function makeRng(seed) {
  let a = (seed || 1) >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const NOTE_IDX = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function noteFreq(name) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error('bad note ' + name);
  let n = NOTE_IDX[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  const oct = Number(m[3]);
  n += (oct + 1) * 12;
  return 440 * Math.pow(2, (n - 69) / 12);
}

/* ---------- filtering ---------- */
function biquad(arr, type, f0, Q) {
  const f = clamp(f0, 20, SR * 0.45);
  const w0 = TAU * f / SR;
  const cs = Math.cos(w0), sn = Math.sin(w0);
  const alpha = sn / (2 * Math.max(0.05, Q || 0.707));
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lowpass') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; }
  else if (type === 'highpass') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; }
  else { b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < arr.length; i++) {
    const x = arr[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y; arr[i] = y;
  }
}


/* same filter, run twice around a loop so the state is continuous across the loop point */
function biquadCircular(arr, type, f0, Q) {
  const f = clamp(f0, 20, SR * 0.45);
  const w0 = TAU * f / SR;
  const cs = Math.cos(w0), sn = Math.sin(w0);
  const alpha = sn / (2 * Math.max(0.05, Q || 0.707));
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lowpass') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; }
  else if (type === 'highpass') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; }
  else { b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  const out = new Float32Array(arr.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < arr.length; i++) {
      const x = arr[i];
      const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      if (pass === 1) out[i] = y;
    }
  }
  arr.set(out);
}

/* ---------- measuring / normalizing / writing ---------- */
function peakOf(arrs) {
  let p = 0;
  for (const a of arrs) for (let i = 0; i < a.length; i++) { const v = a[i] < 0 ? -a[i] : a[i]; if (v > p) p = v; }
  return p;
}
function rmsOf(arrs) {
  let s = 0, n = 0;
  for (const a of arrs) for (let i = 0; i < a.length; i++) { s += a[i] * a[i]; n++; }
  return Math.sqrt(s / Math.max(1, n));
}
function normalizePeak(mono, db) {
  const p = peakOf([mono]);
  if (!p) return;
  const g = Math.pow(10, db / 20) / p;
  for (let i = 0; i < mono.length; i++) mono[i] *= g;
}
function fadeEdges(mono, inSec, outSec) {
  const ni = Math.max(1, Math.round(inSec * SR)), no = Math.max(1, Math.round(outSec * SR));
  for (let i = 0; i < ni && i < mono.length; i++) mono[i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / ni);
  for (let i = 0; i < no && i < mono.length; i++) mono[mono.length - 1 - i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / no);
}
function writeWav(name, mono) {
  const n = mono.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  const rng = makeRng(4242);
  for (let i = 0; i < n; i++) {
    const d = (rng() - rng()) / 32768; /* TPDF dither */
    const v = Math.max(-1, Math.min(1, mono[i] + d));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(path.join(OUT, name), buf);
}

/* ============================================================
   MONO SFX PRIMITIVES
   ============================================================ */
function mkMono(sec) { return new Float32Array(Math.ceil(sec * SR)); }

function mTone(dst, t, freq, o) {
  o = o || {};
  const start = Math.max(0, Math.round(t * SR));
  if (start >= dst.length) return;
  const attack = Math.max(0.0004, o.attack == null ? 0.002 : o.attack);
  const decay = o.decay || 0.1;
  const dur = o.length != null ? o.length : attack + decay * 6.8;
  const n = Math.min(dst.length - start, Math.ceil(dur * SR));
  const amp = o.amp == null ? 0.2 : o.amp;
  const f0 = freq, f1 = o.endFreq || 0, glide = Math.min(dur, o.glide || 0.22);
  let ph = o.phase || 0;
  for (let i = 0; i < n; i++) {
    const tt = i / SR;
    const e = (1 - Math.exp(-tt / (attack / 2.5))) * Math.exp(-tt / decay);
    const f = f1 ? f0 * Math.pow(f1 / f0, Math.min(1, tt / glide)) : f0;
    ph += TAU * f / SR;
    dst[start + i] += Math.sin(ph) * amp * e;
  }
}
function mNoise(dst, t, dur, o) {
  o = o || {};
  const start = Math.round(t * SR);
  if (start >= dst.length) return;
  const n = Math.min(dst.length - start, Math.ceil(dur * SR));
  if (n <= 0) return;
  const b = new Float32Array(n);
  const rng = makeRng(o.seed || 77);
  for (let i = 0; i < n; i++) b[i] = rng() * 2 - 1;
  biquad(b, o.type || 'bandpass', o.freq || 2000, o.q == null ? 1 : o.q);
  const a = Math.max(0.0002, o.attack == null ? 0.0006 : o.attack);
  const d = Math.max(0.002, o.decay == null ? dur / 4 : o.decay);
  const amp = o.amp == null ? 0.2 : o.amp;
  for (let i = 0; i < n; i++) {
    const tt = i / SR;
    dst[start + i] += b[i] * amp * (1 - Math.exp(-tt / (a / 2.5))) * Math.exp(-tt / d);
  }
}
/* One die impact on a wooden table: table thump, die body modes, plastic clack, tiny click. */
function clackM(dst, rng, t, o) {
  o = o || {};
  const amp = o.amp == null ? 1 : o.amp;
  const pitch = o.pitch == null ? 1 : o.pitch;
  const wood = o.wood == null ? 1 : o.wood;
  const seed = (o.seed || 1) + Math.floor(t * 100000);
  mTone(dst, t, 150 * wood + rng() * 24, { amp: 0.38 * amp, attack: 0.0016, decay: 0.036 + rng() * 0.014, endFreq: 90 * wood, glide: 0.05 });
  mTone(dst, t, 224 * wood * (0.94 + rng() * 0.12), { amp: 0.22 * amp, attack: 0.0014, decay: 0.026 });
  mNoise(dst, t, 0.05, { type: 'lowpass', freq: 310, q: 0.8, amp: 0.26 * amp, attack: 0.001, decay: 0.010, seed: seed + 1 });
  mTone(dst, t, 1420 * pitch * (0.94 + rng() * 0.12), { amp: 0.25 * amp, attack: 0.0008, decay: 0.020 });
  mTone(dst, t, 2310 * pitch * (0.94 + rng() * 0.12), { amp: 0.15 * amp, attack: 0.0008, decay: 0.013 });
  mTone(dst, t, 3180 * pitch * (0.94 + rng() * 0.12), { amp: 0.085 * amp, attack: 0.0008, decay: 0.008 });
  mNoise(dst, t, 0.05, { type: 'bandpass', freq: 2050 * pitch, q: 2.1, amp: 0.62 * amp, attack: 0.0005, decay: 0.010, seed: seed + 2 });
  mNoise(dst, t, 0.018, { type: 'bandpass', freq: 5600 * pitch * (0.9 + rng() * 0.2), q: 1.2, amp: 0.34 * amp, attack: 0.0004, decay: 0.0022, seed: seed + 3 });
}

/* ---------- dice ---------- */
function makeTumble(seed, dur, intensity) {
  const rng = makeRng(seed);
  const m = mkMono(dur + 0.14);
  const times = [];
  let t = 0.006;
  while (t < dur - 0.02) {
    times.push(t);
    const k = t / dur;
    t += 0.011 + 0.030 * k + rng() * (0.010 + 0.026 * k);
  }
  times.forEach(function (tt) {
    const k = tt / dur;
    let env = 0.42 + 0.58 * Math.exp(-Math.pow((k - 0.30) / 0.34, 2));
    env *= (1 - 0.30 * k) * (0.55 + rng() * 0.45) * intensity;
    const pitch = 0.86 + rng() * 0.34, wood = 0.9 + rng() * 0.22;
    clackM(m, rng, tt, { amp: env, pitch: pitch, wood: wood, seed: seed + 10 });
    if (rng() < 0.6 && tt + 0.02 < dur) {
      clackM(m, rng, tt + 0.005 + rng() * 0.016, { amp: env * (0.45 + rng() * 0.35), pitch: 0.9 + rng() * 0.3, wood: 0.92 + rng() * 0.18, seed: seed + 20 });
    }
  });
  const out = m.slice(0, Math.ceil((dur + 0.03) * SR));
  fadeEdges(out, 0.0015, 0.022);
  return out;
}
function makeBounce(seed, strength) {
  const rng = makeRng(seed);
  const m = mkMono(0.30);
  clackM(m, rng, 0.004, { amp: 0.95 * strength, pitch: 0.95 + rng() * 0.18, wood: 0.95 + rng() * 0.14, seed: seed + 1 });
  clackM(m, rng, 0.068 + rng() * 0.02, { amp: 0.42 * strength, pitch: 1.0 + rng() * 0.2, wood: 0.96 + rng() * 0.12, seed: seed + 2 });
  clackM(m, rng, 0.145 + rng() * 0.03, { amp: 0.18 * strength, pitch: 0.92 + rng() * 0.22, wood: 1.0 + rng() * 0.1, seed: seed + 3 });
  fadeEdges(m, 0.0015, 0.04);
  return m;
}
function makeSettle(seed, variant) {
  const rng = makeRng(seed);
  const m = mkMono(0.42);
  const pA = variant ? 1.08 : 0.98, pB = variant ? 0.92 : 1.03;
  /* two dice arriving close together, then a tiny final rock to rest */
  clackM(m, rng, 0.004, { amp: 1.0, pitch: pA, wood: 1.0, seed: seed + 1 });
  clackM(m, rng, 0.024 + rng() * 0.012, { amp: 0.82, pitch: pB, wood: 0.94, seed: seed + 2 });
  clackM(m, rng, 0.105 + rng() * 0.02, { amp: 0.30, pitch: pA * 1.06, wood: 1.02, seed: seed + 3 });
  clackM(m, rng, 0.175 + rng() * 0.02, { amp: 0.13, pitch: pB * 0.97, wood: 0.98, seed: seed + 4 });
  fadeEdges(m, 0.0015, 0.05);
  return m;
}

/* ---------- pieces on wood ---------- */
function makeStep(seed, pitch) {
  const m = mkMono(0.16);
  mTone(m, 0.0006, 188 * pitch, { amp: 0.40, attack: 0.0026, decay: 0.040, endFreq: 156 * pitch, glide: 0.06 });
  mTone(m, 0.0006, 505 * pitch, { amp: 0.50, attack: 0.0020, decay: 0.030 });
  mTone(m, 0.0006, 1040 * pitch, { amp: 0.24, attack: 0.0015, decay: 0.016 });
  mTone(m, 0.0006, 1920 * pitch, { amp: 0.09, attack: 0.0013, decay: 0.009 });
  mNoise(m, 0.0006, 0.03, { type: 'bandpass', freq: 2500 * pitch, q: 1.1, amp: 0.18, attack: 0.0012, decay: 0.0035, seed: seed + 2 });
  mNoise(m, 0.0006, 0.05, { type: 'lowpass', freq: 320, q: 0.8, amp: 0.20, attack: 0.002, decay: 0.014, seed: seed + 4 });
  fadeEdges(m, 0.0005, 0.03);
  return m;
}
function makePlace() {
  const m = mkMono(0.26);
  mTone(m, 0.0006, 160, { amp: 0.48, attack: 0.003, decay: 0.058, endFreq: 128, glide: 0.07 });
  mTone(m, 0.0006, 452, { amp: 0.50, attack: 0.0022, decay: 0.048 });
  mTone(m, 0.0006, 928, { amp: 0.22, attack: 0.0017, decay: 0.024 });
  mTone(m, 0.0006, 1710, { amp: 0.085, attack: 0.0015, decay: 0.012 });
  mNoise(m, 0.0006, 0.04, { type: 'bandpass', freq: 2300, q: 1.0, amp: 0.16, attack: 0.0014, decay: 0.004, seed: 5102 });
  mNoise(m, 0.0006, 0.06, { type: 'lowpass', freq: 280, q: 0.8, amp: 0.26, attack: 0.0026, decay: 0.018, seed: 5103 });
  mTone(m, 0.024, 478, { amp: 0.13, attack: 0.002, decay: 0.026 });
  mTone(m, 0.024, 972, { amp: 0.055, attack: 0.0015, decay: 0.012 });
  mNoise(m, 0.024, 0.025, { type: 'bandpass', freq: 2100, q: 1.2, amp: 0.06, attack: 0.0012, decay: 0.004, seed: 5104 });
  fadeEdges(m, 0.0005, 0.04);
  return m;
}
function makeEnter() {
  const m = mkMono(0.22);
  mTone(m, 0.0006, 205, { amp: 0.36, attack: 0.0022, decay: 0.036, endFreq: 170 });
  mTone(m, 0.0006, 610, { amp: 0.42, attack: 0.0018, decay: 0.028 });
  mTone(m, 0.0006, 1260, { amp: 0.18, attack: 0.0014, decay: 0.014 });
  mNoise(m, 0.0006, 0.03, { type: 'bandpass', freq: 2900, q: 1.1, amp: 0.15, attack: 0.0011, decay: 0.0032, seed: 5201 });
  mNoise(m, 0.0006, 0.04, { type: 'lowpass', freq: 320, q: 0.8, amp: 0.16, attack: 0.002, decay: 0.012, seed: 5202 });
  mTone(m, 0.017, 590, { amp: 0.20, attack: 0.0018, decay: 0.024 });
  mTone(m, 0.017, 1210, { amp: 0.09, attack: 0.0014, decay: 0.012 });
  mNoise(m, 0.017, 0.02, { type: 'bandpass', freq: 2700, q: 1.1, amp: 0.08, attack: 0.001, decay: 0.003, seed: 5203 });
  fadeEdges(m, 0.0005, 0.035);
  return m;
}

/* ---------- warm mallet / pluck voices for SFX (mono) ---------- */
function mMallet(m, t, freq, amp, decay) {
  mTone(m, t, freq, { amp: amp, attack: 0.0035, decay: decay });
  mTone(m, t, freq * 2, { amp: amp * 0.17, attack: 0.002, decay: decay * 0.36 });
  mTone(m, t, freq * 3.93, { amp: amp * 0.075, attack: 0.0016, decay: decay * 0.2 });
  mTone(m, t, freq * 9.2, { amp: amp * 0.02, attack: 0.0014, decay: decay * 0.09 });
  mNoise(m, t, 0.014, { type: 'bandpass', freq: Math.min(4200, freq * 2.6), q: 1.2, amp: amp * 0.10, attack: 0.0012, decay: 0.0035, seed: Math.floor(t * 977) + 31 });
}
function mChime(m, t, freq, amp, decay) {
  mTone(m, t, freq, { amp: amp, attack: 0.0025, decay: decay });
  mTone(m, t, freq * 2.0, { amp: amp * 0.16, attack: 0.0018, decay: decay * 0.42 });
  mTone(m, t, freq * 2.76, { amp: amp * 0.10, attack: 0.0016, decay: decay * 0.30 });
  mTone(m, t, freq * 5.40, { amp: amp * 0.035, attack: 0.0014, decay: decay * 0.14 });
}
function mPluck(m, t, freq, amp, dur, seed) {
  const rng = makeRng(seed || 9);
  const maxK = Math.min(12, Math.floor(9000 / freq));
  for (let k = 1; k <= maxK; k++) {
    const harm = (1 / Math.pow(k, 1.4)) * Math.exp(-(k - 1) / 6.0);
    mTone(m, t, freq * k * (1 + 0.00006 * k * k), { amp: amp * harm * 0.62 * (0.86 + rng() * 0.28), attack: 0.0022 + 0.0006 * k, decay: dur / (1 + 0.4 * (k - 1)) });
  }
  mNoise(m, t, 0.014, { type: 'bandpass', freq: Math.min(5500, freq * 3.2), q: 1.4, amp: amp * 0.14, attack: 0.001, decay: 0.0035, seed: (seed || 9) + 3 });
}

/* ---------- SFX builders ---------- */
function buildSfx() {
  const files = {};
  /* Recorded foley (CC0) that ships in ./sounds — never overwrite it with the synth versions below. */
  const RECORDED = /^(dice-roll-|dice-bounce-|dice-settle-|step-|place$|enter$|capture$|capture-return$)/;
  const put = (name, mono, outMs) => {
    if (RECORDED.test(name)) return;
    if (outMs) fadeEdges(mono, 0.001, outMs / 1000);
    normalizePeak(mono, -2);
    files[name] = mono;
  };

  put('dice-roll-1', makeTumble(101, 0.62, 1.0), 24);
  put('dice-roll-2', makeTumble(207, 0.68, 0.95), 26);
  put('dice-roll-3', makeTumble(313, 0.58, 1.05), 22);
  put('dice-bounce-1', makeBounce(401, 1.0), 40);
  put('dice-bounce-2', makeBounce(509, 0.92), 40);
  put('dice-settle-1', makeSettle(601, 0), 55);
  put('dice-settle-2', makeSettle(709, 1), 55);

  put('step-1', makeStep(701, 1.000), 40);
  put('step-2', makeStep(803, 1.045), 40);
  put('step-3', makeStep(907, 0.958), 40);
  put('place', makePlace(), 55);
  put('enter', makeEnter(), 45);

  /* home: soft placement then a rising warm marimba/glock phrase */
  (function () {
    const m = mkMono(1.25);
    mTone(m, 0.001, 152, { amp: 0.26, attack: 0.004, decay: 0.055, endFreq: 120 });
    mTone(m, 0.001, 468, { amp: 0.22, attack: 0.003, decay: 0.045 });
    mNoise(m, 0.001, 0.04, { type: 'lowpass', freq: 300, q: 0.8, amp: 0.12, attack: 0.003, decay: 0.012, seed: 6101 });
    [[0.02, 'C5', 0.30, 0.42], [0.11, 'E5', 0.27, 0.44], [0.21, 'G5', 0.25, 0.48], [0.33, 'C6', 0.23, 0.72]].forEach(function (n, i) {
      const f = noteFreq(n[1]);
      mMallet(m, n[0], f, n[2], n[3]);
      mChime(m, n[0], f, n[2] * 0.22, n[3] * 1.15);
      if (i < 3) mPluck(m, n[0], f / 2, 0.11, 0.7, 6200 + i);
    });
    put('home', m, 260);
  })();

  /* capture: deep table knock + soft pop, then a tiny piece rattle */
  (function () {
    const m = mkMono(0.56);
    mTone(m, 0.001, 112, { amp: 0.60, attack: 0.003, decay: 0.100, endFreq: 80, glide: 0.11 });
    mTone(m, 0.001, 205, { amp: 0.42, attack: 0.002, decay: 0.068 });
    mTone(m, 0.001, 430, { amp: 0.26, attack: 0.0016, decay: 0.036 });
    mTone(m, 0.001, 860, { amp: 0.11, attack: 0.0014, decay: 0.017 });
    mNoise(m, 0.001, 0.07, { type: 'lowpass', freq: 420, q: 0.8, amp: 0.34, attack: 0.0015, decay: 0.021, seed: 6301 });
    mNoise(m, 0.001, 0.05, { type: 'bandpass', freq: 720, q: 1.7, amp: 0.44, attack: 0.0009, decay: 0.012, seed: 6302 });
    mNoise(m, 0.001, 0.02, { type: 'bandpass', freq: 2100, q: 1.3, amp: 0.15, attack: 0.0006, decay: 0.003, seed: 6303 });
    mTone(m, 0.048, 606, { amp: 0.09, attack: 0.002, decay: 0.021 });
    mNoise(m, 0.048, 0.03, { type: 'bandpass', freq: 1500, q: 1.4, amp: 0.065, attack: 0.001, decay: 0.005, seed: 6304 });
    put('capture', m, 90);
  })();

  /* captured piece arriving in its starting yard */
  (function () {
    const m = mkMono(0.4);
    mTone(m, 0.001, 242, { amp: 0.26, attack: 0.002, decay: 0.038 });
    mTone(m, 0.001, 642, { amp: 0.24, attack: 0.0016, decay: 0.028 });
    mTone(m, 0.001, 1284, { amp: 0.11, attack: 0.0013, decay: 0.016 });
    mNoise(m, 0.001, 0.03, { type: 'bandpass', freq: 1900, q: 1.3, amp: 0.13, attack: 0.001, decay: 0.004, seed: 6401 });
    mTone(m, 0.078, 522, { amp: 0.15, attack: 0.002, decay: 0.028 });
    mTone(m, 0.078, 1044, { amp: 0.065, attack: 0.0014, decay: 0.013 });
    mNoise(m, 0.078, 0.025, { type: 'bandpass', freq: 2300, q: 1.2, amp: 0.085, attack: 0.001, decay: 0.004, seed: 6402 });
    put('capture-return', m, 60);
  })();

  /* freeing one prisoner: light rising wooden/ceramic clicks */
  (function () {
    const m = mkMono(0.36);
    [[0.004, 640, 0.22, 0.032], [0.072, 810, 0.21, 0.030], [0.14, 1010, 0.20, 0.036]].forEach(function (n, i) {
      mTone(m, n[0], n[1], { amp: n[2], attack: 0.0018, decay: n[3] });
      mTone(m, n[0], n[1] * 2.05, { amp: n[2] * 0.32, attack: 0.0014, decay: n[3] * 0.5 });
      mTone(m, n[0], n[1] * 3.9, { amp: n[2] * 0.10, attack: 0.0012, decay: n[3] * 0.3 });
      mNoise(m, n[0], 0.02, { type: 'bandpass', freq: n[1] * 3.1, q: 1.3, amp: 0.08, attack: 0.001, decay: 0.003, seed: 6500 + i });
    });
    put('prisoner-free', m, 70);
  })();

  /* six: small cheerful two-note chime (G5 -> C6) with a soft pluck */
  (function () {
    const m = mkMono(0.95);
    mPluck(m, 0.004, noteFreq('C5'), 0.16, 0.9, 6601);
    mMallet(m, 0.012, noteFreq('G5'), 0.30, 0.30);
    mChime(m, 0.012, noteFreq('G5'), 0.09, 0.42);
    mMallet(m, 0.118, noteFreq('C6'), 0.34, 0.46);
    mChime(m, 0.118, noteFreq('C6'), 0.11, 0.62);
    put('six', m, 220);
  })();

  /* extra turn: understated rising two-note confirmation */
  (function () {
    const m = mkMono(0.66);
    mPluck(m, 0.004, noteFreq('C5'), 0.17, 0.55, 6611);
    mMallet(m, 0.010, noteFreq('E5'), 0.25, 0.26);
    mPluck(m, 0.098, noteFreq('G5'), 0.15, 0.55, 6612);
    mMallet(m, 0.104, noteFreq('G5'), 0.25, 0.30);
    put('bonus', m, 160);
  })();

  /* player's turn: one gentle warm note with a soft fifth */
  (function () {
    const m = mkMono(1.15);
    mMallet(m, 0.008, noteFreq('A4'), 0.26, 0.48);
    mChime(m, 0.008, noteFreq('A4'), 0.08, 0.70);
    mMallet(m, 0.022, noteFreq('E5'), 0.10, 0.36);
    mPluck(m, 0.008, noteFreq('A3'), 0.13, 1.0, 6621);
    put('your-turn', m, 280);
  })();

  /* invalid: quiet muted wooden knock */
  (function () {
    const m = mkMono(0.2);
    mTone(m, 0.0015, 262, { amp: 0.44, attack: 0.004, decay: 0.036, endFreq: 236 });
    mTone(m, 0.0015, 524, { amp: 0.18, attack: 0.003, decay: 0.020 });
    mTone(m, 0.0015, 980, { amp: 0.05, attack: 0.0025, decay: 0.010 });
    mNoise(m, 0.0015, 0.035, { type: 'lowpass', freq: 620, q: 0.9, amp: 0.20, attack: 0.002, decay: 0.010, seed: 6631 });
    put('blocked', m, 45);
  })();
  /* pass: softer, shorter muted tap */
  (function () {
    const m = mkMono(0.16);
    mTone(m, 0.0015, 300, { amp: 0.36, attack: 0.004, decay: 0.030, endFreq: 270 });
    mTone(m, 0.0015, 590, { amp: 0.12, attack: 0.003, decay: 0.016 });
    mNoise(m, 0.0015, 0.03, { type: 'lowpass', freq: 560, q: 0.9, amp: 0.14, attack: 0.002, decay: 0.008, seed: 6635 });
    put('pass', m, 40);
  })();

  /* win: short warm acoustic melody (harp arpeggio, marimba lead, soft glock, warm pad) */
  (function () {
    const m = mkMono(3.5);
    const lead = [[0.00, 'C5', 0.30, 0.42], [0.17, 'E5', 0.28, 0.44], [0.34, 'G5', 0.29, 0.48], [0.53, 'C6', 0.31, 0.62], [0.94, 'G5', 0.20, 0.60], [1.12, 'C6', 0.22, 1.15]];
    lead.forEach(function (n, i) { mMallet(m, n[0] + 0.008, noteFreq(n[1]), n[2], n[3]); mChime(m, n[0] + 0.008, noteFreq(n[1]), n[2] * 0.20, n[3] * 1.1); });
    [['C4', 0.00], ['E4', 0.085], ['G4', 0.17], ['C5', 0.255], ['E5', 0.34], ['G5', 0.46]].forEach(function (n, i) {
      mPluck(m, n[1], noteFreq(n[0]), 0.20 - i * 0.012, 1.3, 6700 + i);
    });
    /* soft chord under the final note */
    [['C4', 0.94], ['E4', 0.94], ['G4', 0.94], ['C5', 0.94]].forEach(function (n, i) {
      mPluck(m, n[1], noteFreq(n[0]), 0.19, 2.3, 6720 + i);
      mMallet(m, n[1] + 0.004, noteFreq(n[0]) * 2, 0.075, 1.2);
    });
    [['C3', 0.92, 0.11], ['G3', 0.92, 0.075], ['E4', 0.92, 0.06]].forEach(function (n) {
      mChime(m, n[1], noteFreq(n[0]), n[2], 1.8);
    });
    /* very soft shaker sparkle */
    for (let i = 0; i < 9; i++) mNoise(m, 0.06 + i * 0.075, 0.11, { type: 'bandpass', freq: 5600 + (i % 3) * 500, q: 0.9, amp: 0.031 * (1 - i * 0.07), attack: 0.014, decay: 0.032, seed: 6740 + i });
    put('win', m, 700);
  })();

  /* lose: gentle descending three-note phrase */
  (function () {
    const m = mkMono(2.2);
    [['E4', 0.01, 0.26, 0.5], ['D4', 0.24, 0.24, 0.55], ['C4', 0.50, 0.24, 0.95]].forEach(function (n, i) {
      mMallet(m, n[1], noteFreq(n[0]), n[2], n[3]);
      mPluck(m, n[1], noteFreq(n[0]) / 2, 0.14, 1.4, 6800 + i);
    });
    put('lose', m, 420);
  })();

  /* game start: pleasant short introductory chime */
  (function () {
    const m = mkMono(2.1);
    mPluck(m, 0.004, noteFreq('C4'), 0.19, 1.4, 6901);
    mPluck(m, 0.075, noteFreq('G4'), 0.17, 1.3, 6902);
    mPluck(m, 0.15, noteFreq('E5'), 0.15, 1.2, 6903);
    mMallet(m, 0.18, noteFreq('C5'), 0.24, 0.40);
    mMallet(m, 0.33, noteFreq('E5'), 0.24, 0.42);
    mMallet(m, 0.48, noteFreq('G5'), 0.25, 0.46);
    mMallet(m, 0.66, noteFreq('C6'), 0.26, 0.85);
    mChime(m, 0.66, noteFreq('C6'), 0.08, 0.95);
    [['C3', 0.62, 0.09], ['G3', 0.62, 0.07], ['E4', 0.62, 0.055]].forEach(function (n) { mChime(m, n[1], noteFreq(n[0]), n[2], 1.2); });
    put('game-start', m, 480);
  })();

  /* UI: soft wooden ticks (never electronic beeps) */
  function makeTick(seed, f, amp, dec) {
    const m = mkMono(0.085);
    mTone(m, 0.0008, f, { amp: amp, attack: 0.0018, decay: dec });
    mTone(m, 0.0008, f * 2.12, { amp: amp * 0.32, attack: 0.0014, decay: dec * 0.42 });
    mTone(m, 0.0008, f * 3.85, { amp: amp * 0.10, attack: 0.0012, decay: dec * 0.22 });
    mNoise(m, 0.0008, 0.012, { type: 'bandpass', freq: Math.min(5200, f * 3.1), q: 1.4, amp: amp * 0.22, attack: 0.001, decay: 0.0026, seed: seed });
    fadeEdges(m, 0.0005, 0.02);
    return m;
  }
  put('ui-tap', makeTick(7101, 930, 0.42, 0.013), 20);
  put('ui-select', makeTick(7102, 1180, 0.40, 0.012), 20);
  (function () {
    const m = mkMono(0.16);
    const a = makeTick(7103, 820, 0.42, 0.012), b = makeTick(7104, 1120, 0.36, 0.012);
    m.set(a, 0); for (let i = 0; i < b.length && 900 + i < m.length; i++) m[900 + i] += b[i];
    put('ui-on', m, 25);
  })();
  (function () {
    const m = mkMono(0.16);
    const a = makeTick(7105, 1080, 0.42, 0.012), b = makeTick(7106, 760, 0.36, 0.013);
    m.set(a, 0); for (let i = 0; i < b.length && 900 + i < m.length; i++) m[900 + i] += b[i];
    put('ui-off', m, 25);
  })();

  /* fan: soft card / wood swish */
  (function () {
    const m = mkMono(0.42);
    for (let i = 0; i < 5; i++) {
      mNoise(m, 0.004 + i * 0.034, 0.11, { type: 'bandpass', freq: 1700 + i * 380, q: 1.1, amp: 0.22 * (1 - i * 0.11), attack: 0.016, decay: 0.03, seed: 7200 + i });
    }
    put('fan', m, 110);
  })();

  /* pulse: tiny soft chime used by the opening */
  (function () {
    const m = mkMono(0.7);
    mChime(m, 0.006, noteFreq('C6'), 0.22, 0.42);
    mMallet(m, 0.006, noteFreq('G5'), 0.14, 0.30);
    put('pulse', m, 180);
  })();

  return files;
}

/* ============================================================
   STEREO MUSIC PRIMITIVES
   ============================================================ */
function mkStereo(sec) {
  const n = Math.max(1, Math.ceil(sec * SR));
  return { L: new Float32Array(n), R: new Float32Array(n), n: n };
}
function addTone(ch, startSec, freq, o) {
  o = o || {};
  const L = ch.L, R = ch.R, len = L.length;
  const start = Math.max(0, Math.round(startSec * SR));
  if (start >= len) return;
  const decay = o.decay || 0.3;
  const attack = Math.max(0.0005, o.attack == null ? 0.003 : o.attack);
  const dur = o.length != null ? o.length : attack + decay * 6.8;
  const n = Math.min(len - start, Math.ceil(dur * SR));
  const pan = clamp(o.pan || 0, -1, 1);
  const gl = Math.cos((pan + 1) * Math.PI / 4), gr = Math.sin((pan + 1) * Math.PI / 4);
  const amp = o.amp == null ? 0.2 : o.amp;
  const f0 = freq, f1 = o.endFreq || 0;
  const hold = o.hold || 0, rel = o.release || 0, sus = o.sustain == null ? 1 : o.sustain;
  const glide = Math.min(dur, o.glide || 0.25);
  let ph = o.phase || 0;
  for (let i = 0; i < n; i++) {
    const tt = i / SR;
    let e;
    if (rel > 0) {
      const a = 1 - Math.exp(-tt / (attack / 2.5));
      const dec = sus + (1 - sus) * Math.exp(-tt / (decay / 4.5));
      let r = 1;
      if (tt > hold) { const k = (tt - hold) / rel; if (k >= 1) break; r = 0.5 + 0.5 * Math.cos(Math.PI * k); }
      e = a * dec * r;
    } else {
      e = (1 - Math.exp(-tt / (attack / 2.5))) * Math.exp(-tt / decay);
    }
    const f = f1 ? f0 * Math.pow(f1 / f0, Math.min(1, tt / glide)) : f0;
    ph += TAU * f / SR;
    const s = Math.sin(ph) * amp * e;
    L[start + i] += s * gl; R[start + i] += s * gr;
  }
}
function addNoise(ch, startSec, dur, o) {
  o = o || {};
  const L = ch.L, R = ch.R, len = L.length;
  const start = Math.round(startSec * SR);
  if (start >= len) return;
  const n = Math.min(len - start, Math.ceil(dur * SR));
  if (n <= 0) return;
  const b = new Float32Array(n);
  const rng = makeRng(o.seed || 555);
  for (let i = 0; i < n; i++) b[i] = rng() * 2 - 1;
  biquad(b, o.type || 'bandpass', o.freq || 2000, o.q == null ? 1 : o.q);
  const a = Math.max(0.0002, o.attack == null ? 0.0008 : o.attack);
  const d = Math.max(0.002, o.decay == null ? dur / 4 : o.decay);
  const amp = o.amp == null ? 0.2 : o.amp;
  const pan = clamp(o.pan || 0, -1, 1);
  const gl = Math.cos((pan + 1) * Math.PI / 4), gr = Math.sin((pan + 1) * Math.PI / 4);
  const relHold = o.hold || 0, rel = o.release || 0;
  for (let i = 0; i < n; i++) {
    const tt = i / SR;
    let e = (1 - Math.exp(-tt / (a / 2.5))) * Math.exp(-tt / d);
    if (rel > 0) {
      let r = 1;
      if (tt > relHold) { const k = (tt - relHold) / rel; if (k >= 1) break; r = 0.5 + 0.5 * Math.cos(Math.PI * k); }
      e = (1 - Math.exp(-tt / (a / 2.5))) * r;
    }
    const s = b[i] * amp * e;
    L[start + i] += s * gl; R[start + i] += s * gr;
  }
}

/* felt piano: soft hammer, inharmonic partials, two slightly detuned layers */
function pianoIn(ch, t, freq, amp, pan, seed) {
  const rng = makeRng(seed || 11);
  const base = clamp(1.9 * Math.pow(220 / freq, 0.32), 0.8, 3.0);
  const layers = [[-1.6, -0.22, 1.0], [1.6, 0.22, 0.82]];
  for (const ly of layers) {
    const f0 = freq * Math.pow(2, ly[0] / 1200);
    const maxK = Math.min(10, Math.floor(8200 / f0));
    for (let k = 1; k <= maxK; k++) {
      const inh = Math.sqrt(1 + 0.00036 * k * k + 0.000018 * k * k * k);
      const fk = f0 * k * inh;
      if (fk > 9000) break;
      const harm = (1 / Math.pow(k, 1.55)) * Math.exp(-(k - 1) / 5.5);
      addTone(ch, t, fk, { amp: amp * ly[2] * harm * 0.55, attack: 0.007 + 0.0012 * k, decay: base / (1 + 0.24 * (k - 1)), phase: rng() * 0.5, pan: clamp(pan + ly[1], -0.9, 0.9) });
    }
  }
  addNoise(ch, t, 0.06, { type: 'lowpass', freq: 240, q: 0.7, amp: amp * 0.20, attack: 0.005, decay: 0.016, pan: pan, seed: (seed || 11) + 3 });
  addNoise(ch, t, 0.03, { type: 'bandpass', freq: Math.min(3400, Math.max(500, freq * 2.2)), q: 0.8, amp: amp * 0.045, attack: 0.003, decay: 0.007, pan: pan, seed: (seed || 11) + 9 });
}
/* warm plucked string (harp / nylon guitar) */
function pluckIn(ch, t, freq, amp, pan, seed) {
  const rng = makeRng(seed || 7);
  const baseDur = clamp(1.45 * Math.pow(220 / freq, 0.30), 0.65, 2.2);
  const layers = [[-3, -0.28, 1.0], [3, 0.28, 0.72]];
  for (const ly of layers) {
    const f0 = freq * Math.pow(2, ly[0] / 1200);
    const maxK = Math.min(14, Math.floor(8800 / f0));
    for (let k = 1; k <= maxK; k++) {
      const harm = (1 / Math.pow(k, 1.38)) * Math.exp(-(k - 1) / 6.0);
      addTone(ch, t + (k - 1) * 0.0005, f0 * k * (1 + 0.00006 * k * k), {
        amp: amp * ly[2] * harm * 0.55 * (0.85 + rng() * 0.3), attack: 0.0022 + 0.0006 * k,
        decay: baseDur / (1 + 0.42 * (k - 1)), phase: rng() * 0.6, pan: clamp(pan + ly[1], -0.9, 0.9)
      });
    }
  }
  addNoise(ch, t, 0.02, { type: 'bandpass', freq: Math.min(5600, freq * 3.2), q: 1.4, amp: amp * 0.15, attack: 0.001, decay: 0.004, pan: pan, seed: (seed || 7) + 5 });
}
/* marimba: warm wooden mallet note */
function marimbaIn(ch, t, freq, amp, pan, seed) {
  const rng = makeRng(seed || 17);
  const base = clamp(0.55 * Math.pow(440 / freq, 0.45), 0.22, 0.8);
  const parts = [[1, 1, 1], [3.93, 0.22, 0.26], [9.2, 0.055, 0.09]];
  for (const p of parts) {
    const fk = freq * p[0] * (1 + (rng() - 0.5) * 0.004);
    if (fk > 10500) continue;
    addTone(ch, t, fk, { amp: amp * p[1] * 0.85, attack: p[0] === 1 ? 0.0035 : 0.0018, decay: base * p[2], pan: clamp(pan + (p[0] > 1 ? 0.05 : 0), -0.9, 0.9) });
  }
  addNoise(ch, t, 0.02, { type: 'bandpass', freq: Math.min(4500, freq * 2.6), q: 1.1, amp: amp * 0.11, attack: 0.0015, decay: 0.004, pan: pan, seed: (seed || 17) + 1 });
}
/* soft glockenspiel sparkle */
function glockIn(ch, t, freq, amp, pan, seed) {
  const parts = [[1, 1, 1], [2.76, 0.28, 0.5], [5.4, 0.09, 0.25], [8.93, 0.03, 0.12]];
  for (const p of parts) {
    if (freq * p[0] > 12000) continue;
    addTone(ch, t, freq * p[0], { amp: amp * 0.5 * p[1], attack: 0.002, decay: 0.9 * p[2], pan: pan });
  }
  addNoise(ch, t, 0.015, { type: 'bandpass', freq: Math.min(7000, freq * 3), q: 1.5, amp: amp * 0.06, attack: 0.001, decay: 0.003, pan: pan, seed: (seed || 23) + 1 });
}
/* warm string pad note */
function padIn(ch, t, freq, amp, hold, release, pan, seed) {
  const layers = [[-4, -0.3], [4, 0.3]];
  const parts = [[1, 1], [2, 0.26], [3, 0.12], [4, 0.055], [5, 0.025]];
  for (const ly of layers) {
    for (const p of parts) {
      addTone(ch, t, freq * p[0] * Math.pow(2, ly[0] / 1200), {
        amp: amp * p[1] * 0.5, attack: 1.1, decay: 6, length: hold + release, hold: hold, release: release, sustain: 0.82,
        pan: clamp((pan || 0) + ly[1], -0.9, 0.9), phase: (seed || 1) * 0.7 + p[0]
      });
    }
  }
  addNoise(ch, t, hold * 0.5 + release, { type: 'bandpass', freq: clamp(freq * 2, 200, 1800), q: 0.6, amp: amp * 0.028, attack: 1.0, decay: 8, pan: pan, seed: (seed || 1) + 4, hold: hold * 0.5, release: release });
}
/* soft upright-style bass */
function bassIn(ch, t, freq, amp, decay, pan) {
  addTone(ch, t, freq, { amp: amp, attack: 0.009, decay: decay, glide: 0.1 });
  addTone(ch, t, freq * 2, { amp: amp * 0.30, attack: 0.007, decay: decay * 0.42 });
  addTone(ch, t, freq * 3, { amp: amp * 0.07, attack: 0.006, decay: decay * 0.20 });
  addNoise(ch, t, 0.05, { type: 'lowpass', freq: 180, q: 0.7, amp: amp * 0.22, attack: 0.004, decay: 0.015, pan: pan || 0, seed: 31 });
}
/* very soft shaker */
function shakerIn(ch, t, amp, pan, seed) {
  addNoise(ch, t, 0.09, { type: 'bandpass', freq: 6000, q: 0.9, amp: amp, attack: 0.013, decay: 0.028, pan: pan, seed: seed });
  addNoise(ch, t, 0.12, { type: 'highpass', freq: 3600, q: 0.7, amp: amp * 0.35, attack: 0.017, decay: 0.037, pan: pan, seed: seed + 3 });
}
/* tiny wooden tick */
function tickIn(ch, t, freq, amp, pan) {
  addTone(ch, t, freq, { amp: amp, attack: 0.0016, decay: 0.030, pan: pan });
  addTone(ch, t, freq * 2.45, { amp: amp * 0.28, attack: 0.0012, decay: 0.012, pan: pan });
  addNoise(ch, t, 0.014, { type: 'bandpass', freq: freq * 3.4, q: 1.5, amp: amp * 0.35, attack: 0.0008, decay: 0.0024, pan: pan, seed: 41 });
}

/* circular Schroeder room: wrap-around so the tail of the last bar melts into bar one */
function circularReverb(ch, o) {
  const L = ch.L, R = ch.R, n = L.length;
  const combs = [[1116, 1188, 1277, 1356], [1139, 1211, 1300, 1379]];
  const allp = [[556, 441], [579, 464]];
  const fb = 0.80, damp = 0.36, apg = 0.5;
  const inL = new Float32Array(n), inR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    inL[i] = L[i] * 0.8 + R[i] * 0.2;
    inR[i] = R[i] * 0.8 + L[i] * 0.2;
  }
  const wetL = new Float32Array(n), wetR = new Float32Array(n);
  const wet = [wetL, wetR];
  for (let c = 0; c < 2; c++) {
    const inp = c === 0 ? inL : inR;
    const out = wet[c];
    const bufs = combs[c].map(d => new Float32Array(d));
    const idx = new Int32Array(4), lp = new Float32Array(4);
    const abufs = allp[c].map(d => new Float32Array(d));
    const aidx = new Int32Array(2);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        let sum = 0;
        const x = inp[i] * 0.25;
        for (let k = 0; k < 4; k++) {
          const b = bufs[k], bi = idx[k];
          const o0 = b[bi];
          lp[k] = o0 * (1 - damp) + lp[k] * damp;
          b[bi] = x + lp[k] * fb;
          idx[k] = bi + 1 >= b.length ? 0 : bi + 1;
          sum += o0;
        }
        let sig = sum * 0.25;
        for (let k = 0; k < 2; k++) {
          const b = abufs[k], bi = aidx[k];
          const bo = b[bi];
          const y = -apg * sig + bo;
          b[bi] = sig + apg * bo;
          aidx[k] = bi + 1 >= b.length ? 0 : bi + 1;
          sig = y;
        }
        if (pass === 1) out[i] = sig;
      }
    }
  }
  /* warm the wet signal: cut mud and hiss */
  biquadCircular(wetL, 'highpass', 190, 0.7); biquadCircular(wetR, 'highpass', 190, 0.7);
  biquadCircular(wetL, 'lowpass', 4200, 0.7); biquadCircular(wetR, 'lowpass', 4200, 0.7);
  const dryRms = rmsOf([L, R]) || 1, wetRms = rmsOf([wetL, wetR]) || 1;
  const g = (dryRms / wetRms) * (o.mix == null ? 0.2 : o.mix);
  for (let i = 0; i < n; i++) { L[i] += wetL[i] * g; R[i] += wetR[i] * g; }
}

function foldToLoop(dry, loopLen) {
  const L = new Float32Array(loopLen), R = new Float32Array(loopLen);
  for (let i = 0; i < loopLen; i++) { L[i] = dry.L[i] || 0; R[i] = dry.R[i] || 0; }
  for (let i = loopLen; i < dry.n; i++) {
    const k = (i - loopLen) % loopLen;
    L[k] += dry.L[i]; R[k] += dry.R[i];
  }
  return { L: L, R: R, n: loopLen };
}
function finishMusic(loop, o) {
  /* gentle master softness: tame the extreme top, then set loudness + ceiling */
  biquadCircular(loop.L, 'lowpass', 8800, 0.7); biquadCircular(loop.R, 'lowpass', 8800, 0.7);
  biquadCircular(loop.L, 'highpass', 28, 0.7); biquadCircular(loop.R, 'highpass', 28, 0.7);
  const rms = rmsOf([loop.L, loop.R]) || 1, pk = peakOf([loop.L, loop.R]) || 1;
  let g = Math.pow(10, (o.rmsDb == null ? -24 : o.rmsDb) / 20) / rms;
  const ceil = Math.pow(10, (o.peakDb == null ? -6 : o.peakDb) / 20);
  if (pk * g > ceil) g = ceil / pk;
  for (let i = 0; i < loop.L.length; i++) { loop.L[i] *= g; loop.R[i] *= g; }
  return { rmsPa: rms * g, peak: pk * g };
}

/* ---------- chord book ---------- */
const CHORDS = {
  Cmaj9: ['C3', 'G3', 'B3', 'D4', 'E4'],
  Cmaj7: ['C3', 'G3', 'B3', 'E4', 'G4'],
  Am7: ['A2', 'E3', 'G3', 'C4', 'E4'],
  Am9: ['A2', 'E3', 'B3', 'C4', 'E4'],
  Fmaj7: ['F2', 'C3', 'E3', 'A3', 'C4'],
  Fmaj9: ['F2', 'C3', 'E3', 'G3', 'A3'],
  G6: ['G2', 'D3', 'B3', 'E4'],
  G7sus: ['G2', 'D3', 'C4', 'F4'],
  Em7: ['E2', 'B2', 'G3', 'D4', 'E4'],
  Dm7: ['D3', 'A3', 'C4', 'F4'],
  Dm9: ['D3', 'A3', 'C4', 'E4', 'F4']
};
const BASS = { Cmaj9: 'C2', Cmaj7: 'C2', Am7: 'A2', Am9: 'A2', Fmaj7: 'F2', Fmaj9: 'F2', G6: 'G2', G7sus: 'G2', Em7: 'E2', Dm7: 'D2', Dm9: 'D2' };

function makeComposer(bpm, bars) {
  const loopSamples = Math.round(bars * 4 * 60 / bpm * SR);
  const totalSec = loopSamples / SR;
  const beat = totalSec / (bars * 4);
  const bar = beat * 4;
  const dry = mkStereo(totalSec + 10);
  const hum = makeRng(9001 + bpm);
  const rng = () => hum();
  const at = (b, p) => (b * 4 + p) * beat + (rng() - 0.5) * 0.022;
  const mixChord = (name, startBar, barCount, style, seed) => {
    const tones = CHORDS[name];
    if (!tones) throw new Error('unknown chord ' + name);
    const t0 = startBar * bar;
    const hold = barCount * bar;
    /* warm pad: three upper chord tones */
    const padNotes = [tones[Math.max(0, tones.length - 4)], tones[Math.max(0, tones.length - 3)], tones[Math.max(0, tones.length - 2)]];
    padNotes.forEach(function (nm, i) {
      padIn(dry, t0, noteFreq(nm), style.padAmp || 0.075, hold * 0.88, 1.7, (i - 1) * 0.35, seed + i);
    });
    /* bass */
    const bf = noteFreq(BASS[name]);
    bassIn(dry, at(startBar, 0) + 0.002, bf, style.bassAmp || 0.15, Math.min(1.35, bar * 0.52), 0);
    if (barCount > 1) {
      bassIn(dry, at(startBar + 1, style.bassBeat || 1.5), bf, (style.bassAmp || 0.15) * 0.55, 0.7, 0);
    }
    /* pluck arpeggio */
    const ext = tones.slice().map(noteFreq).sort((a, b) => a - b).map(f => f * 2);
    const ext2 = ext.concat(tones.slice().map(noteFreq).sort((a, b) => a - b).map(f => f * 4));
    const pattern = style.pluckPattern || [0, 1, 2, 3, 2, 4, 3, 2];
    for (let b = 0; b < barCount; b++) {
      const barIdx = startBar + b;
      for (let s = 0; s < pattern.length; s++) {
        if (style.pluckRest && style.pluckRest(barIdx, s)) continue;
        const p = s * 0.5;
        const idx = pattern[s];
        const f = ext2[Math.min(ext2.length - 1, idx)];
        const accent = (s === 0 || s === 4) ? 1.22 : (s % 2 === 0 ? 0.92 : 0.78);
        const amp = (style.pluckAmp || 0.045) * accent * (0.85 + rng() * 0.3);
        pluckIn(dry, at(barIdx, p), f, amp, (s % 2 ? 1 : -1) * 0.22, Math.floor(rng() * 99999));
      }
    }
  };
  return { loopSamples: loopSamples, totalSec: totalSec, beat: beat, bar: bar, dry: dry, rng: rng, at: at, mixChord: mixChord };
}

/* ---------- gameplay loop: 92 BPM, 32 bars (A: piano + harp, B: marimba variation) ---------- */
function renderGameMusic() {
  const c = makeComposer(92, 32);
  const P_A = ['Cmaj9', 'Am7', 'Fmaj7', 'G6', 'Cmaj9', 'Em7', 'Fmaj7', 'G7sus'];
  const P_B = ['Am9', 'Fmaj7', 'Cmaj9', 'G6', 'Dm9', 'Am7', 'Fmaj7', 'G7sus'];
  const rng = c.rng;

  /* --- A: bars 0-15 (two bars per chord) --- */
  P_A.forEach(function (name, i) {
    const b0 = i * 2;
    c.mixChord(name, b0, 2, {
      padAmp: 0.072, bassAmp: 0.15, bassBeat: 2.5, pluckAmp: 0.040,
      pluckPattern: [0, 1, 2, 3, 2, 4, 3, 2],
      pluckRest: function (barIdx, s) { return (barIdx % 2 === 1 && s === 7); }
    }, 100 + i * 7);
    /* felt piano left hand (soft re-struck chord) */
    const tones = CHORDS[name].map(noteFreq).sort((a, b) => a - b);
    pianoIn(c.dry, c.at(b0, 0) + 0.004, tones[0], 0.060, -0.16, 500 + i * 3);
    pianoIn(c.dry, c.at(b0, 0) + 0.010, tones[2], 0.045, 0.10, 501 + i * 3);
    pianoIn(c.dry, c.at(b0, 2.5), tones[1], 0.036, -0.05, 502 + i * 3);
    pianoIn(c.dry, c.at(b0 + 1, 0) + 0.004, tones[1], 0.044, 0.14, 503 + i * 3);
    pianoIn(c.dry, c.at(b0 + 1, 0) + 0.012, tones[3], 0.038, -0.12, 504 + i * 3);
  });
  /* A: sparse felt piano melody */
  const melA = [
    [0, 1.5, 'E5', 0.058], [0, 3.0, 'G5', 0.050], [1, 1.0, 'E5', 0.044], [1, 3.5, 'D5', 0.042],
    [2, 0.5, 'C5', 0.056], [2, 2.0, 'E5', 0.046], [3, 1.0, 'D5', 0.044],
    [4, 1.0, 'G4', 0.052], [4, 2.5, 'C5', 0.050], [4, 3.5, 'E5', 0.044], [5, 1.0, 'D5', 0.044], [5, 3.0, 'B4', 0.044],
    [6, 0.5, 'A4', 0.050], [6, 2.0, 'C5', 0.048], [7, 1.0, 'B4', 0.040], [7, 3.0, 'D5', 0.038],
    [8, 1.5, 'E5', 0.056], [8, 3.0, 'G5', 0.048], [9, 1.0, 'E5', 0.042], [9, 3.5, 'D5', 0.040],
    [10, 0.5, 'C5', 0.052], [10, 2.0, 'E5', 0.044], [11, 1.0, 'D5', 0.042],
    [12, 1.0, 'G4', 0.050], [12, 2.5, 'C5', 0.048], [12, 3.5, 'E5', 0.042], [13, 1.0, 'G5', 0.046], [13, 3.0, 'E5', 0.042],
    [14, 0.5, 'A4', 0.048], [14, 2.0, 'C5', 0.046], [15, 1.0, 'B4', 0.038], [15, 2.5, 'D5', 0.038]
  ];
  melA.forEach(function (n, i) {
    pianoIn(c.dry, c.at(n[0], n[1]) + 0.006, noteFreq(n[2]), n[3], (i % 2 ? 0.14 : -0.10), 800 + i);
  });
  /* A: sparse soft marimba answers every fourth bar */
  [[3, 2.5, 'G5'], [3, 3.0, 'E5'], [7, 2.5, 'D5'], [7, 3.0, 'C5'], [11, 2.5, 'G5'], [11, 3.0, 'E5'], [15, 2.5, 'G5'], [15, 3.0, 'B5']].forEach(function (n, i) {
    marimbaIn(c.dry, c.at(n[0], n[1]) + 0.01, noteFreq(n[2]), 0.036, 0.24, 900 + i);
  });

  /* --- B: bars 16-31: marimba melody + fuller piano, sparser harp --- */
  P_B.forEach(function (name, i) {
    const b0 = 16 + i * 2;
    c.mixChord(name, b0, 2, {
      padAmp: 0.078, bassAmp: 0.155, bassBeat: 2.0, pluckAmp: 0.038,
      pluckPattern: [0, 2, 3, 4, 3, 5],
      pluckRest: function (barIdx, s) { return (barIdx % 2 === 1 && s === 5); }
    }, 200 + i * 7);
    const tones = CHORDS[name].map(noteFreq).sort((a, b) => a - b);
    [0, 1].forEach(function (bb) {
      pianoIn(c.dry, c.at(b0 + bb, 0) + 0.004, tones[1], 0.050, -0.18, 520 + i * 4 + bb);
      pianoIn(c.dry, c.at(b0 + bb, 0) + 0.012, tones[2], 0.040, 0.08, 521 + i * 4 + bb);
      pianoIn(c.dry, c.at(b0 + bb, 2.0), tones[3], 0.036, 0.16, 522 + i * 4 + bb);
    });
  });
  const melB = [
    [16, 1.0, 'E5', 0.066], [16, 2.5, 'A5', 0.060], [17, 1.5, 'G5', 0.056], [17, 3.0, 'E5', 0.050],
    [18, 0.5, 'C5', 0.066], [18, 2.0, 'F5', 0.060], [19, 1.0, 'A5', 0.060], [19, 3.5, 'G5', 0.050],
    [20, 1.0, 'E5', 0.066], [20, 2.5, 'G5', 0.058], [21, 1.5, 'C6', 0.062], [21, 3.0, 'B5', 0.050],
    [22, 0.5, 'G5', 0.062], [22, 2.0, 'D5', 0.056], [23, 1.5, 'E5', 0.054], [23, 3.5, 'D5', 0.046],
    [24, 1.0, 'F5', 0.066], [24, 2.5, 'A5', 0.058], [25, 1.5, 'C6', 0.058], [25, 3.0, 'A5', 0.050],
    [26, 0.5, 'E5', 0.062], [26, 2.0, 'C5', 0.056], [27, 1.5, 'A4', 0.054], [27, 3.5, 'C5', 0.046],
    [28, 1.0, 'F5', 0.062], [28, 2.5, 'A5', 0.058], [29, 1.5, 'G5', 0.056], [29, 3.0, 'F5', 0.050],
    [30, 1.0, 'D5', 0.056], [30, 2.5, 'G5', 0.056], [31, 1.0, 'C5', 0.052], [31, 3.0, 'D5', 0.046]
  ];
  melB.forEach(function (n, i) {
    marimbaIn(c.dry, c.at(n[0], n[1]) + 0.008, noteFreq(n[2]), n[3], (i % 2 ? 0.26 : -0.22), 1000 + i);
  });

  /* soft shaker: light offbeats, barely there */
  for (let b = 0; b < 32; b++) {
    const inB = b >= 16;
    shakerIn(c.dry, c.at(b, 1.0), inB ? 0.020 : 0.016, 0.18, 3000 + b);
    shakerIn(c.dry, c.at(b, 3.0), inB ? 0.024 : 0.018, -0.18, 3100 + b);
    if (b % 2 === 1) shakerIn(c.dry, c.at(b, 3.5), 0.011, 0.08, 3200 + b);
    if (inB && b % 4 === 3) tickIn(c.dry, c.at(b, 2.75), 1080, 0.012, -0.2);
  }
  /* soft brush swells at the two section changes so the variation feels natural */
  [[15, 2.5, 0.026], [31, 2.5, 0.030]].forEach(function (s) {
    addNoise(c.dry, c.at(s[0], s[1]), 1.7, { type: 'bandpass', freq: 1300, q: 0.6, amp: s[2], attack: 1.2, decay: 8, pan: 0.1, seed: 3300 + s[0], hold: 0.35, release: 1.1 });
  });

  const loop = foldToLoop(c.dry, c.loopSamples);
  circularReverb(loop, { mix: 0.19 });
  const levels = finishMusic(loop, { rmsDb: -27, peakDb: -10 });
  return { loop: loop, levels: levels, seconds: loop.n / SR, bpm: 92, bars: 32 };
}

/* ---------- menu loop: 84 BPM, 16 bars, softer piano + harp arrangement ---------- */
function renderMenuMusic() {
  const c = makeComposer(84, 16);
  const P = ['Cmaj9', 'Am7', 'Fmaj7', 'G6', 'Cmaj9', 'Dm9', 'Fmaj7', 'G7sus'];
  P.forEach(function (name, i) {
    const b0 = i * 2;
    c.mixChord(name, b0, 2, {
      padAmp: 0.082, bassAmp: 0.135, bassBeat: 2.5, pluckAmp: 0.036,
      pluckPattern: [0, 2, 3, 4, 2, 3],
      pluckRest: function (barIdx, s) { return (s === 5) || (barIdx % 2 === 1 && s === 4); }
    }, 400 + i * 9);
    const tones = CHORDS[name].map(noteFreq).sort((a, b) => a - b);
    /* close, cradling piano arpeggio */
    const arm = [0, 1, 2, 3, 2, 3, 4, 2];
    arm.forEach(function (idx, s) {
      if (s === 7) return;
      const f = tones[Math.min(tones.length - 1, idx % tones.length)] * (idx >= tones.length ? 2 : 1);
      pianoIn(c.dry, c.at(b0 + (s >= 4 ? 1 : 0), (s % 4) * 1.0 + (s >= 4 ? 0 : 0)) + 0.006, f, (s === 0 ? 0.058 : 0.044) * (0.88 + c.rng() * 0.24), (s % 2 ? 0.14 : -0.14), 1400 + i * 13 + s);
    });
  });
  const melM = [
    [0, 1.5, 'G4', 0.060], [0, 3.0, 'C5', 0.054], [1, 1.0, 'E5', 0.050],
    [2, 0.5, 'E4', 0.056], [2, 2.0, 'A4', 0.052], [3, 1.5, 'C5', 0.046],
    [4, 1.0, 'A4', 0.056], [4, 2.5, 'C5', 0.052], [5, 1.5, 'E5', 0.046],
    [6, 0.5, 'D4', 0.056], [6, 2.0, 'G4', 0.052], [7, 1.5, 'B4', 0.046],
    [8, 1.0, 'E4', 0.056], [8, 2.5, 'G4', 0.052], [9, 1.5, 'D5', 0.046],
    [10, 0.5, 'F4', 0.054], [10, 2.0, 'A4', 0.052], [11, 1.5, 'C5', 0.046],
    [12, 1.0, 'A4', 0.056], [12, 3.0, 'C5', 0.050], [13, 1.5, 'A4', 0.046],
    [14, 0.5, 'F4', 0.054], [14, 2.0, 'C5', 0.050], [15, 1.5, 'D5', 0.044], [15, 3.0, 'B4', 0.044]
  ];
  melM.forEach(function (n, i) {
    pianoIn(c.dry, c.at(n[0], n[1]) + 0.008, noteFreq(n[2]), n[3], (i % 2 ? 0.12 : -0.12), 1600 + i);
  });
  /* rare glock sparkles */
  [[3, 2.5, 'G5'], [7, 3.0, 'D6'], [11, 2.5, 'A5'], [15, 3.0, 'C6']].forEach(function (n, i) {
    glockIn(c.dry, c.at(n[0], n[1]) + 0.02, noteFreq(n[2]), 0.032, 0.28, 1700 + i);
  });
  /* a breath of soft shaker on the even bars only */
  for (let b = 0; b < 16; b += 2) {
    shakerIn(c.dry, c.at(b, 1.0), 0.011, 0.15, 3500 + b);
    shakerIn(c.dry, c.at(b + 1, 3.0), 0.013, -0.15, 3600 + b);
  }
  const loop = foldToLoop(c.dry, c.loopSamples);
  circularReverb(loop, { mix: 0.22 });
  const levels = finishMusic(loop, { rmsDb: -28, peakDb: -10.5 });
  return { loop: loop, levels: levels, seconds: loop.n / SR, bpm: 84, bars: 16 };
}

/* ---------- OGG encoding ---------- */
async function writeOgg(name, loop, quality) {
  const mod = process.env.LUDO_OGG_ENCODER || 'wasm-media-encoders';
  let createOggEncoder;
  try {
    const m = await import(mod);
    createOggEncoder = m.createOggEncoder;
  } catch (e) {
    throw new Error('Cannot load wasm-media-encoders (' + e.message + '). Install it with "npm install --no-save wasm-media-encoders" or set LUDO_OGG_ENCODER.');
  }
  if (!createOggEncoder) throw new Error('wasm-media-encoders has no createOggEncoder export');
  const enc = await createOggEncoder();
  enc.configure({ sampleRate: SR, channels: 2, vbrQuality: quality == null ? 4.5 : quality });
  const chunks = [];
  const CH = 16384;
  for (let off = 0; off < loop.n; off += CH) {
    const end = Math.min(loop.n, off + CH);
    const d = enc.encode([loop.L.subarray(off, end), loop.R.subarray(off, end)]);
    if (d.length) chunks.push(Buffer.from(d));
  }
  const fin = enc.finalize();
  if (fin.length) chunks.push(Buffer.from(fin));
  const out = Buffer.concat(chunks);
  fs.writeFileSync(path.join(OUT, name), out);
  return out.length;
}

/* ---------- main ---------- */
async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const sfx = buildSfx();
  let total = 0;
  console.log('SFX (WAV 16-bit mono 44.1 kHz):');
  for (const name of Object.keys(sfx)) {
    writeWav(name + '.wav', sfx[name]);
    total++;
    const m = sfx[name];
    console.log('  ' + (name + '.wav').padEnd(24) + (m.length / SR).toFixed(2).padStart(5) + ' s   peak -2.0 dBFS');
  }
  const doMusic = !process.argv.includes('--sfx-only');
  if (doMusic) {
    console.log('Music (Ogg Vorbis stereo 44.1 kHz):');
    const game = renderGameMusic();
    const gBytes = await writeOgg('music-game.ogg', game.loop, 4.5);
    const menu = renderMusicSafe();
    const mBytes = await writeOgg('music-menu.ogg', menu.loop, 4.5);
    const db = (x) => (20 * Math.log10(Math.max(1e-9, x))).toFixed(1);
    console.log('  music-game.ogg   ' + game.seconds.toFixed(2) + ' s, ' + (gBytes / 1024).toFixed(0) + ' KB, ' + game.bpm + ' BPM, ' + game.bars + ' bars, rms ' + db(game.levels.rmsPa) + ' dBFS, peak ' + db(game.levels.peak) + ' dBFS');
    console.log('  music-menu.ogg   ' + menu.seconds.toFixed(2) + ' s, ' + (mBytes / 1024).toFixed(0) + ' KB, ' + menu.bpm + ' BPM, ' + menu.bars + ' bars, rms ' + db(menu.levels.rmsPa) + ' dBFS, peak ' + db(menu.levels.peak) + ' dBFS');
    total += 2;
  }
  console.log('Done: ' + total + ' files written to ' + OUT);
}
function renderMusicSafe() {
  try { return renderMenuMusic(); }
  catch (e) { throw new Error('menu music render failed: ' + e.message); }
}

main().catch(function (e) { console.error(e); process.exit(1); });
