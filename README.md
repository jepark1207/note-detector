# Live Note Detector

A browser app that listens through the microphone and shows the notes being played in real time on a staff, single notes and chords alike. Press **Record** and it writes what you play as sheet music and shows the recording's frequencies. You can then remove frequencies, or whole notes, and the sheet music is written again from what is left. A second tab, **Record & edit**, records a clip, shows its spectrum and removes the frequencies you choose. It's a final project for Signals and Systems 1, so all of the signal processing is written from scratch: the FFT, windowing, the harmonic product spectrum, autocorrelation, polyphonic note detection and short-time Fourier transform editing.

## Run it

There's nothing to install. Choose one of these:

| Option | How | Microphone? |
|---|---|---|
| GitHub Pages | Settings → Pages → deploy from the `main` branch, root folder. Then open `https://<user>.github.io/<repo>/` | Yes, because the page is served over HTTPS |
| Local server | `npm start` (or `python3 -m http.server 8000`), then open `http://localhost:8000` | Yes |
| Open the file | Double-click `index.html` | Usually in Chrome, Edge and Firefox; Safari may block it |

Press **Start listening** and allow microphone access. To try it without a microphone, choose **Demo melody** (or **Audio file**) as the source.

Open the **Record & edit** tab (or add `#edit` to the URL) to edit a recording; see [Record & edit](#record--edit) below.

## How it works

The page analyses the most recent N = 8192 samples every 50 ms and finds every note in them (a single note is just a chord of one).

**Chord detection** repeats three steps:

1. Score every semitone by the weighted sum of the spectrum at its first 8 harmonics. A candidate is penalized if its own fundamental is missing.
2. Take the best candidate, then remove all of its harmonics from the spectrum.
3. Repeat until the next candidate is weaker than the threshold, which defaults to 30% of the strongest note.

`dsp.js` can also name the notes as a chord (triads, sevenths, sus, power chords and slash chords). The page doesn't show the name any more, but the tests still check it.

Then:

- Frequency is converted to a note with n = 69 + 12·log₂(f / 440 Hz).
- A silence gate and a stabilizer stop the display from flickering. The stabilizer keeps a note if it appears in 3 of the last 5 frames.

`dsp.js` also has three single-note pitch estimators. The page no longer uses them, but they are kept and tested for comparison:

1. **FFT peak-picking.** It takes the largest bin of the Hann-windowed spectrum and refines it with parabolic interpolation. Its resolution is limited to Δf = f_s / N, and it makes octave errors when a harmonic is louder than the fundamental.
2. **Harmonic product spectrum.** It computes P(f) = ∏ᵣ |X(r·f)| for r = 1…4, so that the harmonics line up on f₀.
3. **Autocorrelation.** It computes r[τ] = IFFT(|X|²) with zero-padding to 2N, so the correlation is linear rather than circular (the Wiener–Khinchin theorem). The first strong peak gives the period, and f₀ = f_s / τ. It needs only about two periods of signal, so it works with short, low-latency windows.

### Latency vs resolution

The window length sets both how long the detector waits and how fine its frequency bins are:

| N | Window at 44.1 kHz | Δf | Lowest note FFT bins can separate |
|---|---|---|---|
| 1024 | 23 ms | 43 Hz | ~A5 |
| 2048 | 46 ms | 21.5 Hz | ~A4 |
| 4096 | 93 ms | 10.8 Hz | ~A3 |
| 8192 | 186 ms | 5.4 Hz | ~E2 |

## Sheet music

Press **● Record** and play. The notes are written on a grand staff as you play, and they stay there when you stop. The score is written at ♩ = 60, so **one second is one quarter note** and a sixteenth note is 0.25 s. There is no time signature and there are no bar lines: the music runs on and wraps to the next line like a page of music. Notes from middle C up go on the treble staff, lower ones on the bass staff. Notes still sounding are blue, and hovering over a note shows its name.

Record works with every source. To try it without a microphone, choose **Demo melody** as the source and press **● Record**: it plays a synthesized piano tune at ♩ = 60 with quarters, a half note, repeated eighths, a rest and a chord.

All of this is in [`score.js`](score.js) (no page code, so the tests run exactly the same functions) and is drawn by [`sheet.js`](sheet.js).

#### 1. Frames

The recorder taps the raw audio and, for every 50 ms of it, runs the same note decision as the display on the newest $N$ samples, keeping the notes found in 3 of the last 5 frames. The result is the set of notes sounding at time $t$.

The frames are counted in samples, not by the page's 50 ms timer. Browsers often run timers late, and frames taken from the timer would land at uneven times and miss onsets. With frames in samples, a late timer only delays the score.

#### 2. Moving times back by the detector's delay

The detector notices a note late. The note has to fill enough of the $N$-sample window, then pass the stabilizer. It notices the end even later, because the note has to leave the whole window. Running the detector on synthetic notes gives:

| | Delay |
|---|---|
| Start | about 40 ms |
| End | about $N/f_s$ + 50 ms (236 ms for N = 8192) |
| Stabilizer (3 of 5 frames) | adds 0.1 s to both |

Each note's start and end are moved back by these amounts, so it is written where it was played.

#### 3. Onsets: when something is struck

Loudness is measured as the RMS of blocks of $B = 1024$ samples (about 23 ms), one every $B/2$ samples:

```math
r = \sqrt{\frac{1}{B} \sum_{n} x[n]^2}
```

An **onset** is a block that is at least 1.5 times louder than the quietest block in the 0.15 s before it. A note that appears up to 0.3 s after an onset starts at the onset. The detector finds the notes of a chord a frame or two apart, so this lines them up.

After a silence, the next few frames all see the same jump, because the silence is still in their look-back window, and each places it a little later. So an onset only counts if the quiet block it rises from ends more than 50 ms after the previous onset. (The 50 ms allows for where the block boundaries fall: a block is about 23 ms long.)

#### 4. Notes played twice in a row

The detector can't see C then C again, because the pitch never goes away. But to play a note again you have to let it go first, so it dips just before the new strike. At each onset, the tracker measures the note's first four harmonics $h f_0$ in two 2048-sample slices, one just before the onset and one just after:

```math
\rho = \frac{\sum_h |X_{\text{after}}(h f_0)|}{\sum_h |X_{\text{before}}(h f_0)|}
```

If $\rho \ge 1.15$, the note was played again and is split at the onset. A note that was only held, such as a bass note under a melody, keeps fading, so $\rho < 1$. In the tests, notes played again give $\rho$ = 1.25–2.4, and a held bass note gives 0.7–1.0.

A harmonic that another sounding note also has is left out of $\rho$. A 2048-sample slice has bins $f_s/2048 \approx 21.5$ Hz apart, and a Hann window spreads each tone over ±2 bins. So a harmonic closer than 2.5 bins (about 54 Hz), or 3%, to another note's harmonic can't be told apart from it. D4 (293.7 Hz) is only 32 Hz from C3's 2nd harmonic (261.6 Hz), so playing D4 over a held C3 would otherwise look like C3 being played again. The check waits until the detector has reported the notes just played, so that their harmonics are left out too.

#### 5. Rounding to the beat

The grid is the sixteenth note:

```math
u = \frac{60}{4 \cdot \text{BPM}} = 0.25 \text{ s at } 60 \text{ BPM}.
```

Notes that start within 80 ms of each other form a chord. Each chord's start $t_0$ becomes a grid position, counted from the first note's start $T$:

```math
k = \operatorname{round}\!\left(\frac{t_0 - T}{u}\right)
```

Each note's end is rounded the same way. Each start is rounded from $T$, not from the previous note, so rounding errors don't pile up. Then:

- A gap shorter than an eighth note (2 sixteenths) before the next chord is how the note was played, not a rest, so the note is lengthened to fill it.
- A note let go less than an eighth after the next chord starts was released a little late, so it is cut there.
- A note held longer is written again in the next chord, tied to itself. So a bass note held under a moving melody is tied through each melody note.
- A stretch where nothing sounds becomes a rest.

#### 6. Writing the notes

A length in sixteenths that isn't one note value is split into values tied together, longest first. For example, 5 = quarter + sixteenth, 7 = dotted quarter + sixteenth, and 20 = whole + quarter. The available values are whole (16), dotted half (12), half (8), dotted quarter (6), quarter (4), dotted eighth (3), eighth (2) and sixteenth (1).

A note's place on the staff counts lines and spaces: 7 steps per octave, so C4 = 28. The treble lines are E4 to F5 and the bass lines are G2 to A3. Black keys are written as the white key below with a sharp.

#### Limits

- **Tempo.** The tempo is fixed at 60. Playing along with a metronome at 60 gives the cleanest rhythm. Playing at another tempo still works, but the note values are scaled: at 120 BPM, a quarter note is written as an eighth.
- **Hidden notes.** Some notes can't be heard under others. Every harmonic of G4 is also a harmonic of C3, so G4 over C3 is missed. The upper note of an octave is often missed too.
- **Fading notes.** A note that fades below the silence gate before it is released ends where it fades.
- **Sustain pedal.** With the pedal down, notes keep sounding, so they are written longer and tied into the next chords.

## Removing frequencies from a recording

When you press **● Record**, a second card, *Frequencies in the recording*, appears under the sheet music. It shows the recording's **average spectrum** on a log frequency axis from 40 Hz to 5 kHz. Each note the transcription found is labelled at its peak. The spectrum is updated as you record. It's the average power of 8192-sample Hann-windowed frames (Welch's method), shown in dB.

When you stop, you can remove frequencies in three ways:

1. **Drag** across the graph. The band you drag over is removed.
2. **Remove frequencies**: type two values in Hz, *from* and *to*, and press **Remove**.
3. **Remove a note**: pick a note from the dropdown and press **Remove**. The dropdown lists only the notes found in the recording. Each one is lined up with its peak: the strongest peak within ±3% (half a semitone) of the note's ideal frequency. That measured frequency is used as $f_0$, so a slightly out-of-tune note is still removed. The note's harmonics $2f_0, 3f_0, \dots$ are removed too (up to the 10th, ±30 cents each), because a note is its whole harmonic series.

Each removal shows up as a chip under **Removed**. Click × on a chip to put it back.

After every change:

- The whole recording is filtered with the short-time Fourier transform: window, FFT, set the removed bins to zero, inverse FFT, overlap-add. This is the same method as the Record & edit tab, explained in [The math](#the-math) below.
- The graph shows the filtered spectrum in blue over the original in grey, with the removed bands shaded.
- The sheet music is written again from the filtered audio, by exactly the same steps as during recording. So removing E4 turns the E4s into rests and the C major chord into C4 + G4.
- **▶ Play** plays the filtered recording, or the original if nothing is removed.

**Frame length for notes.** A tone's peak in a Hann-windowed frame is ±2 bins wide, so a note's cut must be at least that wide, plus a bin of taper. The next semitone's peak is ±2 bins wide too. So about 5 bins must fit in a semitone, which is 5.9% of the frequency, or removing a note also removes its neighbour. With 4096-sample frames at 48 kHz (11.7 Hz bins), removing E4 (330 Hz) took most of F4 (349 Hz) with it. So the frame is made long enough for the lowest note removed: $N$ is the smallest power of two from 4096 up with $5 f_s/N \le 0.059\, f_0$. That gives 16384 for E4 and at most 65536, which is enough down to B1. Bands alone use 4096. Longer frames blur in time, but these cuts last the whole recording, so that doesn't matter here.

The code is in [`freq.js`](freq.js), using `stftEdit`, `noteFrame` and `strongestPeak` from [`spectral.js`](spectral.js).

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
- Removing E4 with frames as long as `noteFrame` picks leaves F4, the next semitone up, untouched, where 4096-sample frames at 48 kHz take most of it.
- The mask shape, the harmonic bands, peak finding and the WAV file header.

`tests/score.test.mjs` checks the following:

- How the note tracker turns frames into notes: dropouts are bridged, blips are dropped, chord notes line up on the onset, and the detector's delay is removed.
- That a note played again is split and a held note is not.
- Rounding to sixteenths, rests, tied note values, held-over notes and staff positions. One test checks 60 BPM with notes up to 60 ms off the beat.
- End to end: synthesized piano → the real detector, frame by frame → score. This covers Twinkle Twinkle with chord detection and with the single-note estimators, with slow and fast decay, a melody over a held bass note, and the page's demo melody at 60 BPM at both 44.1 and 48 kHz.
- The line layout and the onset finder.

## Files

```
index.html               UI: tabs, audio input (microphone, file, demo melody), page layout
dsp.js                   signal-processing core (pure functions, no DOM)
score.js                 sheet music core: note tracking, onsets, rounding to the beat, layout (no DOM)
sheet.js                 live staff and the Sheet music card: recording, drawing the score, demo melody
freq.js                  the Frequencies card: spectrum graph, removing bands and notes, playback
editor.js                UI for the Record & edit tab: recording, plots, selection, playback
spectral.js              spectral editing core: STFT, masks, overlap-add (pure functions, no DOM)
tests/dsp.test.mjs       automated tests for dsp.js
tests/score.test.mjs     automated tests for score.js
tests/spectral.test.mjs  automated tests for spectral.js
package.json             npm start / npm test
```

## Known limitations

- **Octaves:** two notes an octave apart share most of their harmonics, so the upper note is often missed.
- **Dense or loud chords:** these can produce extra or missing notes.
- **Window length:** chord mode needs N = 8192 to separate low notes, which adds about 186 ms of delay.
- **Noise:** room noise and reverb lower accuracy. Keep the microphone close to the instrument.

## Authors

[Names] for Signals and Systems 1.
