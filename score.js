// score.js — turns the live detector's output into sheet music. No DOM access: the page (sheet.js)
// and the tests (tests/score.test.mjs) share exactly the same code. Uses m2f() from dsp.js.
//
//   createFrameDetector()            the notes the live detector shows for one frame of audio
//   createTranscriber(fs, o)         audio → note events, one 50 ms frame at a time (live or a whole clip)
//   transcribeClip(x, fs, o)         a whole clip → note events
//   createNoteTracker(opts)          50 ms frames of detected notes → note events {m, t0, t1} in seconds
//   noteLevel(mag, fs, N, m)         how strong one note's first 4 harmonics are in a spectrum
//   detectorLag(mode, N, fs, stab)   how late the detector reports a note starting and ending
//   onsetStrength(x, fs)             how sharply the loudness just jumped, and when
//   scoreColumns(events, tol)        notes that start together become one chord
//   quantizeScore(cols, bpm, opts)   seconds → lengths in sixteenth notes, with rests in the gaps
//   splitValue(q)                    a length in sixteenths → written note values, to be tied together
//   staffNote(m)                     MIDI note → staff, line/space position and sharp sign
//   layoutScore(items, opts)         written items → lines of glyph columns, with ties, for drawing
//   scoreNotes(items, bpm)           written items → the notes to play back, in seconds

// Written note values, in sixteenth notes: whole, dotted half, half, dotted quarter, quarter,
// dotted eighth, eighth, sixteenth.
const NOTE_VALUES=[16,12,8,6,4,3,2,1];
const VALUE_NAMES={16:'whole',12:'dotted half',8:'half',6:'dotted quarter',4:'quarter',3:'dotted eighth',2:'eighth',1:'sixteenth'};

// The notes the live detector shows for one N-sample frame x, decided as renderChord() and renderSingle()
// in index.html decide them. Chord mode keeps the notes found in 3 of the last 5 frames. Single-note mode
// takes the median of the last 5 pitch estimates from one method (o.method: 0 FFT peak, 1 harmonic product
// spectrum, 2 autocorrelation). Without o.stab, each frame stands alone. Below the silence gate o.gate,
// nothing is shown. Uses spectrum(), analyseChord(), analyseSingle() and f2m() from dsp.js.
function createFrameDetector(){let hist=[],med=[],was='';
 return (x,fs,o)=>{if(o.mode!==was){hist=[];med=[];was=o.mode;}
  const S=spectrum(x),silent=S.rms<o.gate;
  if(o.mode==='chord'){hist.push(silent?[]:analyseChord(fs,x.length,S.mag,{range:o.range,maxN:o.maxN,rel:o.rel}).map(n=>n.m));
   if(hist.length>5)hist.shift();if(!o.stab)return hist[hist.length-1].slice().sort((a,b)=>a-b);
   const cnt={};hist.forEach(s=>s.forEach(m=>cnt[m]=(cnt[m]||0)+1));return Object.keys(cnt).map(Number).filter(m=>cnt[m]>=3).sort((a,b)=>a-b);}
  const A=analyseSingle(x,fs,S,o.range),di=o.method??2,f=di===2&&!A.acOk?NaN:A.f[di],mm=isFinite(f)?f2m(f):NaN;
  if(!silent&&isFinite(mm)){med.push(mm);if(med.length>5)med.shift();}else med=[];
  const md=o.stab&&med.length?[...med].sort((a,b)=>a-b)[Math.floor(med.length/2)]:mm;
  return silent||!isFinite(md)?[]:[Math.round(md)];};}

// Audio → note events, the way the page's recorder does it. Frame k ends at sample k·hop (hop = 50 ms)
// and is counted in samples, never by a timer, so a clip gives the same notes whether it is processed
// live, as it arrives, or all at once afterwards. step(x, n) runs every frame that ends at or before
// sample n of x. Each frame: the detected notes (createFrameDetector), the strongest onset in the last
// 16384 samples, the detector's delay (detectorLag) and levelAt() for the re-strike check.
// o: {mode, N, gate, range, maxN, rel, stab, method}.
function createTranscriber(fs,o){const tr=createNoteTracker({seg:2048/fs}),detect=createFrameDetector(),hop=0.05*fs,L=detectorLag(o.mode,o.N,fs,o.stab);
 let k=1,now=0;
 function step(x,n){for(;Math.round(k*hop)<=n;k++){const e=Math.round(k*hop);if(e<o.N)continue;now=e/fs;
  const ms=detect(x.subarray(e-o.N,e),fs,o),on=onsetStrength(x.subarray(Math.max(0,e-16384),e),fs);
  const levelAt=(m,from,dur)=>{const a=Math.round(from*fs),len=Math.round(dur*fs);
   return a<0||a+len>e?null:noteLevel(spectrum(x.subarray(a,a+len)).mag,fs,len,m);};
  tr.push({t:now,ms,onset:{...on,t:now-on.before,low:now-on.quiet},gate:o.gate,...L,levelAt});}}
 return {step,snapshot:()=>tr.snapshot(now,L.endLag),finish:()=>tr.finish(now,L.lag),get now(){return now;}};}
function transcribeClip(x,fs,o){const T=createTranscriber(fs,o);T.step(x,x.length);return T.finish();}

// The tracker is fed one 50 ms frame at a time: the notes the detector shows, the strongest onset in the
// newest audio (onsetStrength), and levelAt(m, from, dur): note m's harmonics (noteLevel) in the spectrum
// of the recent audio from time `from` to `from + dur`.
//  - Lag. The detector notices a note late, because the note has to fill enough of its N-sample window
//    and then pass the stabilizer. It notices the end even later, because the note has to leave the
//    whole window. Each frame says how late: lag for starts and endLag for ends. Times are moved back
//    by those amounts, so notes are written where they were played.
//  - Onsets. When the loudness jumps to onsetRatio × its recent minimum, something was just played.
//    A note that appears soon after starts at that onset, so the notes of a chord, which the detector
//    finds a frame or two apart, start together. After a silence, the next few frames all see the jump
//    again (the silence is still in their look-back), each placing it a little later. So an onset only
//    counts if the dip it rises from (on.low, where its quietest block ended) came after the last onset.
//    A block is 21–23 ms long and its place is known to half a block, so a dip ending up to same = 50 ms
//    after the last onset can still be that onset's own silence, cut off by its attack.
//  - Re-struck notes. The detector can't see a note played twice in a row, because the pitch never goes
//    away. But playing a note again means letting it go first, so it dips just before the onset. For
//    every note sounding at an onset, the tracker compares its harmonics in the slice audio just after
//    the onset with the slice just before (seg seconds each, gap seconds from the onset). If it got
//    restrike × stronger, it was played again and is split at the onset. A note that was only held
//    (a bass note under a melody) doesn't dip, so it isn't. Harmonics that another sounding note shares
//    are left out: C3's 3rd harmonic is G4, so playing G4 over a held C3 would otherwise look like C3
//    being struck again. "Shares" means closer than the slice can tell apart: sep bins of the seg-second
//    slice (1/seg Hz each, so 2.5 bins ≈ 54 Hz), or 3%. D4 is only 32 Hz from C3's 2nd harmonic, so it
//    leaks into it. The check waits until the detector has had time to report the notes just played
//    (lag + settle seconds), so they are among the other notes and their harmonics are left out too.
//  - Dropouts shorter than hold seconds are bridged, and notes shorter than minDur are dropped.
function createNoteTracker(opts={}){
 const o={minDur:0.1,hold:0.12,onsetRatio:1.5,refractory:0.12,snapBefore:0.3,snapAfter:0.15,seg:2048/44100,gap:0.01,
  restrike:1.15,sep:2.5,settle:0.1,same:0.05,...opts};
 const events=[],active=new Map();
 let lastOnset=-Infinity;
 const keep=(m,t0,t1)=>{if(t1-t0>=o.minDur)events.push({m,t0,t1});};
 const begin=(m,t)=>{const t0=t-lastOnset<=o.snapBefore&&lastOnset-t<=o.snapAfter?lastOnset:t;
  active.set(m,{m,t0,end:null,goneAt:null,checks:[]});};
 // How much stronger note m got, using only harmonics that no other note's harmonics come close to.
 function rise(m,before,after,others){const f=m2f(m),tol=o.sep/o.seg;let hs=[];
  for(let i=0;i<after.length;i++){const fh=(i+1)*f,d=Math.max(0.03*fh,tol);
   if(!others.some(x=>{const fo=m2f(x);for(let k=1;k*fo<fh+d;k++)if(Math.abs(fh-k*fo)<d)return true;return false;}))hs.push(i);}
  if(!hs.length)hs=[0];let b=0,a=0;for(const i of hs){b+=before[i]??0;a+=after[i]??0;}
  return b>0?a/b:a>0?Infinity:0;}
 function push(f){
  const ts=f.t-(f.lag||0),te=f.t-(f.endLag??f.lag??0),on=f.onset,now=new Set(f.ms||[]);
  const wait=Math.max(o.gap+o.seg,(f.lag||0)+o.settle);
  const at=(m,from)=>{const v=f.levelAt?f.levelAt(m,from,o.seg):null;return v==null?null:typeof v==='number'?[v]:Array.from(v);};
  // 1. Onset: a jump in loudness. Frames overlap, so the same onset can be reported twice: refractory.
  if(on&&on.ratio>=o.onsetRatio&&on.r>(f.gate||0)&&on.t-lastOnset>=o.refractory&&!(on.low<=lastOnset+o.same)){const to=lastOnset=on.t;
   for(const n of active.values())if(n.end===null&&to-n.t0>=o.minDur)n.checks.push(to);}
  // 2. Notes that are sounding.
  for(const m of now){const n=active.get(m);
   if(!n){begin(m,ts);continue;}
   if(n.end!==null){   // it had disappeared: bridge a short dropout, otherwise it's a new note
    if(f.t-n.goneAt<=o.hold&&!(lastOnset>n.end)){n.end=null;n.goneAt=null;}else{keep(m,n.t0,n.end);begin(m,ts);}continue;}
   // Once the slice after an onset has been heard and the notes played there have shown up,
   // compare that slice with the one before the onset.
   while(n.checks.length&&f.t>=n.checks[0]+wait){const c=n.checks.shift();
    const before=at(m,c-o.gap-o.seg),after=at(m,c+o.gap);
    if(before&&after&&rise(m,before,after,[...now].filter(x=>x!==m))>=o.restrike){
     keep(m,n.t0,c);const rest=n.checks;active.set(m,{m,t0:c,end:null,goneAt:null,checks:rest});break;}}}
  // 3. Notes that stopped sounding.
  for(const [m,n] of active){if(now.has(m))continue;
   if(n.end===null){n.end=Math.max(n.t0,te);n.goneAt=f.t;n.checks=[];}
   else if(f.t-n.goneAt>o.hold){keep(m,n.t0,n.end);active.delete(m);}}}
 // Everything written so far, plus the notes still sounding (live: true). A sounding note is drawn up to
 // t − endLag, the latest time it is known to have lasted, so it grows but never has to shrink back.
 function snapshot(t,endLag=0){const out=events.slice();
  for(const n of active.values()){const live=n.end===null,t1=live?Math.max(n.t0+o.minDur,t-endLag):n.end;
   if(live||t1-n.t0>=o.minDur)out.push({m:n.m,t0:n.t0,t1,live});}
  return out.sort((a,b)=>a.t0-b.t0||a.m-b.m);}
 // Stop: notes still sounding end now (t − lag).
 function finish(t,lag=0){for(const n of active.values())keep(n.m,n.t0,n.end===null?t-lag:n.end);active.clear();
  return events.sort((a,b)=>a.t0-b.t0||a.m-b.m);}
 return {push,snapshot,finish,events};}

// A note's strength in a spectrum: the peak near each of its first 4 harmonics (0 above the top bin).
function noteLevel(mag,fs,N,m){const f=m2f(m),df=fs/N,out=[0,0,0,0];
 for(let h=1;h<=4;h++){const c=Math.round(h*f/df);if(c<1||c+1>=mag.length)break;out[h-1]=Math.max(mag[c-1],mag[c],mag[c+1]);}return out;}

// How late the live detector reports notes, measured by running it on synthetic notes (README, "Sheet
// music"). A note shows up about 40 ms after it starts and disappears about one window (N/fs) + 50 ms
// after it ends. In chord mode the 3-of-5 stabilizer adds 0.1 s to both.
function detectorLag(mode,N,fs,stab=true){const s=stab&&mode==='chord'?0.1:0;return {lag:0.04+s,endLag:N/fs+0.05+s};}

// Onsets from the newest audio x (at least ~0.25 s of it). The loudness is measured as RMS in blocks
// of B samples (23 ms), one every B/2 samples. Each block in the newest hop seconds is compared with the
// quietest block in the look seconds before it. The biggest ratio wins: ratio, the block's RMS r, how
// many seconds before the end of x the louder sound began (before), and where the quiet block ended (quiet). Blocks this short catch the
// brief dip between two strikes of the same note, which a loudness reading every 50 ms can miss.
function onsetStrength(x,fs,hop=0.05,look=0.15,B=1024){const n=x.length,env=[];
 for(let e=n;e-B>=0&&n-e<=(hop+look)*fs+B;e-=B>>1){let s=0;for(let i=e-B;i<e;i++)s+=x[i]*x[i];env.push({r:Math.sqrt(s/B),ago:(n-e)/fs});}
 let best={ratio:0,r:0,before:0,quiet:0};
 for(let i=0;i<env.length&&env[i].ago<=hop;i++){let lo=Infinity,q=0;
  for(let j=i+1;j<env.length&&env[j].ago-env[i].ago<=look;j++)if(env[j].r<lo){lo=env[j].r;q=env[j].ago;}
  if(lo<Infinity){const ratio=env[i].r/Math.max(lo,1e-9);if(ratio>best.ratio)best={ratio,r:env[i].r,before:env[i].ago+B/fs,quiet:q};}}
 return best;}

// Notes whose starts are within tol seconds of the column's first note share a column (a chord). Each
// note keeps its own end (notes: {m, t1, live}), since one note of a chord can be held longer than the rest.
function scoreColumns(events,tol=0.08){const cols=[];
 for(const e of [...events].sort((a,b)=>a.t0-b.t0)){const c=cols[cols.length-1],n={m:e.m,t1:e.t1,live:!!e.live};
  if(c&&e.t0-c.t0<=tol){const o=c.notes.find(x=>x.m===e.m);if(o){o.t1=Math.max(o.t1,e.t1);o.live=o.live||n.live;}else{c.ms.push(e.m);c.notes.push(n);}
   c.t1=Math.max(c.t1,e.t1);c.live=c.live||n.live;}
  else cols.push({t0:e.t0,t1:e.t1,ms:[e.m],live:n.live,notes:[n]});}
 cols.forEach(c=>c.ms.sort((a,b)=>a-b));return cols;}

// Lengths on a grid of sixteenth notes, u = 60 / (4 · BPM) seconds. Each chord's start is rounded to the
// grid (counted from the first one), so rounding errors don't pile up from one note to the next, and so
// is each note's end. A note that is still sounding when the next chord starts is held over it: it is
// written again in that chord, tied to itself (held lists those notes). One let go less than holdMin
// sixteenths after the next chord starts was just released a little late, so it is cut there instead.
// A note that ends less than restMin sixteenths before the next chord starts is lengthened to it: the
// gap is just how it was played (articulation), not a rest. The score is then cut wherever a note starts
// or ends, and a stretch where nothing sounds becomes a rest.
function quantizeScore(cols,bpm,opts={}){const restMin=opts.restMin??2,holdMin=opts.holdMin??2,u=60/bpm/4,out=[];if(!cols.length)return out;
 const T=cols[0].t0;let prev=-1;
 const g=cols.map(c=>{let v=Math.round((c.t0-T)/u);if(v<=prev)v=prev+1;return prev=v;});
 const notes=[];
 cols.forEach((c,i)=>{const next=i+1<cols.length?g[i+1]:Infinity;
  for(const n of c.notes||c.ms.map(m=>({m,t1:c.t1,live:c.live}))){let e=Math.max(g[i]+1,Math.round((n.t1-T)/u));
   if(e>next&&e-next<holdMin||e<next&&next-e<restMin)e=next;
   for(const o of notes)if(o.m===n.m&&o.e>g[i])o.e=g[i];   // the same note played again ends the old one
   notes.push({m:n.m,s:g[i],e,live:!!n.live,t0:c.t0,t1:n.t1});}});
 const cuts=[...new Set(notes.flatMap(n=>[n.s,n.e]))].sort((a,b)=>a-b);
 for(let k=0;k+1<cuts.length;k++){const a=cuts[k],b=cuts[k+1],on=notes.filter(n=>n.s<=a&&n.e>a).sort((x,y)=>x.m-y.m);
  if(!on.length){out.push({type:'rest',q:b-a,at:a});continue;}
  out.push({type:'notes',ms:on.map(n=>n.m),held:on.filter(n=>n.s<a).map(n=>n.m),q:b-a,at:a,live:on.some(n=>n.live),
   t0:Math.min(...on.map(n=>n.t0)),t1:Math.max(...on.map(n=>n.t1))});}
 return out;}

// Lengths that aren't one written value are split into values tied together, longest first:
// 5 sixteenths = quarter + sixteenth, 7 = dotted quarter + sixteenth, 20 = whole + quarter.
// What to play when the written score is played back. Each item starts where the one before it ends
// (q sixteenths of u = 60 / (4 · BPM) seconds each). A note in held is tied over from the item before,
// so it isn't struck again: the note already sounding is made longer. Returns the notes {m, t0, t1}, each
// item's start time and the total length, all in seconds.
function scoreNotes(items,bpm){const u=60/bpm/4,notes=[],starts=[];let on=new Map(),t=0;
 for(const it of items){starts.push(t*u);const next=new Map();
  if(it.type==='notes')for(const m of it.ms){let n=(it.held||[]).includes(m)?on.get(m):null;
   if(n)n.t1=(t+it.q)*u;else{n={m,t0:t*u,t1:(t+it.q)*u};notes.push(n);}next.set(m,n);}
  on=next;t+=it.q;}
 return {notes,starts,end:t*u};}
function splitValue(q){const out=[];q=Math.round(q);while(q>0){const v=NOTE_VALUES.find(v=>v<=q);out.push(v);q-=v;}return out;}

// Staff position counts lines and spaces (diatonic steps): 7 per octave, C0 = 0, so C4 = 28. On the
// treble staff the lines are 30, 32, …, 38 (E4 to F5); on the bass staff 18, 20, …, 26 (G2 to A3).
// Black keys are written as the white key below plus a sharp. Middle C and up go on the treble staff.
const SN_STEP=[0,0,1,1,2,3,3,4,4,5,5,6],SN_SHARP=[0,1,0,1,0,0,1,0,1,0,1,0];
function staffNote(m){const p=((m%12)+12)%12,o=Math.floor(m/12)-1;return {st:o*7+SN_STEP[p],sharp:!!SN_SHARP[p],staff:m>=60?'treble':'bass'};}

// Lays the written items out left to right in lines (systems) of a grand staff, with no bar lines.
// Each item becomes one column per written value (splitValue). ties lists the notes tied from a column
// to the next one (every note between the pieces of one item, and the notes the next item holds over);
// tiedIn lists the notes tied into it. A column is a + b·√v wide for a value of v sixteenths, so a whole note gets more
// room than a quarter but not 4× as much. A line takes columns until the next one doesn't fit in
// width; every line but the last is then stretched to fill the width exactly. A rest goes on the staff
// of the notes before it (treble at the start), so a bass line's rests stay in the bass.
function layoutScore(items,opts={}){const width=opts.width??600,a=opts.a??22,b=opts.b??9,cols=[];let staff='treble';
 items.forEach((it,i)=>{const parts=splitValue(it.q);
  if(it.type==='notes'){if(it.ms.length)staff=it.ms.some(m=>m>=60)?'treble':'bass';
   const nx=items[i+1],out=nx&&nx.type==='notes'?(nx.held||[]):[];
   parts.forEach((v,j)=>cols.push({type:'notes',v,ms:it.ms,live:!!it.live,tiedIn:j>0?it.ms:(it.held||[]),ties:j<parts.length-1?it.ms:out,item:i}));}
  else parts.forEach(v=>cols.push({type:'rest',v,staff,item:i}));});
 const lines=[];let cur=null;
 for(const c of cols){c.w=a+b*Math.sqrt(c.v);
  if(!cur||cur.cols.length&&cur.w+c.w>width){cur={cols:[],w:0};lines.push(cur);}
  cur.cols.push(c);cur.w+=c.w;}
 lines.forEach((l,i)=>{const k=i<lines.length-1?width/l.w:1;let x=0;for(const c of l.cols){c.w*=k;c.x=x;x+=c.w;}l.w=x;});
 return lines;}
