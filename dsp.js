// dsp.js — signal-processing core for the Live Note Detector.
// No DOM access: everything here is a pure function of the samples, so the page
// (index.html) and the tests (tests/dsp.test.mjs) share exactly the same code.
//
//   fft(re, im)                       in-place radix-2 FFT (decimation in time)
//   spectrum(x)                       Hann-windowed magnitude spectrum, mean, RMS
//   analyseSingle(x, fs, S, range)    pitch by FFT peak, HPS (R = 4) and autocorrelation
//   analyseChord(fs, N, mag, opts)    several notes: harmonic matching + subtraction
//   chordName(midiNotes)              names common triads, sevenths and power chords
//   synthTone(midis, N, fs, opts)     harmonic test signal, for tests and the demo
//
// MIDI convention: A4 = 440 Hz = note 69, n = 69 + 12 log2(f / 440).
const PC=['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
const nm=m=>PC[((m%12)+12)%12]+(Math.floor(m/12)-1);
const m2f=m=>440*Math.pow(2,(m-69)/12),f2m=f=>69+12*Math.log2(f/440);

function fft(re,im){const n=re.length;for(let i=1,j=0;i<n;i++){let b=n>>1;for(;j&b;b>>=1)j^=b;j^=b;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t;}}
 for(let len=2;len<=n;len<<=1){const a=-2*Math.PI/len,wr=Math.cos(a),wi=Math.sin(a),h=len>>1;for(let i=0;i<n;i+=len){let cr=1,ci=0;for(let j=0;j<h;j++){const p=i+j,q=p+h,tr=re[q]*cr-im[q]*ci,ti=re[q]*ci+im[q]*cr;re[q]=re[p]-tr;im[q]=im[p]-ti;re[p]+=tr;im[p]+=ti;const nr=cr*wr-ci*wi;ci=cr*wi+ci*wr;cr=nr;}}}}

function spectrum(x){const N=x.length,re=new Float64Array(N),im=new Float64Array(N);let mean=0;for(let n=0;n<N;n++)mean+=x[n];mean/=N;
 let rms=0;for(let n=0;n<N;n++){const v=x[n]-mean;rms+=v*v;re[n]=v*(0.5-0.5*Math.cos(2*Math.PI*n/(N-1)));}
 fft(re,im);const H=N/2,mag=new Float64Array(H);for(let k=0;k<H;k++)mag[k]=Math.hypot(re[k],im[k]);return {mag,mean,rms:Math.sqrt(rms/N)};}

function analyseSingle(x,fs,S,range=[55,1600]){const [FMIN,FMAX]=range,N=x.length,mag=S.mag,H=N/2;
 const kmin=Math.max(1,Math.ceil(FMIN*N/fs)),kmax=Math.min(H-2,Math.floor(FMAX*N/fs));
 let kb=kmin;for(let k=kmin;k<=kmax;k++)if(mag[k]>mag[kb])kb=k;
 const L=k=>Math.log(mag[k]+1e-12);let d=0;{const a=L(kb-1),b=L(kb),c=L(kb+1),den=a-2*b+c;if(den<0)d=0.5*(a-c)/den;}
 const fPeak=(kb+d)*fs/N;
 let hb=kmin,hv=-Infinity;for(let k=kmin;k<=kmax;k++){let s=0;for(let r=1;r<=4;r++){const kk=k*r;s+=kk<H?Math.log(mag[kk]+1e-9):Math.log(1e-9);}if(s>hv){hv=s;hb=k;}}
 const fHps=hb*fs/N;
 const P=2*N,ar=new Float64Array(P),ai=new Float64Array(P);for(let n=0;n<N;n++)ar[n]=x[n]-S.mean;
 fft(ar,ai);for(let k=0;k<P;k++){ar[k]=ar[k]*ar[k]+ai[k]*ai[k];ai[k]=0;}fft(ar,ai);
 const r0=ar[0]||1e-12,tmin=Math.max(2,Math.floor(fs/FMAX)),tmax=Math.min(Math.ceil(fs/FMIN),Math.floor(N/2));
 const rn=t=>ar[t]/r0*N/(N-t);let mv=-Infinity;for(let t=tmin;t<=tmax;t++)mv=Math.max(mv,rn(t));
 let tb=-1;for(let t=tmin+1;t<tmax;t++){const v=rn(t);if(v>=0.88*mv&&v>=rn(t-1)&&v>=rn(t+1)){tb=t;break;}}
 let fAc=NaN;if(tb>0){const a=rn(tb-1),b=rn(tb),c=rn(tb+1),den=a-2*b+c;const dd=den<0?0.5*(a-c)/den:0;fAc=fs/(tb+dd);}
 return {f:[fPeak,fHps,fAc],acOk:tb>0&&mv>0.3};}

function analyseChord(fs,N,mag,opts={}){const [FMIN,FMAX]=opts.range||[55,1600],df=fs/N,H=mag.length;
 let mx=0;for(let k=1;k<H;k++)mx=Math.max(mx,mag[k]);
 const kmaxS=Math.min(H-1,Math.floor(6000/df));const tmp=Array.from(mag.subarray(1,kmaxS));tmp.sort((a,b)=>a-b);
 const floor=3*tmp[Math.floor(tmp.length/2)]/(mx||1);
 const A=new Float64Array(H);for(let k=0;k<H;k++)A[k]=Math.sqrt(Math.max(0,mag[k]/(mx||1)-floor));
 const peakIn=(f,tol)=>{let k0=Math.floor(f*(1-tol)/df),k1=Math.ceil(f*(1+tol)/df);if(k1-k0<2){k0--;k1++;}k0=Math.max(1,k0);k1=Math.min(H-2,k1);let v=0,kb=k0;for(let k=k0;k<=k1;k++)if(A[k]>v){v=A[k];kb=k;}return {v,k:kb};};
 const mlo=Math.ceil(f2m(FMIN)),mhi=Math.floor(f2m(FMAX)),HM=8,maxN=opts.maxN||4,rel=opts.rel??0.3;
 const notes=[];let first=0;
 for(let it=0;it<maxN;it++){let best=-1,bs=0,bh=null;
  for(let m=mlo;m<=mhi;m++){if(notes.some(n=>n.m===m))continue;const f=m2f(m);let s=0,top=0;const hv=[];
   for(let h=1;h<=HM;h++){const fh=h*f;if(fh>Math.min(fs/2-df,6000))break;const p=peakIn(fh,0.025);hv.push(p);top=Math.max(top,p.v);s+=p.v/Math.pow(h,0.6);}
   if(!hv.length)continue;if(hv[0].v<0.2*top)s*=0.3;
   if(s>bs){bs=s;best=m;bh=hv;}}
  if(best<0)break;if(!first){if(bs<0.15)break;first=bs;}else if(bs<rel*first)break;
  const p=bh[0];let f0=m2f(best);
  if(p.v>0){const a=A[p.k-1],b=A[p.k],c=A[p.k+1],den=a-2*b+c;const d=den<0?0.5*(a-c)/den:0;f0=(p.k+d)*df;}
  notes.push({m:best,f:f0,s:bs/first});
  for(let h=1;h<=24;h++){const c=h*f0/df;if(c>=H-1)break;const w=Math.max(2,0.012*c);for(let k=Math.max(1,Math.round(c-w));k<=Math.min(H-1,Math.round(c+w));k++)A[k]=0;}}
 return notes;}

const TEMPL=[['',[0,4,7]],['m',[0,3,7]],['dim',[0,3,6]],['aug',[0,4,8]],['sus2',[0,2,7]],['sus4',[0,5,7]],['7',[0,4,7,10]],['maj7',[0,4,7,11]],['m7',[0,3,7,10]],['m7♭5',[0,3,6,10]],['5',[0,7]]];
const LONG={'':' major','m':' minor','dim':' diminished','aug':' augmented','sus2':'sus2','sus4':'sus4','7':'7','maj7':'maj7','m7':'m7','m7♭5':'m7♭5','5':'5 (power chord)'};
function chordName(ms){if(ms.length<2)return '';const pcs=[...new Set(ms.map(m=>((m%12)+12)%12))];const bass=((Math.min(...ms)%12)+12)%12;
 if(pcs.length===1)return 'Octaves of '+PC[pcs[0]];
 const hits=[];for(const root of pcs){const iv=pcs.map(p=>(p-root+12)%12).sort((a,b)=>a-b).join(',');for(const [suf,t] of TEMPL)if(t.join(',')===iv)hits.push({root,suf});}
 if(!hits.length)return 'No common chord shape';const h=hits.find(x=>x.root===bass)||hits[0];
 return PC[h.root]+LONG[h.suf]+(h.root!==bass?' / '+PC[bass]+' bass':'');}

function synthTone(ms,N,fs,opts={}){const fund=opts.fund??0.8,noise=opts.noise??0,t0=opts.t0||0;
 const a=[fund,0.7,0.5,0.35,0.25,0.18,0.12,0.08],x=new Float64Array(N);
 for(let n=0;n<N;n++){const tt=t0+n/fs;let v=0;ms.forEach((m,j)=>{const f0=m2f(m);for(let h=0;h<a.length;h++){if((h+1)*f0<fs/2)v+=a[h]*Math.sin(2*Math.PI*(h+1)*f0*tt+h*0.7+j*1.3);}});
  if(noise){const u=Math.random()||1e-9,w=Math.random();v+=noise*0.5*Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*w);}x[n]=v*0.15;}return x;}
