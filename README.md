# Live Note Detector

A browser app that listens through the microphone and shows the notes being played in real time. It handles single notes and chords. A second tab, **Record & edit**, records a clip, shows its spectrum and removes the frequencies you choose. It's a final project for Signals and Systems 1, so all of the signal processing is written from scratch: the FFT, windowing, the harmonic product spectrum, autocorrelation, polyphonic note detection and short-time Fourier transform editing.

## Run it

There's nothing to install. Choose one of these:

| Option | How | Microphone? |
|---|---|---|
| GitHub Pages | Settings → Pages → deploy from the `main` branch, root folder. Then open `https://<user>.github.io/<repo>/` | Yes, because the page is served over HTTPS |
| Local server | `npm start` (or `python3 -m http.server 8000`), then open `http://localhost:8000` | Yes |
| Open the file | Double-click `index.html` | Usually in Chrome, Edge and Firefox; Safari may block it |

Press **Start** and allow microphone access. Use **Synthetic instrument** as the source to test against known notes and chords without a microphone.

Open the **Record & edit** tab (or add `#edit` to the URL) to edit a recording; see [Record & edit](#record--edit) below.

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

## Record & edit

The second tab turns the detector around: instead of only *finding* the frequencies in a sound, it *removes* the ones you choose and lets you hear the result.

1. **Get a clip.** Press **Record** (up to 20 s), open an audio file (the first 30 s are used), or use the **Demo clip**. The demo is a C4–E4–G4–C5 arpeggio followed by a C major chord, with a steady 2.5 kHz whine over the top. The editor opens with the demo loaded.
2. **Look at it.** The *average spectrum* shows which frequencies the clip contains. The *spectrogram* shows the same thing over time. Hover over either one to read frequency, note name and level.
3. **Choose what to remove.**
   - **Band tool.** Drag across the spectrum to remove a range of frequencies, or click a peak to remove just that peak.
   - **Note + harmonics tool.** Click a note's fundamental to remove that note and its harmonics.
   - **Part of the clip only.** With either tool, drag a box on the spectrogram instead. The cut then applies only between the box's start and end times.
   - **By value.** Type a band in hertz, or pick a note from the list.
4. **Listen.** Switch between **Original**, **Edited** and **Removed part** while the clip plays; playback stays at the same point. Then download the edited clip as a WAV file.

Things to try with the demo clip:

- Drag across the 2.5 kHz peak and the whine disappears.
- With the Note tool, click E4 (330 Hz). The C major chord becomes C4 + G4, which is a C5 power chord. The tests run the chord detector on this output to check it.
- Draw a box around G4 between 1.0 and 1.5 s on the spectrogram. G4 goes from the arpeggio, but it stays in the chord.
- Switch **Method** to **One FFT of the whole clip** and repeat the last step. G4 is now removed from the chord as well, because a single FFT has no time axis. Section 4 explains why.
- Set **Frame length N** to 1024 and remove E4 again. The minimum cut is now ±86 Hz wide, so it removes neighbouring notes as well (section 6).

### The math

Everything below is implemented in [`spectral.js`](spectral.js) and checked in [`tests/spectral.test.mjs`](tests/spectral.test.mjs). The FFT itself is the radix-2 one in `dsp.js`.

#### 1. From the time domain to the frequency domain

The microphone gives samples $x[n] = x(n/f_s)$, with $f_s$ = 44.1 or 48 kHz. The discrete Fourier transform (DFT) of $N$ samples is

```math
X[k] = \sum_{n=0}^{N-1} x[n]\, e^{-j 2\pi k n / N}, \qquad k = 0, 1, \dots, N-1 .
```

Bin $k$ measures how much of the frequency $f_k = k f_s / N$ is in the signal. The bins are $\Delta f = f_s/N$ apart. The FFT computes all $N$ bins in $O(N \log N)$ operations instead of $O(N^2)$. The DFT can be undone exactly:

```math
x[n] = \frac{1}{N} \sum_{k=0}^{N-1} X[k]\, e^{+j 2\pi k n / N} .
```

So nothing is lost in the frequency domain. If you transform, change nothing and transform back, you get the original samples.

#### 2. Removing frequencies means multiplying by a mask

To remove frequencies, multiply each bin by a gain $G[k]$ between 0 and 1. A gain of 1 keeps the bin and 0 removes it:

```math
Y[k] = G[k]\, X[k], \qquad y[n] = \mathrm{IDFT}\{Y\}[n] .
```

This is the same as *subtracting* the unwanted part. Write $X = GX + (1-G)X$. Then the output is $y = x - r$, where $`r = \mathrm{IDFT}\{(1-G)X\}`$ is the part that was removed. The **Removed part** button plays $r$.

By the convolution theorem, multiplying in the frequency domain is convolving in the time domain:

```math
y[n] = \sum_{m=0}^{N-1} g[m]\; x\big[(n-m) \bmod N\big], \qquad g = \mathrm{IDFT}\{G\} .
```

So "removing frequencies" really is a filter. $G$ is its frequency response and $g$ is its impulse response. Two of the problems below come from the fact that this convolution is *circular* (`mod N`).

#### 3. Real signals need a symmetric mask

A real signal has a conjugate-symmetric spectrum:

```math
x[n] \in \mathbb{R} \;\Longrightarrow\; X[N-k] = X[k]^{*} .
```

Bins above $N/2$ are the negative frequencies $-(N-k) f_s/N$. A real sine is a pair of complex exponentials, $\cos(2\pi f t) = \tfrac12 (e^{j2\pi f t} + e^{-j2\pi f t})$, so it shows up at both $+f$ and $-f$. To keep the output real, the mask must treat both halves the same, $G[N-k] = G[k]$. If you zero only bin $k$, half of that sine survives and the output picks up an imaginary part. `applyMask()` applies each gain to $k$ and $N-k$ together. `ifftReal()` computes the inverse with the forward FFT, using $x = \overline{\mathrm{FFT}(\overline{X})}/N$.

#### 4. Why one FFT of the whole recording isn't enough

The plan "FFT the recording, zero some bins, inverse FFT" works. It is the **One FFT of the whole clip** method in the app (`fftEdit()`). But it has four problems:

1. **There is no time axis.** $X[k]$ sums over the whole clip, so it tells you *which* frequencies occur but not *when*. Zeroing 392 Hz removes G4 everywhere, including places where you wanted to keep it.
2. **Sharp masks ring.** Take a brick-wall mask: 0 inside a band and 1 outside. Its impulse response $g$ is a sinc-like (Dirichlet) kernel that decays only as $1/n$, so the edit smears each sound out in time.
3. **The convolution wraps around.** The DFT treats the clip as one period of a periodic signal, so the filter's ringing from the end of the clip wraps onto the start. `fftEdit()` zero-pads to $P \ge 2L$ points, where $L$ is the clip length, so the wrapped part lands mostly in the padding, which is then thrown away.
4. **A note isn't one frequency.** It is a whole harmonic series (section 8).

The default method, the short-time Fourier transform, fixes the first three. Section 8 deals with the fourth.

#### 5. The short-time Fourier transform (STFT)

Cut the signal into overlapping frames of $N$ samples that start $H$ samples apart (the *hop*). Taper each frame with a window $w$, then take its FFT:

```math
X_m[k] = \sum_{n=0}^{N-1} w[n]\; x[n + mH]\; e^{-j 2\pi k n / N},
\qquad w[n] = \tfrac12 - \tfrac12 \cos\!\left(\frac{2\pi n}{N}\right) \;(\text{Hann}).
```

$X_m[k]$ is the spectrum near time $t_m = (mH + N/2)/f_s$. Plotting $|X_m[k]|$ against $m$ and $k$ gives the spectrogram. Each frame gets its own mask, so a cut can be switched on only for frames inside a chosen time range:

```math
Y_m[k] = G_m[k]\; X_m[k] .
```

To return to the time domain, inverse-FFT each frame and overlap-add the frames, with the window applied a second time. This is *weighted overlap-add* (WOLA):

```math
y[n] = \frac{\displaystyle\sum_m w[n - mH]\; y_m[n - mH]}{\displaystyle\sum_m w^2[n - mH]},
\qquad y_m = \mathrm{IDFT}\{Y_m\} .
```

- **Perfect reconstruction.** If $G_m = 1$, then $`y_m[n] = w[n]\,x[n + mH]`$. The numerator becomes $x[n] \sum_m w^2[n-mH]$, which cancels the denominator, so $y = x$. With a Hann window and $H = N/4$, the denominator equals $3/2$ for every $n$. The tests check that an unedited clip comes back with an error below $10^{-9}$; the measured error is about $10^{-13}$, which is rounding.
- **Why window twice.** After masking, a frame no longer fades to zero at its edges, because the mask's impulse response has spread energy across the frame. The synthesis window fades each frame in and out again, so the boundaries between frames don't click.
- **Why it fixes the problems in section 4.** Edits are local in time. Each frame's ringing stays inside that frame (about $N/f_s$ ≈ 93 ms at $N$ = 4096). The circular wrap-around only moves sound within a frame, and the synthesis window keeps it quiet near the frame's edges.

#### 6. The time–frequency trade-off

A frame of $N$ samples lasts $\Delta t = N/f_s$, and its bins are $\Delta f = f_s/N$ apart, so

```math
\Delta f \cdot \Delta t = 1 .
```

You cannot have both fine frequency resolution and fine time resolution at once. It is the same trade-off as the detector's latency-vs-resolution table above.

Windowing adds one more constraint. A pure tone does not land in a single bin, because the Hann window spreads it over a **main lobe 4 bins wide** (±2 bins). A cut narrower than that leaves most of the tone. These are measurements with $N$ = 4096, removing a steady tone:

| Cut width | Tone exactly on a bin | Tone halfway between bins |
|---|---|---|
| ±0.5 bin | −9.5 dB | −28 dB |
| ±1.5 bins | completely removed | −61 dB |
| ±2 bins | completely removed | −61 dB |

So the app widens every cut to at least **±2 bins**, which is $\pm 2 f_s/N$:

| N | Bin spacing Δf | Frame | Narrowest cut (at 44.1 kHz) |
|---|---|---|---|
| 1024 | 43 Hz | 23 ms | ±86 Hz |
| 2048 | 21.5 Hz | 46 ms | ±43 Hz |
| 4096 | 10.8 Hz | 93 ms | ±21.5 Hz |
| 8192 | 5.4 Hz | 186 ms | ±10.8 Hz |

Around E4, neighbouring semitones are about 20 Hz apart. At N = 1024 you can't remove one note without its neighbours, and at N = 8192 a time-limited cut can't start or stop more precisely than about 0.2 s.

#### 7. The shape of the mask

The edges of each cut are tapered with a raised cosine:

```math
G(f) =
\begin{cases}
0, & f_\text{lo} \le f \le f_\text{hi} \\[2pt]
\tfrac12 - \tfrac12 \cos\!\left(\pi d / \tau\right), & 0 < d < \tau \\[2pt]
1, & d \ge \tau
\end{cases}
```

Here $d$ is the distance from $f$ to the band, and $\tau$ is the **Edge taper** setting. With $\tau = 0$ the cut is a brick wall. A smooth $G$ has a shorter impulse response $g$ (section 2), so a wider taper means less ringing, but it also changes $\tau$ more hertz on each side of the cut. When cuts overlap, their masks multiply: $G = \prod_i G_i$.

#### 8. Removing a note: the harmonic series

A pitched note with fundamental $f_0$ has energy at every harmonic $h f_0$, which is why the detector's chord mode works at all. The **Note + harmonics** tool removes a band around each harmonic:

```math
h f_0 \;\pm\; \max\!\Big(2\Delta f,\;\; h f_0\big(2^{c/1200} - 1\big)\Big), \qquad h = 1, \dots, H .
```

$H$ is **Harmonics per note** (default 10) and $c$ is **Width per harmonic** in cents (default ±30). The width grows with $h$ because a note that is $c$ cents sharp or has vibrato moves its $h$-th harmonic $h$ times as many hertz.

The catch is that notes in a chord share frequencies. In C major, E4's 4th harmonic is $4 \times 329.63 = 1318.5$ Hz, and C4's 5th harmonic is $5 \times 261.63 = 1308.1$ Hz, only 14 cents away. So removing E4 also removes a harmonic of C4, and C4 sounds slightly different afterwards. A mask can only say "keep" or "remove" for each time–frequency cell. When two sounds share a cell, it can't give one to each. Separating them needs source-separation methods, which are beyond this project.

#### 9. Cost

The STFT runs about $2L/H$ FFTs of length $N$, so the cost is $O(L \log N)$. A single FFT costs $O(P \log P)$ with $P \ge 2L$. In Node, editing 15 s of 48 kHz audio takes about 250 ms by either method. The demo clip edits in under 100 ms in the browser.

### Limitations of spectral editing

- **Overlapping sounds can't be separated.** As section 8 shows, the mask removes everything in the cells it covers, from every source.
- **Steady hum is often easier in the time domain.** For constant tones such as 50/60 Hz mains hum and its harmonics, a time-domain notch filter (an IIR biquad) does the job with almost no delay. It makes a good comparison with the STFT method.
- **Noise isn't at one frequency.** Broadband noise, such as hiss or room noise, covers every bin. Taking it out needs *spectral subtraction*, which lowers each bin by an estimate of the noise level rather than zeroing selected bins.
- **Edits add some ringing.** The mask's impulse response always smears a little. Use a nonzero edge taper, and cuts no wider than needed, to keep it small.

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

`tests/spectral.test.mjs` checks the following:

- STFT analysis followed by overlap-add returns the input to within 10⁻⁹ when nothing is removed.
- Removing a band takes a 1 kHz tone down by more than 60 dB and leaves a 440 Hz tone within 0.1%, with and without an edge taper.
- A cut narrower than the window's main lobe is widened, so it still removes the tone.
- The single whole-clip FFT method removes a narrow band.
- A cut with a time range acts only during that range in STFT mode, and the single FFT ignores the range.
- Removing E4 and its harmonics from a C major chord leaves exactly C4 and G4, as found by the chord detector.
- The mask shape, the harmonic bands, peak finding and the WAV file header.

## Files

```
index.html               UI: tabs, audio input, display, staff, spectrum and piano roll
dsp.js                   signal-processing core (pure functions, no DOM)
editor.js                UI for the Record & edit tab: recording, plots, selection, playback
spectral.js              spectral editing core: STFT, masks, overlap-add (pure functions, no DOM)
tests/dsp.test.mjs       automated tests for dsp.js
tests/spectral.test.mjs  automated tests for spectral.js
package.json             npm start / npm test
```

## Known limitations

- **Octaves:** two notes an octave apart share most of their harmonics, so the upper note is often missed.
- **Dense or loud chords:** these can produce extra or missing notes. Raising the note threshold makes detection stricter.
- **Window length:** chord mode needs N = 8192 to separate low notes, which adds about 186 ms of delay.
- **Noise:** room noise and reverb lower accuracy. Use the silence gate, and keep the microphone close to the instrument.

## Authors

[Names] for Signals and Systems 1.
