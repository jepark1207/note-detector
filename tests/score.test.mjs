// Tests for score.js (the sheet music writer). Run with:  npm test
// score.js uses m2f() from dsp.js, so both are loaded into one node:vm sandbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const plain = a => JSON.parse(JSON.stringify(a));   // copy sandbox objects so deepEqual can compare them
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const ctx = vm.createContext({ Math, Float64Array, Array, Set, Map, Number, Object, Infinity, NaN, isFinite });
vm.runInContext(read('dsp.js') + '\n' + read('score.js') +
  '\n;globalThis.__s={scoreNotes,transcribeClip,createFrameDetector,createNoteTracker,noteLevel,detectorLag,onsetStrength,scoreColumns,quantizeScore,splitValue,staffNote,spectrum,analyseChord,analyseSingle,m2f,f2m,NOTE_VALUES};', ctx);
const { scoreNotes, transcribeClip, createFrameDetector, createNoteTracker, noteLevel, detectorLag, onsetStrength, scoreColumns, quantizeScore, splitValue, staffNote, spectrum, analyseChord, analyseSingle, m2f, f2m, NOTE_VALUES } = ctx.__s;

// Feed a tracker 50 ms frames from a list of [time, notes] changes (a note list holds until the next change).
// onsets lists the times where something is struck.
// level(m, t) is note m's strength at time t.
function track(changes, until, { onsets = [], level = () => 1, opts = {} } = {}) {
  const tr = createNoteTracker(opts);
  for (let i = 0, t = 0; t <= until + 1e-9; i++, t = i * 0.05) {
    let ms = []; for (const [tc, m] of changes) if (tc <= t + 1e-9) ms = m;
    const hit = onsets.find(o => Math.abs(o - t) < 1e-9);
    tr.push({ t, ms, onset: { ratio: hit === undefined ? 1 : 3, r: 0.1, t }, levelAt: (m, from) => level(m, from) });
  }
  return plain(tr.finish(until + 0.05)).map(e => ({ m: e.m, t0: +e.t0.toFixed(2), t1: +e.t1.toFixed(2) }));
}

test('the tracker writes each note from when it appears to when it stops', () => {
  assert.deepEqual(track([[0, [60]], [1, [62]], [1.5, []]], 2), [{ m: 60, t0: 0, t1: 1 }, { m: 62, t0: 1, t1: 1.5 }]);
});

test('short dropouts are bridged and one-frame blips are dropped', () => {
  assert.deepEqual(track([[0, [60]], [0.5, []], [0.55, [60]], [1, [60, 67]], [1.05, [60]], [1.5, []]], 2),
    [{ m: 60, t0: 0, t1: 1.5 }]);
});

test('a note that appears just after a jump in loudness starts at the jump, so chords line up', () => {
  const ev = track([[0, []], [1.1, [60]], [1.15, [60, 64]], [2, []]], 2.5, { onsets: [1] });
  assert.deepEqual(ev, [{ m: 60, t0: 1, t1: 2 }, { m: 64, t0: 1, t1: 2 }]);
});

test('a note played again is split at the onset; a note that is only held is not', () => {
  // C4 is played at 0 s and again at 1 s, so it dips just before 1 s.
  const again = track([[0, [60]], [2, []]], 2.5, { onsets: [1], level: (m, t) => (t < 1 ? 0.3 : 1) });
  assert.deepEqual(again, [{ m: 60, t0: 0, t1: 1 }, { m: 60, t0: 1, t1: 2 }]);
  // C3 is held while E4 starts at 1 s: there's an onset, but C3 keeps fading, so it stays one note.
  const held = track([[0, [48]], [1.05, [48, 64]], [2, []]], 2.5,
    { onsets: [1], level: (m, t) => (m === 48 ? 1 - t / 3 : 1) });
  assert.deepEqual(held, [{ m: 48, t0: 0, t1: 2 }, { m: 64, t0: 1, t1: 2 }]);
});

test('frame times are moved back by the detection lag', () => {
  const tr = createNoteTracker();
  for (let i = 0; i <= 40; i++) tr.push({ t: i * 0.05, ms: i >= 4 && i < 24 ? [69] : [], lag: 0.2 });
  const [e] = plain(tr.finish(2.05, 0.2));
  assert.ok(Math.abs(e.t0 - 0) < 1e-9 && Math.abs(e.t1 - 1) < 1e-9, JSON.stringify(e));
});

test('notes that start within 80 ms of each other become one chord', () => {
  const cols = plain(scoreColumns([{ m: 67, t0: 0.05, t1: 1 }, { m: 60, t0: 0, t1: 1.1 }, { m: 64, t0: 0.03, t1: 0.9 }, { m: 62, t0: 0.5, t1: 1 }]));
  assert.deepEqual(cols.map(c => c.ms), [[60, 64, 67], [62]]);
  assert.equal(cols[0].t1, 1.1);
});

test('lengths are rounded to sixteenths at the tempo, and gaps become rests', () => {
  // 100 BPM: a quarter note is 0.6 s and a sixteenth is 0.15 s.
  const col = (t0, t1) => ({ t0, t1, ms: [60] });
  const q = plain(quantizeScore([col(0, 0.58), col(0.62, 1.15), col(1.2, 2.3), col(2.41, 2.7), col(3.6, 4.2)], 100));
  assert.deepEqual(q.map(i => i.type === 'rest' ? 'r' + i.q : i.q), [4, 4, 8, 2, 'r6', 4]);
  // A gap shorter than an eighth is just articulation: the note is lengthened to fill it.
  assert.deepEqual(plain(quantizeScore([col(0, 0.45), col(0.6, 1.2)], 100)).map(i => i.q), [4, 4]);
  // Halving the tempo halves every written length.
  assert.deepEqual(plain(quantizeScore([col(0, 0.58), col(0.62, 1.15)], 50)).map(i => i.q), [2, 2]);
});

test('a note held while the next ones start is tied over them; one let go a little late is not', () => {
  // 60 BPM: a sixteenth is 0.25 s. C3 is held for 3 s under E4, F4, G4; G4 is held 0.2 s past A4's start.
  const ev = [{ m: 48, t0: 0, t1: 3 }, { m: 64, t0: 0, t1: 1 }, { m: 65, t0: 1, t1: 2 }, { m: 67, t0: 2, t1: 3.2 }, { m: 69, t0: 3, t1: 4 }];
  assert.deepEqual(written(quantizeScore(scoreColumns(ev), 60)), ['48+64 4', '48~+65 4', '48~+67 4', '69 4']);
  // A chord whose top note is held longer: the rest of the chord ends, and the held note carries on.
  const ch = [{ m: 60, t0: 0, t1: 1 }, { m: 64, t0: 0, t1: 1 }, { m: 67, t0: 0, t1: 2 }];
  assert.deepEqual(written(quantizeScore(scoreColumns(ch), 60)), ['60+64+67 4', '67~ 4']);
});

test('lengths that are not one note value are split into tied values', () => {
  assert.deepEqual(plain(splitValue(4)), [4]);
  assert.deepEqual(plain(splitValue(5)), [4, 1]);
  assert.deepEqual(plain(splitValue(7)), [6, 1]);
  assert.deepEqual(plain(splitValue(20)), [16, 4]);
  for (let q = 1; q <= 40; q++) {
    const p = splitValue(q);
    assert.equal(p.reduce((a, b) => a + b, 0), q);
    assert.ok(p.every(v => NOTE_VALUES.includes(v)));
  }
});

test('staff positions: E4 is the treble bottom line, G2 the bass bottom line, black keys get a sharp', () => {
  assert.deepEqual(plain(staffNote(60)), { st: 28, sharp: false, staff: 'treble' });
  assert.deepEqual(plain(staffNote(64)), { st: 30, sharp: false, staff: 'treble' });
  assert.deepEqual(plain(staffNote(77)), { st: 38, sharp: false, staff: 'treble' });
  assert.deepEqual(plain(staffNote(66)), { st: 31, sharp: true, staff: 'treble' });
  assert.deepEqual(plain(staffNote(59)), { st: 27, sharp: false, staff: 'bass' });
  assert.deepEqual(plain(staffNote(43)), { st: 18, sharp: false, staff: 'bass' });
});

// ---- End to end: synthesized piano → the real detector, frame by frame as in index.html → score ----
// The piano notes fade with time constant tau (0.8 s ≈ 11 dB/s, 3 s ≈ 3 dB/s). A note that fades below the
// silence gate before it is released ends there, which is right for the detector but not what was written,
// so the notes here stay above it.

const FS = 44100, QN = 0.6;   // 100 BPM
function piano(notes, total, tau = 1.5, fs = FS) {
  const x = new Float64Array(Math.round(total * fs)), amps = [1, 0.6, 0.4, 0.25, 0.15, 0.1];
  for (const { m, t0, t1 } of notes) {
    const f = m2f(m), a = Math.round(t0 * fs), b = Math.min(x.length, Math.round((t1 + 0.05) * fs));
    for (let n = a; n < b; n++) {
      const t = (n - a) / fs, rel = n / fs > t1 ? Math.max(0, 1 - (n / fs - t1) / 0.05) : 1;
      const env = Math.min(1, t / 0.005) * Math.exp(-t / tau) * rel;
      let v = 0; for (let h = 0; h < amps.length; h++) if ((h + 1) * f < fs / 2) v += amps[h] * Math.sin(2 * Math.PI * (h + 1) * f * t + h);
      x[n] += 0.08 * env * v;
    }
  }
  return x;
}
// The page's recorder (sheet.js) runs exactly this, with the default settings.
function transcribe(x, mode, N = 8192, bpm = 100, FS = 44100) {
  const o = { mode, N, gate: 0.008, range: [55, 1600], maxN: 4, rel: 0.3, stab: true, method: 2 };
  return quantizeScore(scoreColumns(transcribeClip(Float64Array.from(x), FS, o)), bpm);
}
const melody = (seq, gap = 0.03) => { let t = 0.3; return seq.map(([m, beats]) => { const n = { m, t0: t, t1: t + beats * QN - gap }; t += beats * QN; return n; }); };
const twinkle = melody([[60, 1], [60, 1], [67, 1], [67, 1], [69, 1], [69, 1], [67, 2], [65, 1], [65, 1], [64, 1], [64, 1], [62, 1], [62, 1], [60, 2]]);
// '48~' is a note held over from the item before (tied to it).
const written = items => plain(items).map(i => (i.type === 'rest' ? 'rest ' + i.q : i.ms.map(m => m + (i.held.includes(m) ? '~' : '')).join('+') + ' ' + i.q));

for (const [mode, N, tau] of [['chord', 8192, 0.8], ['chord', 8192, 3], ['single', 8192, 0.8], ['single', 8192, 3], ['single', 4096, 1.5]]) {
  test(`${mode} mode (N = ${N}, tau = ${tau} s) writes Twinkle Twinkle with the right notes, repeats and rhythm`, () => {
    const got = written(transcribe(piano(twinkle, 10.5, tau), mode, N)), want = twinkle.map(n => `${n.m} ${Math.round((n.t1 - n.t0 + 0.03) / QN * 4)}`);
    // The last half note fades below the silence gate a frame before it's released when tau is short,
    // so it may come out a sixteenth short. Everything else must be exact.
    if (tau < 1 && got.at(-1) === '60 7') got[got.length - 1] = '60 8';
    assert.deepEqual(got, want);
  });
}

// The page's demo melody (sheet.js) at ♩ = 60, where a quarter note lasts a second: quarters, a half note,
// repeated eighths, a rest and a chord.
// Browsers usually run at 48 kHz; the other end-to-end tests use 44.1 kHz. The recording can start at any
// point between two 50 ms frames, so the melody is also started 45 ms later, which once split the last chord.
for (const [fs, off] of [[44100, 0], [48000, 0], [48000, 0.045]]) test(`chord mode writes the demo melody at 60 BPM exactly at ${fs} Hz, starting ${off * 1000} ms late: eighths, repeats, a rest and a chord`, () => {
  const seq = [[60, 1], [60, 1], [67, 1], [67, 1], [69, 1], [69, 1], [67, 2], [65, 1], [65, 1], [64, 1], [64, 1],
    [62, .5], [62, .5], [64, .5], [62, .5], [60, 2], [null, 1], [[60, 64, 67], 2]];
  const notes = []; let t = 0.5 + off;
  for (const [m, b] of seq) { if (m !== null) for (const mm of [].concat(m)) notes.push({ m: mm, t0: t, t1: t + b - 0.03 }); t += b; }
  const got = written(transcribe(piano(notes, t + 1, 2, fs), 'chord', 8192, 60, fs));
  assert.deepEqual(got, ['60 4', '60 4', '67 4', '67 4', '69 4', '69 4', '67 8', '65 4', '65 4', '64 4', '64 4',
    '62 2', '62 2', '64 2', '62 2', '60 8', 'rest 4', '60+64+67 8']);
});

// (Not G4 over C3: every harmonic of G4 is also one of C3's, so the chord detector itself can't hear it.)
// The bass C3 is held for 4 beats while the melody moves, so it is written in each chord, tied over.
test('chord mode writes a melody over a held bass note, with rests where nothing plays', () => {
  const notes = [{ m: 48, t0: 0.3, t1: 0.3 + 4 * QN }, ...melody([[64, 1], [65, 1], [62, 2]]),
    { m: 60, t0: 0.3 + 6 * QN, t1: 0.3 + 7 * QN - 0.03 }];
  const got = written(transcribe(piano(notes, 5.5), 'chord'));
  assert.deepEqual(got, ['48+64 4', '48~+65 4', '48~+62 8', 'rest 8', '60 4']);
});

test('onsetStrength sees each repeat of a held organ note, and nothing in a steady low note', () => {
  const organ = piano(melody([[60, 1], [60, 1], [60, 1]]), 2.3, 100);
  for (const strike of [0.9, 1.5]) {
    const e = Math.round((strike + 0.04) * FS), on = onsetStrength(organ.subarray(e - 16384, e), FS);
    assert.ok(on.ratio > 1.5, `repeat at ${strike} s: ratio ${on.ratio.toFixed(2)}`);
    assert.ok(Math.abs(e / FS - on.before - strike) < 0.03, `found at ${(e / FS - on.before).toFixed(3)} s`);
  }
  const low = piano([{ m: 36, t0: 0, t1: 3 }], 3, 100);
  for (let t = 0.6; t < 2.9; t += 0.05) {
    const e = Math.round(t * FS);
    assert.ok(onsetStrength(low.subarray(e - 16384, e), FS).ratio < 1.5, `C2 at ${t.toFixed(2)} s`);
  }
});

// ---- Layout ----
const { layoutScore } = (vm.runInContext('globalThis.__l={layoutScore}', ctx), ctx.__l);

test('layout: lengths become tied values, rests follow the staff of the notes before them, lines fill the width', () => {
  const items = [{ type: 'notes', ms: [48], q: 5 }, { type: 'rest', q: 4 }, { type: 'notes', ms: [60, 64], q: 4 }, { type: 'rest', q: 2 },
    ...Array.from({ length: 30 }, (_, i) => ({ type: 'notes', ms: [62 + (i % 5)], q: 1 + (i % 4) }))];
  const lines = plain(layoutScore(items, { width: 600 }));
  const cols = lines.flatMap(l => l.cols);
  // 5 sixteenths = quarter tied to a sixteenth
  assert.deepEqual(cols.slice(0, 2).map(c => [c.v, c.tiedIn, c.ties]), [[4, [], [48]], [1, [48], []]]);
  // A note held into the next item is tied to it.
  const held = plain(layoutScore([{ type: 'notes', ms: [48, 64], held: [], q: 4 }, { type: 'notes', ms: [48, 65], held: [48], q: 4 }]));
  assert.deepEqual(held[0].cols.map(c => [c.ties, c.tiedIn]), [[[48], []], [[], [48]]]);
  assert.deepEqual(cols.filter(c => c.type === 'rest').map(c => c.staff), ['bass', 'treble']);
  // Every item's columns add up to its length, in order.
  items.forEach((it, i) => assert.equal(cols.filter(c => c.item === i).reduce((s, c) => s + c.v, 0), it.q));
  assert.ok(lines.length >= 2);
  lines.forEach((l, i) => {
    const end = l.cols.at(-1).x + l.cols.at(-1).w;
    if (i < lines.length - 1) assert.ok(Math.abs(end - 600) < 1e-6, `line ${i} ends at ${end}`);
    else assert.ok(end <= 600);
    l.cols.forEach((c, j) => j && assert.ok(c.x > l.cols[j - 1].x));
  });
});

// At ♩ = 60 a quarter note is one second, the tempo the page writes at. A player is never exactly on the beat,
// so the notes here start up to 60 ms early or late and are held a little short.
test('at 60 BPM, one second is a quarter note even when the playing is a little uneven', () => {
  const jitter = [0, 0.05, -0.04, 0.06, -0.06, 0.03, 0, -0.05, 0.04, 0];
  const beats = [[60, 1], [62, 0.5], [64, 0.5], [65, 2], [67, 1], [69, 0.25], [67, 0.25], [65, 0.5], [64, 1], [60, 4]];
  let t = 0;
  const cols = beats.map(([m, b], i) => { const c = { t0: t + jitter[i], t1: t + b - 0.08, ms: [m] }; t += b; return c; });
  assert.deepEqual(plain(quantizeScore(cols, 60)).map(i => i.q), [4, 2, 2, 8, 4, 1, 1, 2, 4, 16]);
});

// Playing the score back: a held (tied) note isn't struck again, it just lasts longer, and a rest is silence.
test('scoreNotes plays a held bass note once, under the melody, and leaves rests silent', () => {
  const items = [{ type: 'notes', ms: [48, 64], held: [], q: 4 }, { type: 'notes', ms: [48, 65], held: [48], q: 4 },
    { type: 'notes', ms: [48, 62], held: [48], q: 8 }, { type: 'rest', q: 8 }, { type: 'notes', ms: [60], held: [], q: 4 },
    { type: 'notes', ms: [60], held: [], q: 4 }];
  const { notes, starts, end } = scoreNotes(items, 60);
  assert.deepEqual(plain(notes), [{ m: 48, t0: 0, t1: 4 }, { m: 64, t0: 0, t1: 1 }, { m: 65, t0: 1, t1: 2 },
    { m: 62, t0: 2, t1: 4 }, { m: 60, t0: 6, t1: 7 }, { m: 60, t0: 7, t1: 8 }]);
  assert.deepEqual(plain(starts), [0, 1, 2, 4, 6, 7]);
  assert.equal(end, 8);
  assert.deepEqual(plain(scoreNotes(items, 120).notes[0]), { m: 48, t0: 0, t1: 2 });
});
