// spectral.js — signal-processing core for removing frequencies (the Frequencies card, freq.js).
// Like dsp.js it never touches the DOM, and it reuses fft() and m2f() from dsp.js,
// so load dsp.js first. README.md › "How frequencies are removed" derives each step.
//
//   hannWindow(N)                        periodic Hann window
//   cutBands(cut, fs, opts)              a cut (a band, or a note and its harmonics) → [lo, hi] bands in Hz
//   applyBands(G, bands, binHz, taper)   multiply a mask G[k] by 0 inside each band, with raised-cosine edges
//   stftEdit(x, fs, cuts, opts)          remove the cuts with the short-time Fourier transform + overlap-add
//   noteFrame(fs, f0)                    frame length that removes a note at f0 Hz without touching the next semitone
//   fftEdit(x, fs, cuts, opts)           remove the cuts with one FFT of the whole clip (for comparison)
//   stftMagnitude(x, N, hop)             dB spectrogram and its time average (Welch), for the plots
//   regionAverage(spec, fs, t0, t1)      time average of a spectrogram over t0…t1 seconds
//   strongestPeak(avgDb, binHz, lo, hi)  frequency of the largest peak between lo and hi Hz
//   encodeWav(x, fs)                     16-bit mono PCM WAV file
//   demoClip(fs)                         arpeggio, chord and a steady whine (used by the tests)
//
// A cut is {type:'band', lo, hi} or {type:'note', f0} (Hz). Either can carry t0 and t1 (seconds)
// to limit it to part of the clip; without them it applies to the whole clip.

// w[n] = 0.5 − 0.5·cos(2πn/N). The periodic form (÷N, not ÷(N−1)) makes the overlap-add sums exact.
function hannWindow(N){const w=new Float64Array(N);for(let n=0;n<N;n++)w[n]=0.5-0.5*Math.cos(2*Math.PI*n/N);return w;}

// opts.minHalf: the narrowest half-width the transform can resolve, in Hz. A band narrower than
// that is widened around its centre, because a tone's energy is spread over the window's main lobe.
// opts.harmonics: how many harmonics h·f0 a note cut removes. opts.cents: half-width of each, in cents.
function cutBands(cut,fs,opts={}){const nyq=fs/2,minHalf=opts.minHalf||0;
 if(cut.type==='band'){let lo=cut.lo,hi=cut.hi;if(hi-lo<2*minHalf){const c=(lo+hi)/2;lo=c-minHalf;hi=c+minHalf;}
  return [[Math.max(0,lo),Math.min(nyq,hi)]];}
 const out=[],H=opts.harmonics??10,r=Math.pow(2,(opts.cents??30)/1200)-1;
 for(let h=1;h<=H;h++){const f=h*cut.f0;if(f>=nyq)break;const half=Math.max(minHalf,f*r);out.push([Math.max(0,f-half),Math.min(nyq,f+half)]);}
 return out;}

// G[k] is the gain of bin k (frequency k·binHz): 1 keeps it, 0 removes it. Inside [lo, hi] the gain
// is 0. Over the next `taper` Hz on each side it rises as a half cosine, ½ − ½·cos(π·d/taper), where
// d is the distance from the band. taper = 0 gives a brick-wall cut. Overlapping cuts multiply.
function applyBands(G,bands,binHz,taper){const n=G.length;
 for(const [lo,hi] of bands){const k0=Math.max(0,Math.ceil((lo-taper)/binHz)),k1=Math.min(n-1,Math.floor((hi+taper)/binHz));
  for(let k=k0;k<=k1;k++){const f=k*binHz,d=f<lo?lo-f:f>hi?f-hi:0;G[k]*=d<=0?0:d>=taper?1:0.5-0.5*Math.cos(Math.PI*d/taper);}}
 return G;}

function maskFor(cuts,fs,nBins,binHz,opts){const G=new Float64Array(nBins).fill(1);
 for(const c of cuts)applyBands(G,cutBands(c,fs,opts),binHz,opts.taper||0);return G;}

// Y[k] = G[k]·X[k] for k = 0…N/2, and Y[N−k] = G[k]·X[N−k] for the mirrored negative frequencies.
// A real signal has X[N−k] = X[k]*, and giving both halves the same real gain keeps that symmetry,
// so the inverse transform is real again.
function applyMask(re,im,G){const N=re.length,h=N/2;
 for(let k=0;k<=h;k++){const g=G[k];if(g===1)continue;re[k]*=g;im[k]*=g;if(k>0&&k<h){re[N-k]*=g;im[N-k]*=g;}}}

// Inverse FFT with the forward one: x = conj(FFT(conj(X)))/N. Only the real part is kept (the
// imaginary part is rounding error when X is conjugate-symmetric). The result is left in re.
function ifftReal(re,im){const N=re.length;for(let k=0;k<N;k++)im[k]=-im[k];fft(re,im);for(let n=0;n<N;n++)re[n]/=N;}

// Short-time Fourier transform editing with weighted overlap-add (WOLA):
//   frame m:    X_m[k] = FFT{ w[n]·x[n + mH − N] }        (frames start N samples early, so the
//   edit:       Y_m[k] = G_m[k]·X_m[k]                      first sample is covered as fully as the rest)
//   synthesis:  y[n] = Σ_m w[n − s_m]·y_m[n − s_m] / Σ_m w²[n − s_m]
// With G = 1 everywhere this returns x exactly (up to rounding). The second window fades each edited
// frame in and out, so whatever the mask smeared towards the frame edges doesn't click.
// opts: N (frame length, a power of two), hop (default N/4), taper, harmonics, cents.
function stftEdit(x,fs,cuts,opts={}){const N=opts.N||4096,H=opts.hop||N/4,L=x.length,half=N/2,binHz=fs/N,taper=opts.taper||0;
 const o={...opts,minHalf:2*binHz},w=hannWindow(N);
 const G0=maskFor(cuts.filter(c=>c.t0==null),fs,half+1,binHz,o);
 const timed=cuts.filter(c=>c.t0!=null).map(c=>({t0:c.t0,t1:c.t1,bands:cutBands(c,fs,o)}));
 const re=new Float64Array(N),im=new Float64Array(N),G=new Float64Array(half+1),y=new Float64Array(L),norm=new Float64Array(L);
 for(let m=1;m*H-N<L;m++){const s=m*H-N,t=(s+half)/fs;            // s = first sample, t = centre time (s)
  for(let n=0;n<N;n++){const i=s+n;re[n]=i>=0&&i<L?x[i]*w[n]:0;im[n]=0;}
  fft(re,im);
  G.set(G0);for(const c of timed)if(t>=c.t0&&t<=c.t1)applyBands(G,c.bands,binHz,taper);
  applyMask(re,im,G);ifftReal(re,im);
  for(let n=0;n<N;n++){const i=s+n;if(i>=0&&i<L){y[i]+=w[n]*re[n];norm[i]+=w[n]*w[n];}}}
 for(let i=0;i<L;i++)y[i]/=norm[i]||1;
 return y;}

// A note's cut is at least ±2 bins wide (its peak in a Hann-windowed frame) plus about a bin of taper, and
// the next semitone's peak is ±2 bins wide too. So 5 bins must fit in a semitone, 5.9% of f0, or removing
// E4 also removes F4. At 48 kHz the default 4096 (11.7 Hz bins) is enough from about G5 up; lower notes
// need longer frames. The cap, 65536, is enough down to B1.
function noteFrame(fs,f0){let N=4096;while(N<65536&&5*fs/N>0.059*f0)N*=2;return N;}

// The simplest version of the idea: one FFT of the whole clip, zero the bins, one inverse FFT.
// Its bins are fs/P apart (a fraction of a hertz), so cuts can be very narrow, but it has no time
// axis, so a cut's t0…t1 is ignored. Masking the DFT is a *circular* convolution in time; the clip is
// zero-padded to at least 2L so the filter's ringing wraps into the padding rather than onto the start.
function fftEdit(x,fs,cuts,opts={}){const L=x.length;let P=1;while(P<2*L)P<<=1;
 const re=new Float64Array(P),im=new Float64Array(P);re.set(x);fft(re,im);
 const binHz=fs/P;applyMask(re,im,maskFor(cuts,fs,P/2+1,binHz,{...opts,minHalf:2*binHz}));
 ifftReal(re,im);return re.slice(0,L);}

// Spectrogram for display: |FFT{w·x}|² per frame, in dB (10·log10), frames `hop` samples apart and
// centred at (m·hop + N/2)/fs seconds. avg is the power averaged over all frames (Welch's method).
function stftMagnitude(x,N,hop){const L=x.length,half=N/2,nb=half+1,w=hannWindow(N),M=Math.max(1,Math.floor((L-N)/hop)+1);
 const db=new Float32Array(M*nb),pow=new Float64Array(nb),re=new Float64Array(N),im=new Float64Array(N);
 for(let m=0;m<M;m++){const s=m*hop;for(let n=0;n<N;n++){const i=s+n;re[n]=i<L?x[i]*w[n]:0;im[n]=0;}fft(re,im);
  for(let k=0;k<nb;k++){const p=re[k]*re[k]+im[k]*im[k];pow[k]+=p;db[m*nb+k]=10*Math.log10(p+1e-20);}}
 const avg=new Float64Array(nb);for(let k=0;k<nb;k++)avg[k]=10*Math.log10(pow[k]/M+1e-20);
 return {db,avg,frames:M,bins:nb,N,hop};}

function regionAverage(spec,fs,t0,t1){const {db,frames:M,bins:nb,N,hop}=spec,pow=new Float64Array(nb);let c=0;
 const at=m=>(m*hop+N/2)/fs,add=m=>{for(let k=0;k<nb;k++)pow[k]+=Math.pow(10,db[m*nb+k]/10);c++;};
 for(let m=0;m<M;m++)if(at(m)>=t0&&at(m)<=t1)add(m);
 if(!c)add(Math.max(0,Math.min(M-1,Math.round(((t0+t1)/2*fs-N/2)/hop))));
 const avg=new Float64Array(nb);for(let k=0;k<nb;k++)avg[k]=10*Math.log10(pow[k]/c+1e-20);return avg;}

// Largest bin between lo and hi Hz, refined by fitting a parabola through it and its neighbours.
function strongestPeak(avg,binHz,lo,hi){const n=avg.length;let k0=Math.max(1,Math.round(lo/binHz)),k1=Math.min(n-2,Math.round(hi/binHz));
 if(k1<k0)k0=k1=Math.max(1,Math.min(n-2,Math.round((lo+hi)/2/binHz)));
 let kb=k0;for(let k=k0;k<=k1;k++)if(avg[k]>avg[kb])kb=k;
 const a=avg[kb-1],b=avg[kb],c=avg[kb+1],den=a-2*b+c,d=den<0?Math.max(-0.5,Math.min(0.5,0.5*(a-c)/den)):0;
 return (kb+d)*binHz;}

function encodeWav(x,fs){const n=x.length,buf=new ArrayBuffer(44+2*n),v=new DataView(buf);
 const str=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i));};
 str(0,'RIFF');v.setUint32(4,36+2*n,true);str(8,'WAVE');str(12,'fmt ');v.setUint32(16,16,true);
 v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,fs,true);v.setUint32(28,2*fs,true);v.setUint16(32,2,true);v.setUint16(34,16,true);
 str(36,'data');v.setUint32(40,2*n,true);
 for(let i=0;i<n;i++){const s=Math.max(-1,Math.min(1,x[i]));v.setInt16(44+2*i,Math.round(s<0?s*32768:s*32767),true);}
 return buf;}

// 5 s: a C4–E4–G4–C5 arpeggio, then a C major chord (C4 E4 G4), all over a steady 2.5 kHz whine.
// Try removing the whine (a band), or E4 (a note) to turn the chord into a C5 power chord.
function demoClip(fs){const L=Math.round(5*fs),x=new Float64Array(L),amp=[0.8,0.7,0.5,0.35,0.25,0.18,0.12,0.08];
 const notes=[[60,0,0.5],[64,0.5,1],[67,1,1.5],[72,1.5,2],[60,2,5],[64,2,5],[67,2,5]];   // [MIDI, start s, end s]
 notes.forEach(([m,a,b],j)=>{const f0=m2f(m),n0=Math.round(a*fs),n1=Math.min(L,Math.round(b*fs)),d=(n1-n0)/fs;
  for(let n=n0;n<n1;n++){const t=(n-n0)/fs,env=Math.min(1,t/0.01,(d-t)/0.08)*Math.exp(-0.9*t);let v=0;
   for(let h=0;h<amp.length;h++){const f=(h+1)*f0;if(f<fs/2)v+=amp[h]*Math.sin(2*Math.PI*f*t+h*0.7+j);}
   x[n]+=0.09*env*v;}});
 for(let n=0;n<L;n++)x[n]+=0.03*Math.sin(2*Math.PI*2500*n/fs);
 return x;}
