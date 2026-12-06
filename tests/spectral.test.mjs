// Tests for spectral.js (the Record & edit section). Run with:  npm test
// spectral.js uses fft() and m2f() from dsp.js, so both are loaded into one node:vm sandbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Arrays made inside the sandbox come from another realm, so copy them before deepEqual.
const plain = a => Array.from(a, v => (typeof v === 'object' ? plain(v) : v));
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const ctx = vm.createContext({ Math, Float64Array, Float32Array, Array, Set, Number, Infinity, NaN, isFinite, ArrayBuffer, DataView });
vm.runInContext(read('dsp.js') + '\n' + read('spectral.js') +
  '\n;globalThis.__s={noteFrame,cutBands,applyBands,stftEdit,fftEdit,stftMagnitude,regionAverage,strongestPeak,encodeWav,demoClip,spectrum,analyseChord,synthTone,m2f};', ctx);
const { noteFrame, cutBands, applyBands, stftEdit, fftEdit, stftMagnitude, regionAverage, strongestPeak, encodeWav, demoClip, spectrum, analyseChord, synthTone, m2f } = ctx.__s;

const FS = 44100;
const tone = (f, secs = 2, a = 1) => Float64Array.from({ length: Math.round(secs * FS) }, (_, n) => a * Math.sin(2 * Math.PI * f * n / FS + 0.3));
const add = (a, b) => a.map((v, i) => v + b[i]);
// Amplitude of the f-Hz component between t0 and t1 seconds (a single-frequency DFT, i.e. a projection).
function amp(y, f, t0 = 0.5, t1 = 1.5) {
  let c = 0, s = 0; const a = Math.round(t0 * FS), b = Math.round(t1 * FS);
  for (let n = a; n < b; n++) { c += y[n] * Math.cos(2 * Math.PI * f * n / FS); s += y[n] * Math.sin(2 * Math.PI * f * n / FS); }
  return 2 * Math.hypot(c, s) / (b - a);
}
const dB = v => 20 * Math.log10(v);

test('STFT analysis + overlap-add gives back the input exactly when nothing is removed', () => {
  const x = demoClip(FS);
  for (const N of [1024, 4096]) {
    const y = stftEdit(x, FS, [], { N });
    let err = 0; for (let i = 0; i < x.length; i++) err = Math.max(err, Math.abs(y[i] - x[i]));
    assert.ok(err < 1e-9, `N=${N}: max error ${err}`);
  }
});

test('removing a band takes out a 1 kHz tone and leaves a 440 Hz tone untouched', () => {
  const x = add(tone(440), tone(1000));
  for (const taper of [0, 20]) {
    const y = stftEdit(x, FS, [{ type: 'band', lo: 950, hi: 1050 }], { N: 4096, taper });
    assert.ok(dB(amp(y, 1000)) < -60, `taper ${taper}: 1 kHz left at ${dB(amp(y, 1000)).toFixed(1)} dB`);
    assert.ok(Math.abs(amp(y, 440) - 1) < 1e-3, `taper ${taper}: 440 Hz amplitude ${amp(y, 440)}`);
  }
});

test('a cut narrower than the window main lobe is widened to ±2 bins, so it still removes the tone', () => {
  const f = 1005.4, y = stftEdit(tone(f), FS, [{ type: 'band', lo: f, hi: f }], { N: 4096 });
  assert.ok(dB(amp(y, f)) < -55, `${dB(amp(y, f)).toFixed(1)} dB`);
});

test('single whole-clip FFT removes a narrow band too', () => {
  const x = add(tone(440), tone(1003));
  const y = fftEdit(x, FS, [{ type: 'band', lo: 998, hi: 1008 }], { taper: 2 });
  assert.equal(y.length, x.length);
  assert.ok(dB(amp(y, 1003)) < -60, `1003 Hz left at ${dB(amp(y, 1003)).toFixed(1)} dB`);
  assert.ok(Math.abs(amp(y, 440) - 1) < 1e-3);
});

test('a cut with a time range only acts during that time in STFT mode', () => {
  const x = tone(1000, 2), cut = { type: 'band', lo: 950, hi: 1050, t0: 1, t1: 2 };
  const y = stftEdit(x, FS, [cut], { N: 2048 });
  assert.ok(Math.abs(amp(y, 1000, 0.1, 0.8) - 1) < 1e-3, 'kept before 1 s');
  assert.ok(dB(amp(y, 1000, 1.2, 1.9)) < -60, 'removed after 1 s');
  // One FFT has no time axis, so the same cut removes the tone everywhere.
  const z = fftEdit(x, FS, [cut]);
  assert.ok(dB(amp(z, 1000, 0.1, 0.8)) < -40, 'single FFT ignores the time range');
});

test('removing E4 and its harmonics turns a C major chord into C4 + G4', () => {
  const N = 8192, x = Float64Array.from(synthTone([60, 64, 67], 3 * N, FS, { fund: 0.8 }));
  const y = stftEdit(x, FS, [{ type: 'note', f0: m2f(64) }], { N: 4096, harmonics: 10, cents: 30 });
  const mid = y.subarray(N, 2 * N);
  const got = analyseChord(FS, N, spectrum(mid).mag, { range: [55, 1600], maxN: 4, rel: 0.3 }).map(n => n.m).sort((a, b) => a - b);
  assert.deepEqual(plain(got), [60, 67]);
});

// E4 and F4 are 19.6 Hz apart. In 4096-sample frames at 48 kHz (11.7 Hz bins) E4's cut reaches F4;
// noteFrame picks frames long enough that F4 is left as it was.
test('removing E4 with noteFrame-long frames leaves F4, the next semitone up, untouched', () => {
  const fs = 48000, sec = 3, t = n => n / fs, x = Float64Array.from({ length: sec * fs }, (_, n) => Math.sin(2 * Math.PI * m2f(64) * t(n)) + Math.sin(2 * Math.PI * m2f(65) * t(n) + 1));
  // Amplitude at f over the middle second, Hann-weighted so F4 doesn't leak into the E4 reading.
  const at = (y, f) => { let c = 0, s = 0, W = 0; for (let n = fs; n < 2 * fs; n++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * (n - fs) / fs); W += w; c += w * y[n] * Math.cos(2 * Math.PI * f * t(n)); s += w * y[n] * Math.sin(2 * Math.PI * f * t(n)); } return 2 * Math.hypot(c, s) / W; };
  const cut = N => stftEdit(x, fs, [{ type: 'note', f0: m2f(64) }], { N, taper: fs / N, harmonics: 10, cents: 30 });
  const N = noteFrame(fs, m2f(64)), y = cut(N), old = cut(4096);
  assert.equal(N, 16384);
  assert.ok(at(y, m2f(64)) < 0.01, `E4 left: ${at(y, m2f(64)).toFixed(3)}`);
  assert.ok(Math.abs(at(y, m2f(65)) - 1) < 0.02, `F4: ${at(y, m2f(65)).toFixed(3)}`);
  assert.ok(at(old, m2f(65)) < 0.5, `4096 frames should reach F4: ${at(old, m2f(65)).toFixed(3)}`);
  assert.equal(noteFrame(fs, 2000), 4096);
  assert.equal(noteFrame(fs, 30), 65536);
});

test('note cuts list one band per harmonic below Nyquist', () => {
  const b = cutBands({ type: 'note', f0: 100 }, 1000, { harmonics: 10, cents: 0 });
  assert.deepEqual(plain(b.map(([lo, hi]) => (lo + hi) / 2)), [100, 200, 300, 400]);
  const w = cutBands({ type: 'note', f0: 100 }, 1000, { harmonics: 2, cents: 0, minHalf: 5 });
  assert.deepEqual(plain(w), [[95, 105], [195, 205]]);
});

test('mask is 0 inside a band, 1 far away and rises smoothly across the taper', () => {
  const G = applyBands(new Float64Array(100).fill(1), [[40, 50]], 1, 10);
  assert.equal(G[45], 0); assert.equal(G[40], 0); assert.equal(G[50], 0);
  assert.equal(G[29], 1); assert.equal(G[61], 1);
  assert.ok(Math.abs(G[55] - 0.5) < 1e-12);
  for (let k = 50; k < 61; k++) assert.ok(G[k + 1] >= G[k]);
  const hard = applyBands(new Float64Array(100).fill(1), [[40, 50]], 1, 0);
  assert.equal(hard[39], 1); assert.equal(hard[40], 0); assert.equal(hard[51], 1);
});

test('strongestPeak finds a tone between bins to within a fraction of a bin', () => {
  const N = 4096, spec = stftMagnitude(tone(1005.4), N, 1024), binHz = FS / N;
  assert.ok(Math.abs(strongestPeak(spec.avg, binHz, 950, 1050) - 1005.4) < 0.25 * binHz);
  const late = regionAverage(stftMagnitude(add(tone(500), tone(1500, 2).map((v, i) => i < FS ? 0 : v)), N, 1024), FS, 1.2, 1.8);
  assert.ok(Math.abs(strongestPeak(late, binHz, 1000, 2000) - 1500) < 0.25 * binHz);
});

test('encodeWav writes a valid 16-bit mono PCM header and clips to ±1', () => {
  const buf = encodeWav(Float64Array.from([0, 0.5, -1, 2]), 48000), v = new DataView(buf);
  const str = (o, n) => String.fromCharCode(...new Uint8Array(buf, o, n));
  assert.equal(buf.byteLength, 44 + 8);
  assert.equal(str(0, 4), 'RIFF'); assert.equal(str(8, 4), 'WAVE'); assert.equal(str(36, 4), 'data');
  assert.equal(v.getUint16(22, true), 1); assert.equal(v.getUint32(24, true), 48000); assert.equal(v.getUint16(34, true), 16);
  assert.deepEqual([0, 1, 2, 3].map(i => v.getInt16(44 + 2 * i, true)), [0, 16384, -32768, 32767]);
});
