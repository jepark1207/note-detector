// freq.js — the Frequencies card of the live tab. While recording, it shows the running average
// spectrum of the recording. When recording stops, frequencies can be removed three ways: drag across
// the graph, type a range, or pick a note from the list (the notes the sheet music found, each lined up
// with its peak in the spectrum). Each change filters the whole recording with stftEdit() from
// spectral.js (window → FFT → multiply by a mask → inverse FFT → overlap-add), redraws the spectrum and
// asks sheet.js to write the sheet music again from the filtered audio.
// Uses $, mk and ctx() from index.html; runs inside a function so its names don't clash with the page's.
(()=>{
const W=680,PL=52,PR=12,PW=W-PL-PR,T=46,B=200,H=224,FLO=40,FHI=5000,NS=8192;   // labels for the notes go above T
// How the cuts are made (stftEdit in spectral.js): frames long enough to remove the lowest note removed
// without touching its neighbours (noteFrame); with only bands, 4096 as on the Record & edit tab.
function cutOpts(){const lo=Math.min(...F.cuts.filter(c=>c.type==='note').map(c=>c.f0)),N=noteFrame(F.fs,lo);
 return {N,taper:F.fs/N,harmonics:10,cents:30,minHalf:2*F.fs/N};}
const F={x:null,y:null,fs:48000,cuts:[],specX:null,specY:null,ref:0,notes:[],live:null,player:null,sel:null,hair:null};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));

// Frequency axis: logarithmic from 40 Hz to 5 kHz, so every octave (and every note) gets the same width.
const fx=f=>PL+clamp(Math.log(f/FLO)/Math.log(FHI/FLO),0,1)*PW,xf=x=>FLO*Math.pow(FHI/FLO,clamp((x-PL)/PW,0,1));
const dbY=db=>T+clamp(-db,0,90)/90*(B-T);
const fmtHz=f=>f<1000?f.toFixed(f<100?1:0)+' Hz':(f/1000).toFixed(2)+' kHz';
const near=f=>{const m=Math.round(f2m(f)),c=Math.round((f2m(f)-m)*100);return nm(m)+(c?` ${c>0?'+':'−'}${Math.abs(c)}¢`:'');};

// ---------- drawing ----------
function path(avg,binHz){const k0=Math.max(1,Math.ceil(FLO/binHz)),k1=Math.min(avg.length-1,Math.floor(FHI/binHz));
 let d='',col=null,best=-Infinity;const put=()=>{d+=(d?'L':'M')+col.toFixed(1)+','+dbY(best).toFixed(1);};
 for(let k=k0;k<=k1;k++){const x=Math.round(fx(k*binHz)*2)/2,v=avg[k]-F.ref;if(x!==col){if(col!==null)put();col=x;best=v;}else if(v>best)best=v;}
 if(col!==null)put();return d;}
function draw(){const s=$('fSpec');s.textContent='';
 [0,-30,-60,-90].forEach(d=>{mk(s,'line',{x1:PL,x2:W-PR,y1:dbY(d),y2:dbY(d),style:'stroke:var(--line)'});mk(s,'text',{x:PL-6,y:dbY(d)+4,'text-anchor':'end'},d+' dB');});
 [50,100,200,500,1000,2000,5000].forEach(f=>mk(s,'text',{x:fx(f),y:B+16,'text-anchor':'middle'},f>=1000?f/1000+'k':String(f)));
 mk(s,'text',{x:PL-6,y:B+16,'text-anchor':'end'},'Hz');
 const spec=F.specX?F.specX.avg:F.live&&F.live.avg;
 if(!spec){mk(s,'text',{x:W/2,y:(T+B)/2,'text-anchor':'middle',class:'lb'},'Listening…');return;}
 const binHz=F.fs/NS;
 // Removed bands, as stftEdit removes them (each at least ±2 bins of its frame wide).
 const co=cutOpts();for(const c of F.cuts)for(const [lo,hi] of cutBands(c,F.fs,co)){if(hi<FLO||lo>FHI)continue;
  const a=fx(Math.max(lo,FLO)),b=fx(Math.min(hi,FHI));mk(s,'rect',{x:a,y:T,width:Math.max(1.5,b-a),height:B-T,style:'fill:var(--cut)',opacity:0.3});}
 mk(s,'path',{d:path(spec,binHz),fill:'none',style:'stroke:var(--mut)','stroke-width':1.25,'stroke-linejoin':'round'});
 if(F.cuts.length&&F.specY)mk(s,'path',{d:path(F.specY.avg,binHz),fill:'none',style:'stroke:var(--acc)','stroke-width':1.5,'stroke-linejoin':'round'});
 // The notes the sheet music found, named at their peaks. Labels that would overlap go up a row.
 let lastX=-1e9,row=0;
 for(const n of F.notes){const x=fx(n.f);row=x-lastX<24?(row+1)%3:0;lastX=x;const k=Math.round(n.f/binHz),yp=dbY(spec[k]-F.ref);
  const gone=F.cuts.some(c=>c.type==='note'&&c.m===n.m);
  mk(s,'line',{x1:x,x2:x,y1:15+row*12,y2:yp-3,style:'stroke:var(--line2)','stroke-dasharray':'2 2'});
  mk(s,'text',{x,y:12+row*12,'text-anchor':'middle',class:'lb',style:gone?'text-decoration:line-through;opacity:.5':''},nm(n.m));}
 F.sel=mk(s,'rect',{y:T,height:B-T,width:0,style:'fill:var(--cut)',opacity:0.25,visibility:'hidden'});
 F.hair=mk(s,'line',{y1:T,y2:B,style:'stroke:var(--fg2)','stroke-dasharray':'3 3',visibility:'hidden'});
 mk(s,'rect',{x:PL,y:T,width:PW,height:B-T,fill:'transparent',style:F.x?'cursor:crosshair':''});}

// ---------- while recording ----------
// Running average: the power spectrum of an 8192-sample Hann-windowed frame every 0.1 s of audio.
function begin(fs){stopPlay();Object.assign(F,{x:null,y:null,fs,cuts:[],specX:null,specY:null,notes:[],
 live:{pow:new Float64Array(NS/2+1),count:0,k:1,avg:null,w:hannWindow(NS),re:new Float64Array(NS),im:new Float64Array(NS)}});
 controls();draw();}
function progress(x,n){const L=F.live;if(!L)return;const hop=Math.round(0.1*F.fs);let added=0;
 for(;L.k*hop<=n;L.k++){const e=L.k*hop;if(e<NS)continue;
  for(let i=0;i<NS;i++){L.re[i]=x[e-NS+i]*L.w[i];L.im[i]=0;}fft(L.re,L.im);
  for(let k=0;k<=NS/2;k++)L.pow[k]+=L.re[k]*L.re[k]+L.im[k]*L.im[k];L.count++;added++;}
 if(!added||L.count%3)return;
 L.avg=L.pow.map(p=>10*Math.log10(p/L.count+1e-20));F.ref=Math.max(...L.avg);draw();}

// ---------- after recording ----------
// The notes in the dropdown are the ones the sheet music found. Each is lined up with the biggest
// spectrum peak within ±3% (half a semitone) of its pitch, and that peak is the f0 the filter removes,
// together with its harmonics, so it follows the instrument even if it is a little out of tune.
function load(x,fs,events){F.x=F.y=x;F.fs=fs;F.live=null;F.specX=F.specY=stftMagnitude(x,NS,NS/2);
 F.ref=-Infinity;for(const v of F.specX.avg)F.ref=Math.max(F.ref,v);
 const binHz=fs/NS;F.notes=[...new Set(events.map(e=>e.m))].sort((a,b)=>a-b)
  .map(m=>({m,f:strongestPeak(F.specX.avg,binHz,m2f(m)/1.03,m2f(m)*1.03)}));
 controls();draw();}
function addCut(c){F.cuts.push(c);changed();}
function changed(){stopPlay();controls();$('fBusy').textContent='Filtering…';
 setTimeout(()=>{F.y=F.cuts.length?stftEdit(F.x,F.fs,F.cuts,cutOpts()):F.x;F.specY=F.cuts.length?stftMagnitude(F.y,NS,NS/2):F.specX;
  $('fBusy').textContent='';draw();sheet.rewrite(F.y,F.fs);},20);}
function controls(){const ready=!!F.x;
 ['fLo','fHi','fAddBand','fNote','fAddNote','fPlay'].forEach(id=>$(id).disabled=!ready);
 $('fHint').textContent=ready?'Drag across the graph to remove those frequencies. Removing a note also removes its harmonics (2f₀, 3f₀, …).':'Stop recording to remove frequencies.';
 const sel=$('fNote');sel.textContent='';
 const left=F.notes.filter(n=>!F.cuts.some(c=>c.type==='note'&&c.m===n.m));
 for(const n of left){const o=document.createElement('option');o.value=n.m;o.textContent=`${nm(n.m)} · ${fmtHz(n.f)}`;sel.appendChild(o);}
 if(ready&&!left.length){const o=document.createElement('option');o.textContent=F.notes.length?'All notes removed':'No notes found';sel.appendChild(o);sel.disabled=$('fAddNote').disabled=true;}
 const list=$('fCuts');list.textContent='';
 F.cuts.forEach((c,i)=>{const b=document.createElement('button');b.className='chip';
  b.textContent=(c.type==='band'?`${fmtHz(c.lo)} – ${fmtHz(c.hi)}`:`Note ${nm(c.m)}`)+'  ×';
  b.setAttribute('aria-label',`Put back ${c.type==='band'?fmtHz(c.lo)+' to '+fmtHz(c.hi):'note '+nm(c.m)}`);b.title='Put it back';
  b.onclick=()=>{F.cuts.splice(i,1);changed();};list.appendChild(b);});
 $('fCutsRow').hidden=!F.cuts.length;$('fPlay').textContent=F.player?'■ Stop':F.cuts.length?'▶ Play filtered':'▶ Play recording';}

// ---------- playback ----------
function play(){stopPlay();const ac=ctx(),d=F.y,b=ac.createBuffer(1,d.length,F.fs);b.getChannelData(0).set(d);
 const node=ac.createBufferSource();node.buffer=b;node.connect(ac.destination);node.start();F.player=node;
 node.onended=()=>{if(F.player===node){F.player=null;controls();}};controls();}
function stopPlay(){const p=F.player;if(!p)return;F.player=null;p.onended=null;try{p.stop();}catch(e){}p.disconnect();controls();}

// ---------- input ----------
// Drag across the graph: remove that band. A press that barely moves does nothing.
function wire(){const svg=$('fSpec'),wrap=$('fSpecWrap'),tip=wrap.querySelector('.tip');let start=null;
 const pt=e=>{const r=svg.getBoundingClientRect();return {x:(e.clientX-r.left)/r.width*W,y:(e.clientY-r.top)/r.height*H};};
 const inside=p=>p.x>=PL&&p.x<=W-PR&&p.y>=T&&p.y<=B,vis=(el,on)=>el&&el.setAttribute('visibility',on?'visible':'hidden');
 svg.addEventListener('pointerdown',e=>{if(!F.x||e.button>0)return;const p=pt(e);if(!inside(p))return;start=p;svg.setPointerCapture(e.pointerId);e.preventDefault();});
 svg.addEventListener('pointermove',e=>{const spec=F.specX?F.specX.avg:F.live&&F.live.avg;if(!spec)return;const p=pt(e);
  if(!start&&!inside(p)){vis(F.hair,false);tip.hidden=true;return;}
  const x=clamp(p.x,PL,W-PR),f=xf(x);F.hair.setAttribute('x1',x);F.hair.setAttribute('x2',x);vis(F.hair,true);
  if(start){F.sel.setAttribute('x',Math.min(start.x,x));F.sel.setAttribute('width',Math.abs(x-start.x));vis(F.sel,true);}
  tip.hidden=false;tip.textContent='';const b=document.createElement('b'),sp=document.createElement('span');
  b.textContent=start?`${fmtHz(xf(Math.min(start.x,x)))} – ${fmtHz(xf(Math.max(start.x,x)))}`:fmtHz(f);sp.textContent=start?'release to remove':near(f);tip.append(b,sp);
  tip.style.left=clamp(x/W*100,12,88)+'%';tip.style.top=clamp(p.y,T,B)/H*100+'%';tip.classList.toggle('below',p.y<T+60);});
 svg.addEventListener('pointerup',e=>{if(!start)return;const a=start,x=clamp(pt(e).x,PL,W-PR);start=null;vis(F.sel,false);vis(F.hair,false);tip.hidden=true;
  if(Math.abs(x-a.x)>=4)addCut({type:'band',lo:xf(Math.min(a.x,x)),hi:xf(Math.max(a.x,x))});});
 svg.addEventListener('pointerleave',()=>{if(!start){vis(F.hair,false);tip.hidden=true;}});
 svg.addEventListener('pointercancel',()=>{start=null;vis(F.sel,false);vis(F.hair,false);tip.hidden=true;});
 $('fAddBand').onclick=()=>{const lo=+$('fLo').value,hi=+$('fHi').value;
  if(!($('fLo').value&&$('fHi').value)||!(lo>=0&&hi>lo&&hi<=F.fs/2)){$('fErr').textContent=`Enter two frequencies with 0 ≤ from < to ≤ ${fmtHz(F.fs/2)}.`;return;}
  $('fErr').textContent='';addCut({type:'band',lo,hi});};
 $('fAddNote').onclick=()=>{const m=+$('fNote').value,n=F.notes.find(x=>x.m===m);if(n)addCut({type:'note',m,f0:n.f});};
 $('fPlay').onclick=()=>F.player?stopPlay():play();}

wire();controls();draw();
window.freq={begin,progress,load,stopPlay};
})();
