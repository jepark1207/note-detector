# Live Note Detector

A browser app that listens through the microphone and shows the notes being played in real time. It handles single notes and chords. It's a final project for Signals and Systems 1, so all of the signal processing is written from scratch: the FFT, windowing, the harmonic product spectrum, autocorrelation and polyphonic note detection.

## Run it

There's nothing to install. Choose one of these:

| Option | How | Microphone? |
|---|---|---|
| GitHub Pages | Settings → Pages → deploy from the `main` branch, root folder. Then open `https://<user>.github.io/<repo>/` | Yes, because the page is served over HTTPS |
| Local server | `npm start` (or `python3 -m http.server 8000`), then open `http://localhost:8000` | Yes |
| Open the file | Double-click `index.html` | Usually in Chrome, Edge and Firefox; Safari may block it |

Press **Start** and allow microphone access. Use **Synthetic instrument** as the source to test against known notes and chords without a microphone.

## How it works

The page analyses the most recent N samples every 50 ms.

**Single-note mode** runs three pitch estimators side by side:

1. **FFT peak-picking.** It takes the largest bin of the Hann-windowed spectrum and refines it with parabolic interpolation. Its resolution is limited to Δf = f_s / N, and it makes octave errors when a harmonic is louder than the fundamental.
2. **Harmonic product spectrum.** It computes P(f) = ∏ᵣ |X(r·f)| for r = 1…4, so that the harmonics line up on f₀.
3. **Autocorrelation.** It computes r[τ] = IFFT(|X|²) with zero-padding to 2N, so the correlation is linear rather than circular (the Wiener–Khinchin theorem). The first strong peak gives the period, and f₀ = f_s / τ. It needs only about two periods of signal, so it works with short, low-latency windows.

**Chord mode** repeats three steps:

1. Score every semitone by the weighted sum of the spectrum at its first 8 harmonics. A candidate is penalized if its own fundamental is missing.
2. Take the best candidate, then remove all of its harmonics from the spectrum.
3. Repeat until the next candidate is weaker than the threshold, which defaults to 30% of the strongest note.

The detected notes are then named as a chord: triads, sevenths, sus, power chords, and slash chords.

**In both modes:**

- Frequency is converted to a note with n = 69 + 12·log₂(f / 440 Hz). The rounding error, × 100, is the tuning in cents.
- A silence gate and a stabilizer stop the display from flickering. The stabilizer takes the median of 5 frames in single-note mode, and keeps a note if it appears in 3 of 5 frames in chord mode.

### Latency vs resolution

The window length sets both how long the detector waits and how fine its frequency bins are:

| N | Window at 44.1 kHz | Δf | Lowest note FFT bins can separate |
|---|---|---|---|
| 1024 | 23 ms | 43 Hz | ~A5 |
| 2048 | 46 ms | 21.5 Hz | ~A4 |
| 4096 | 93 ms | 10.8 Hz | ~A3 |
| 8192 | 186 ms | 5.4 Hz | ~E2 |

## Tests

```bash
npm test        # needs Node 18 or newer; no dependencies
```

`tests/dsp.test.mjs` checks the following:

- The FFT against a direct DFT.
- Single-note pitch from E2 to A5, to within 10 cents.
- That peak-picking makes the expected octave error when the fundamental is weak.
- Chord detection for C major, A minor, G7, an open C voicing and an E5 power chord, each with a strong and a weak fundamental.
- Chord naming.

## Files

```
index.html          UI: audio input, display, staff, spectrum and piano roll
dsp.js              signal-processing core (pure functions, no DOM)
tests/dsp.test.mjs  automated tests for dsp.js
package.json        npm start / npm test
```

## Known limitations

- **Octaves:** two notes an octave apart share most of their harmonics, so the upper note is often missed.
- **Dense or loud chords:** these can produce extra or missing notes. Raising the note threshold makes detection stricter.
- **Window length:** chord mode needs N = 8192 to separate low notes, which adds about 186 ms of delay.
- **Noise:** room noise and reverb lower accuracy. Use the silence gate, and keep the microphone close to the instrument.

## Authors

[Names] for Signals and Systems 1.
