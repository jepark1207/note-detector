// sheet.js — the staff and sheet music of the live tab. The staff at the top shows the notes sounding
// right now. While Record is on, the same notes go to the transcriber in score.js and are written on a
// grand staff as they are played: ♩ = 60, so one second is one quarter note, rounded to the nearest
// sixteenth. There is no time signature and there are no bar lines; the music wraps onto the next line.
// When recording stops, the whole recording goes to the Frequencies card (freq.js); after a filter,
// rewrite() writes the sheet music again from the filtered audio. ▶ Play plays the written score on a
// synthesized piano.
// Uses $, mk, ctx(), DET and the page's audio state (actx, srcNode, running, start) from index.html.
// It runs inside a function so its own names don't clash with them.
(()=>{
const BPM=60,W=680,X0=64,XR=14,CW=W-X0-XR,SP=5,GAP=72,STEM=34,MAX_REC=60;   // SP: viewBox units per staff step
const INK='var(--fg)',LIVE='var(--acc)',MUS='"Bravura","Noto Music","Apple Symbols","Segoe UI Symbol","Noto Sans Symbols 2",serif';
let R=null,clip=null,items=[],key='',job=0,liveKey=null,writing=false,starting=false;   // R: the recording in progress; clip: the last one
let cols=[];   // where each written column is on the sheet, to follow the playback

// ---------- drawing ----------
// Clefs are font glyphs, and every font draws them at a different size, so each one is scaled to the
// height it has in engraved music (SMuFL proportions): the treble clef from 1.6 spaces below the staff
// to 1.4 above it, curling round the G line; the bass clef from the top line to 1.5 spaces below the F
// line. Canvas measures the glyph's ink in whichever font the browser picks.
const fit={};
function clef(s,ch,x,top,bottom){if(!fit[ch]){const c=document.createElement('canvas').getContext('2d');c.font=`100px ${MUS}`;
  const m=c.measureText(ch),a=m.actualBoundingBoxAscent,d=m.actualBoundingBoxDescent;fit[ch]=a+d>5?{a,h:a+d}:{a:70,h:100};}
 const f=fit[ch],size=100*(bottom-top)/f.h;
 mk(s,'text',{x,y:top+f.a*size/100,style:`font-family:${MUS};font-size:${size.toFixed(1)}px;fill:var(--fg)`},ch);}
// One line (system) of the grand staff, drawn from y down; returns where it ends. Staff steps count
// lines and spaces as in staffNote(): the treble lines are 30–38 (E4–F5) and the bass lines 18–26
// (G2–A3). The space between the staves is fixed; the space above and below grows with the ledger
// lines the line needs. end: where the staff lines stop. tempo: write ♩ = 60 above it.
function system(s,line,y,end,tempo,pos){let hi=38,lo=18;
 for(const c of line.cols)if(c.type==='notes')for(const m of c.ms){const st=staffNote(m).st;if(m>=60)hi=Math.max(hi,st);else lo=Math.min(lo,st);}
 const above=Math.max(34,(hi-38)*SP+18)+(tempo?10:0),below=Math.max(30,(18-lo)*SP+18),top=y+above;
 const yT=st=>top+(38-st)*SP,yB=st=>top+40+GAP+(26-st)*SP;
 for(const [Y,ls] of [[yT,[30,32,34,36,38]],[yB,[18,20,22,24,26]]])
  ls.forEach(l=>mk(s,'line',{x1:12,x2:end,y1:Y(l),y2:Y(l),style:'stroke:var(--fg2)','stroke-width':1}));
 mk(s,'line',{x1:12,x2:12,y1:yT(38),y2:yB(18),style:'stroke:var(--fg2)','stroke-width':1.5});
 clef(s,'𝄞',18,yT(32)-44,yT(32)+26);clef(s,'𝄢',19,yB(26),yB(24)+25);
 if(tempo)mk(s,'text',{x:X0-6,y:y+18,class:'lb'},'♩ = '+BPM);
 line.cols.forEach((c,j)=>{const x=X0+c.x+14;if(pos)pos.push({item:c.item,x,y0:yT(38)-24,y1:yB(18)+24});
  if(c.type==='rest'){rest(s,c.v,x,c.staff==='treble'?yT:yB,c.staff==='treble'?34:22);return;}
  const g=mk(s,'g',{});mk(g,'title',{},c.ms.map(m=>nm(m)+(c.tiedIn.includes(m)?' (held)':'')).join(' ')+(c.v<16||!c.now?' · '+VALUE_NAMES[c.v]:''));
  const next=line.cols[j+1],tieTo=next?X0+next.x+14-8:end-2;
  [[c.ms.filter(m=>m>=60),yT,34,40,28],[c.ms.filter(m=>m<60),yB,22,28,16]].forEach(([ms,Y,mid,ledHi,ledLo])=>{
   if(ms.length)notes(g,ms,c,x,Y,mid,ledHi,ledLo,tieTo,j===0?X0-4:null);});});
 return top+80+GAP+below;}
function render(){const s=$('sheet');s.textContent='';
 const lines=layoutScore(items,{width:CW});if(!lines.length)lines.push({cols:[],w:0});
 let y=6;cols=[];
 lines.forEach((line,li)=>{const end=li<lines.length-1||!line.cols.length?W-XR:Math.min(W-XR,X0+line.w+18);
  y=system(s,line,y,end,li===0,cols)+(li<lines.length-1?14:0);});
 if(!items.length)mk(s,'text',{x:W/2,y:6+44+40+GAP/2+4,'text-anchor':'middle',class:'lb'},R?'Listening… play something':'Nothing was played.');
 s.setAttribute('viewBox',`0 0 ${W} ${Math.ceil(y+6)}`);}
// The staff at the top: the notes sounding now, as whole notes in the middle of one line.
function drawLive(ms){const k=ms.join(',');if(k===liveKey)return;liveKey=k;const s=$('staff');s.textContent='';
 const line={cols:ms.length?[{type:'notes',v:16,ms,live:true,now:true,ties:[],tiedIn:[],x:CW/2-20,w:40}]:[]};
 const y=system(s,line,0,W-XR,false);s.setAttribute('viewBox',`0 0 ${W} ${Math.ceil(y)}`);
 s.setAttribute('aria-label',ms.length?'Notes playing: '+ms.map(nm).join(' '):'No notes playing');}

// The notes of one column on one staff: heads, ledger lines, sharps, one stem, flags, dots and ties.
function notes(g,ms,c,x,Y,mid,ledHi,ledLo,tieTo,tieFrom){const v=c.v,col=c.live?LIVE:INK;
 const ns=ms.map(m=>({m,...staffNote(m)})).sort((a,b)=>a.st-b.st),lo=ns[0].st,hi=ns[ns.length-1].st;
 const up=ns.reduce((a,n)=>a+n.st,0)/ns.length<mid,dx=6;
 // Two notes a step apart can't share a column: in stem-up chords the upper one moves right of the
 // stem, in stem-down chords the lower one moves left of it.
 const ord=up?ns:[...ns].reverse();let prev=null;
 for(const n of ord){n.x=x;if(prev&&Math.abs(n.st-prev.st)===1&&prev.x===x)n.x=x+(up?2*dx:-2*dx);prev=n;}
 const xs=ns.map(n=>n.x),xl=Math.min(...xs)-dx-4,xr=Math.max(...xs)+dx+4;
 for(let l=ledHi;l<=hi;l+=2)mk(g,'line',{x1:xl,x2:xr,y1:Y(l),y2:Y(l),style:'stroke:var(--fg2)'});
 for(let l=ledLo;l>=lo;l-=2)mk(g,'line',{x1:xl,x2:xr,y1:Y(l),y2:Y(l),style:'stroke:var(--fg2)'});
 const hollow=v>=8;
 ns.forEach(n=>{const yy=Y(n.st);
  mk(g,'ellipse',{cx:n.x,cy:yy,rx:v>=16?7:6.2,ry:4.5,transform:`rotate(-20 ${n.x} ${yy})`,
   style:hollow?`fill:var(--card);stroke:${col}`:`fill:${col};stroke:${col}`,'stroke-width':hollow?1.8:1});
  if([12,6,3].includes(v))mk(g,'circle',{cx:Math.max(...xs)+11,cy:yy-(n.st%2===0?SP:0),r:1.7,style:`fill:${col}`});
  // A tie curves away from the stem, from this head to the next column's (or to the end of the line).
  const ty=yy+(up?6:-6),bow=up?7:-7;
  if(c.ties.includes(n.m))mk(g,'path',{d:`M${n.x+5},${ty}Q${(n.x+tieTo)/2},${ty+bow} ${tieTo},${ty}Q${(n.x+tieTo)/2},${ty+bow*0.6} ${n.x+5},${ty}Z`,style:`fill:${col}`});
  if(tieFrom!==null&&c.tiedIn.includes(n.m))mk(g,'path',{d:`M${tieFrom},${ty}Q${(n.x+tieFrom)/2},${ty+bow} ${n.x-5},${ty}Q${(n.x+tieFrom)/2},${ty+bow*0.6} ${tieFrom},${ty}Z`,style:`fill:${col}`});});
 let k=0;[...ns].reverse().forEach(n=>{if(n.sharp)mk(g,'text',{x:Math.min(...xs)-dx-12-(k++%2)*9,y:Y(n.st)+5,style:`font-family:${MUS};fill:${col};font-size:15px`},'♯');});
 if(v>=16)return;
 const sx=up?x+dx-0.6:x-dx+0.6,y0=up?Y(lo):Y(hi),tip=up?Y(hi)-STEM:Y(lo)+STEM;
 mk(g,'line',{x1:sx,x2:sx,y1:y0,y2:tip,style:`stroke:${col}`,'stroke-width':1.3});
 const flags=v===1?2:v<=3?1:0,d=up?1:-1;
 for(let i=0;i<flags;i++){const fy=tip+d*i*8;
  mk(g,'path',{d:`M${sx},${fy}C${sx+1},${fy+d*8} ${sx+10},${fy+d*10} ${sx+8},${fy+d*21}C${sx+8},${fy+d*13} ${sx+3},${fy+d*12} ${sx},${fy+d*8}Z`,style:`fill:${col}`});}}

// Rests, drawn on the staff's middle line (mid). Whole rests hang from the 4th line, half rests sit on the
// middle one.
function rest(s,v,x,Y,mid){const ym=Y(mid),st=`fill:var(--fg)`,g=mk(s,'g',{});mk(g,'title',{},VALUE_NAMES[v]+' rest');
 const base=v>=16?16:v>=8?8:v>=4?4:v>=2?2:1;
 if(base===16)mk(g,'rect',{x:x-6,y:Y(mid+2),width:12,height:5,style:st});
 else if(base===8)mk(g,'rect',{x:x-6,y:ym-5,width:12,height:5,style:st});
 else if(base===4)mk(g,'path',{d:`M${x-3},${ym-15}L${x+3},${ym-8}L${x-2},${ym-2}L${x+3},${ym+4}Q${x-5},${ym+2} ${x-1},${ym+12}`,style:'fill:none;stroke:var(--fg);stroke-linejoin:round;stroke-linecap:round','stroke-width':3});
 else{const n=base===2?1:2;
  for(let i=0;i<n;i++){const cy=ym-5+i*8,cx=x-3-i*2;mk(g,'circle',{cx,cy,r:2.4,style:st});
   mk(g,'path',{d:`M${cx},${cy+2}Q${cx+4},${cy+3} ${x+4-i*2},${cy-2}`,style:'fill:none;stroke:var(--fg)','stroke-width':1.4});}
  mk(g,'line',{x1:x+4,x2:x-1-n*2,y1:ym-7,y2:ym+9+(n-1)*8,style:'stroke:var(--fg)','stroke-width':1.5});}
 if([12,6,3].includes(v))mk(g,'circle',{cx:x+11,cy:Y(mid+1),r:1.7,style:st});}

// ---------- recording ----------
// The tap: an AudioWorklet that posts every block of raw samples to the page (a ScriptProcessor where
// AudioWorklet isn't available). It only runs while connected towards the speakers, so record() sends
// it into a gain of 0.
const TAP="registerProcessor('capture-tap',class extends AudioWorkletProcessor{process(i){const c=i[0];if(c&&c.length){const o=new Float32Array(c[0].length);for(const ch of c)for(let k=0;k<o.length;k++)o[k]+=ch[k]/c.length;this.port.postMessage(o,[o.buffer]);}return true;}});";
let tapReady=null;
async function tapNode(ac,onData){
 if(ac.audioWorklet&&typeof AudioWorkletNode!=='undefined'){try{
  tapReady=tapReady||ac.audioWorklet.addModule(URL.createObjectURL(new Blob([TAP],{type:'text/javascript'})));
  await tapReady;const n=new AudioWorkletNode(ac,'capture-tap');n.port.onmessage=e=>onData(e.data);return n;}catch(e){tapReady=null;}}
 const n=ac.createScriptProcessor(4096,1,1);n.onaudioprocess=e=>onData(e.inputBuffer.getChannelData(0).slice());return n;}
// The raw samples come from the audio tap above and the whole recording is kept (up to MAX_REC
// seconds), for the transcriber now and for filtering afterwards. The transcriber counts frames in
// samples, so the score doesn't depend on the page's 50 ms timer, which often runs late.
// While the microphone is starting, the button says so and ignores more presses.
async function record(){if(starting)return;starting=true;ui();try{await begin();}
 catch(e){R=null;$('err').textContent=`Recording didn't start (${e&&e.message||e}). Reload the page and try again.`;}
 finally{starting=false;ui();}}
async function begin(){freq.stopPlay();stopScore();
 if(!running){await start();if(!running)return;}
 if(!srcNode)return;const fs=actx.sampleRate,r={fs,T:createTranscriber(fs,DET),buf:new Float32Array(8*fs),n:0};
 r.node=await tapNode(actx,d=>{if(R!==r)return;
  if(r.n+d.length>r.buf.length){const b=new Float32Array(r.buf.length*2);b.set(r.buf.subarray(0,r.n));r.buf=b;}
  r.buf.set(d,r.n);r.n+=d.length;if(r.n>=MAX_REC*fs)setTimeout(halt,0);});
 if(!running||!srcNode)return;
 r.sink=actx.createGain();r.sink.gain.value=0;r.sink.connect(actx.destination);srcNode.connect(r.node);r.node.connect(r.sink);
 R=r;clip=null;items=[];key='';++job;$('sheetCard').hidden=$('freqCard').hidden=false;freq.begin(fs);ui();render();}
// Called by step() in index.html every 50 ms: runs every frame of audio that has arrived since.
function frame(){const r=R;if(!r)return;r.T.step(r.buf,r.n);write(r.T.snapshot());freq.progress(r.buf,r.n);ui();}
function write(events){const next=quantizeScore(scoreColumns(events),BPM);
 const k=JSON.stringify(next.map(i=>[i.type,i.q,i.ms,i.held,i.live]));if(k===key)return;key=k;items=next;
 const w=$('sheetWrap'),atEnd=w.scrollTop+w.clientHeight>=w.scrollHeight-40;render();if(atEnd)w.scrollTop=w.scrollHeight;}
// Stop recording (also called when listening stops): notes still sounding end now.
function halt(){const r=R;if(!r)return;R=null;
 for(const n of [r.node,r.sink])try{n&&n.disconnect();}catch(e){}
 if(r.node){if(r.node.port)r.node.port.onmessage=null;else r.node.onaudioprocess=null;}
 const events=r.T.finish();key='';write(events);
 clip={x:r.buf.slice(0,r.n),fs:r.fs,dur:r.T.now,events,items,notes:events.length};ui();
 freq.load(clip.x,clip.fs,events);}
// Write the sheet music again from filtered audio y (or the original recording). It takes a second or
// two, so it runs in chunks of 1 s of audio, and a newer call cancels an older one.
function rewrite(y,fs){if(!clip)return;const id=++job;stopScore();
 if(y===clip.x){writing=false;$('sheetWrap').classList.remove('busy');items=clip.items;key='';render();clip.notes=clip.events.length;ui();return;}
 const T=createTranscriber(fs,DET);let n=0;writing=true;$('sheetWrap').classList.add('busy');ui();
 const chunk=()=>{if(id!==job)return;n=Math.min(y.length,n+fs);T.step(y,n);
  $('sStat').textContent=`Writing the filtered sheet music… ${Math.round(100*n/y.length)}%`;
  if(n<y.length){setTimeout(chunk,0);return;}
  const events=T.finish();key='';write(events);writing=false;$('sheetWrap').classList.remove('busy');clip.notes=events.length;ui();};
 setTimeout(chunk,0);}
function ui(){$('sRec').textContent=R?'■ Stop recording':starting?'Starting microphone…':'● Record';$('sRec').disabled=starting&&!R;
 $('sPlay').textContent=P?'■ Stop':'▶ Play sheet music';$('sPlay').disabled=!P&&(!!R||writing||!items.some(i=>i.type==='notes'));
 $('sStat').textContent=R?`Recording · ${(R.n/R.fs).toFixed(1)} s`:clip?`${clip.dur.toFixed(1)} s recorded · ${clip.notes} note${clip.notes===1?'':'s'}`:'';}
$('sRec').onclick=()=>R?halt():record();
$('sPlay').onclick=()=>P?stopScore():playScore();

// ---------- playing the sheet music ----------
// ▶ Play plays the written score (not the recording) on a synthesized piano at ♩ = 60, and a band
// moves along the notes as they play. A piano string sounds a set of harmonics that fade, the high ones
// fastest, until the damper stops them when the key is let go. So each note here is:
//  - two oscillators with piano-like harmonics (a PeriodicWave), 1.5 cents apart, like the two or three
//    strings one hammer hits, which beat slowly against each other;
//  - a low-pass filter that starts bright and closes as the note fades;
//  - a volume that rises in 4 ms, fades with a time constant that is longer for low notes (as on a
//    real piano), and drops to silence in about 0.2 s where the written note ends;
//  - a 40 ms burst of filtered noise for the hammer.
// Tied notes are played once, for their whole length (scoreNotes in score.js).
const PARTIALS=[0,1,0.65,0.42,0.3,0.22,0.12,0.05,0.09,0.06,0.04,0.03,0.02];
let P=null,wave=null,noise=null;   // P: the playback in progress
function pianoNote(ac,out,m,t0,t1){const f=m2f(m),r=261.63/f;
 const tau=Math.min(4,Math.max(0.45,1.5*Math.pow(r,0.6))),amp=0.16*Math.min(1.5,Math.pow(r,0.2));
 const lp=ac.createBiquadFilter(),env=ac.createGain(),damp=ac.createGain();
 lp.type='lowpass';lp.Q.value=0.4;lp.frequency.setValueAtTime(Math.min(18000,f*16),t0);lp.frequency.setTargetAtTime(Math.min(9000,f*3),t0+0.01,tau/3);
 env.gain.setValueAtTime(0,t0);env.gain.linearRampToValueAtTime(amp,t0+0.004);env.gain.setTargetAtTime(0,t0+0.004,tau);
 damp.gain.setValueAtTime(1,t0);damp.gain.setTargetAtTime(0,t1,0.05);
 lp.connect(env);env.connect(damp);damp.connect(out);
 for(const d of [-1.5,1.5]){const o=ac.createOscillator();o.setPeriodicWave(wave);o.frequency.value=f;o.detune.value=d;
  o.connect(lp);o.start(t0);o.stop(t1+0.5);}
 const h=ac.createBufferSource(),bp=ac.createBiquadFilter(),hg=ac.createGain();h.buffer=noise;
 bp.type='bandpass';bp.frequency.value=Math.min(5000,f*5);bp.Q.value=0.8;hg.gain.value=amp*0.6;
 h.connect(bp);bp.connect(hg);hg.connect(out);h.start(t0);}
function playScore(){const ac=ctx();stopScore();freq.stopPlay();
 const {notes,starts,end}=scoreNotes(items,BPM);if(!notes.length)return;
 if(!wave)wave=ac.createPeriodicWave(new Float32Array(PARTIALS.length),Float32Array.from(PARTIALS));
 if(!noise){const L=Math.round(0.04*ac.sampleRate);noise=ac.createBuffer(1,L,ac.sampleRate);const d=noise.getChannelData(0);
  for(let i=0;i<L;i++)d[i]=(Math.random()*2-1)*Math.exp(-i/(0.008*ac.sampleRate));}
 const out=ac.createGain(),comp=ac.createDynamicsCompressor();out.gain.value=0.8;out.connect(comp);comp.connect(ac.destination);
 const t0=ac.currentTime+0.1;for(const n of notes)pianoNote(ac,out,n.m,t0+n.t0,t0+n.t1);
 P={ac,out,comp,t0,starts,end,cur:-1};ui();requestAnimationFrame(follow);}
// Stopping cuts the piano off from the speakers; the notes already scheduled then play into nothing.
function stopScore(){const p=P;if(!p)return;P=null;try{p.out.disconnect();p.comp.disconnect();}catch(e){}mark(-1);ui();}
function follow(){const p=P;if(!p)return;const t=p.ac.currentTime-p.t0;
 if(t>p.end+0.4){stopScore();return;}
 let i=p.cur;while(i+1<p.starts.length&&p.starts[i+1]<=t)i++;
 if(i!==p.cur){p.cur=i;mark(i);}requestAnimationFrame(follow);}
// The band behind item i's notes (or none for i = −1), scrolled into view.
function mark(i){const s=$('sheet');let hl=$('sHl');const ps=cols.filter(c=>c.item===i);
 if(!ps.length){if(hl)hl.remove();return;}
 const a=ps[0],b=ps.filter(c=>c.y0===a.y0).pop();
 if(!hl){hl=mk(s,'rect',{id:'sHl',rx:6,style:'fill:var(--acc);opacity:.16'});s.insertBefore(hl,s.firstChild);}
 hl.setAttribute('x',a.x-14);hl.setAttribute('width',b.x-a.x+28);hl.setAttribute('y',a.y0);hl.setAttribute('height',a.y1-a.y0);
 const w=$('sheetWrap'),k=s.getBoundingClientRect().width/W,top=a.y0*k,bot=a.y1*k;
 if(top<w.scrollTop||bot>w.scrollTop+w.clientHeight)w.scrollTo({top:Math.max(0,top-8),behavior:'smooth'});}

// ---------- demo melody ----------
// A synthesized piano playing a tune at ♩ = 60, loaded as the audio file, so the whole path (speaker,
// analyser, detector, tracker, score) can be tried without a microphone. Each note has 6 harmonics, a
// 5 ms attack, fades with a 2 s time constant and is released 30 ms before the next note.
function demoBuffer(ac){const fs=ac.sampleRate,seq=[[60,1],[60,1],[67,1],[67,1],[69,1],[69,1],[67,2],[65,1],[65,1],[64,1],[64,1],
  [62,.5],[62,.5],[64,.5],[62,.5],[60,2],[null,1],[[60,64,67],2]];
 const notes=[];let tt=0.5;for(const [m,b] of seq){if(m!==null)for(const mm of [].concat(m))notes.push({m:mm,t0:tt,t1:tt+b-0.03});tt+=b;}
 const buf=ac.createBuffer(1,Math.round((tt+1)*fs),fs),x=buf.getChannelData(0),amps=[1,0.6,0.4,0.25,0.15,0.1];
 for(const {m,t0,t1} of notes){const f=m2f(m),a=Math.round(t0*fs),b=Math.min(x.length,Math.round((t1+0.05)*fs));
  for(let i=a;i<b;i++){const s=(i-a)/fs,rel=i/fs>t1?Math.max(0,1-(i/fs-t1)/0.05):1,env=Math.min(1,s/0.005)*Math.exp(-s/2)*rel;
   let v=0;for(let h=0;h<amps.length;h++)v+=amps[h]*Math.sin(2*Math.PI*(h+1)*f*s+h);x[i]+=0.1*env*v;}}
 return buf;}
window.sheet={frame,halt,live:drawLive,demo:demoBuffer,rewrite,stopScore};
drawLive([]);
})();
