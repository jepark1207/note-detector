// Tests for dsp.js. Run with:  npm test   (or: node --test tests/)
// dsp.js is a plain browser script, so we load it into a sandbox with node:vm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../dsp.js', import.meta.url), 'utf8');
const ctx = vm.createContext({ Math, Float64Array, Array, Set, Number, Infinity, NaN, isFinite });
vm.runInContext(src + '\n;globalThis.__dsp={fft,spectrum,analyseSingle,analyseChord,chordName,synthTone,nm,m2f,f2m};', ctx);
const { fft, spectrum, analyseSingle, analyseChord, chordName, synthTone, nm, m2f, f2m } = ctx.__dsp;

const FS = 44100;
const sorted = a => [...a].sort((x, y) => x - y);

test('note mapping: A4 = 440 Hz = MIDI 69, C4 = MIDI 60', () => {
  assert.equal(nm(69), 'A4');
  assert.equal(nm(60), 'C4');
  assert.ok(Math.abs(m2f(69) - 440) < 1e-9);
  assert.ok(Math.abs(f2m(261.6256) - 60) < 1e-3);
});

test('fft matches a direct DFT on a small random signal', () => {
  const N = 16, x = Array.from({ length: N }, () => Math.random() - 0.5);
  const re = Float64Array.from(x), im = new Float64Array(N);
  fft(re, im);
  for (let k = 0; k < N; k++) {
    let r = 0, i = 0;
    for (let n = 0; n < N; n++) { const a = -2 * Math.PI * k * n / N; r += x[n] * Math.cos(a); i += x[n] * Math.sin(a); }
    assert.ok(Math.abs(re[k] - r) < 1e-9 && Math.abs(im[k] - i) < 1e-9, `bin ${k}`);
  }
});

test('autocorrelation finds single notes from E2 to A5 within 10 cents', () => {
  for (const m of [40, 45, 52, 60, 69, 81]) {
    const x = synthTone([m], 2048, FS, { fund: 0.6 });
    const r = analyseSingle(x, FS, spectrum(x));
    const cents = (f2m(r.f[2]) - m) * 100;
    assert.ok(r.acOk && Math.abs(cents) < 10, `${nm(m)}: ${cents.toFixed(1)} cents`);
  }
});

test('FFT peak-picking makes an octave error when the 2nd harmonic is stronger', () => {
  const x = synthTone([60], 4096, FS, { fund: 0.3 });
  const r = analyseSingle(x, FS, spectrum(x));
  assert.equal(Math.round(f2m(r.f[0])), 72); // reports C5 instead of C4
});

const CHORDS = {
  'C major': [60, 64, 67],
  'A minor': [57, 60, 64],
  'G7': [55, 59, 62, 65],
  'C major / open voicing': [48, 55, 64],
  'E5 (power chord)': [40, 47],
};

for (const fund of [0.8, 0.3]) {
  for (const [name, ms] of Object.entries(CHORDS)) {
    test(`chord mode finds ${name} (fundamental strength ${fund})`, () => {
      const N = 8192, x = synthTone(ms, N, FS, { fund, noise: 0.1 });
      const got = analyseChord(FS, N, spectrum(x).mag, { range: [55, 1600], maxN: 4, rel: 0.3 }).map(n => n.m);
      assert.deepEqual(sorted(got), sorted(ms));
    });
  }
}

test('chordName names common shapes and slash chords', () => {
  assert.equal(chordName([60, 64, 67]), 'C major');
  assert.equal(chordName([57, 60, 64]), 'A minor');
  assert.equal(chordName([55, 59, 62, 65]), 'G7');
  assert.equal(chordName([40, 47]), 'E5 (power chord)');
  assert.equal(chordName([52, 60, 67]), 'C major / E bass');
  assert.equal(chordName([60]), '');
});
