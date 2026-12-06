// editor.js — the "Record & edit" section of index.html. Record or load a clip, look at its spectrum
// and spectrogram, choose frequencies to remove, then listen to the result and download it.
// The signal processing is in spectral.js (and fft() in dsp.js). This file uses $, mk and ctx() from
// the page script in index.html, and it runs inside a function so its own names don't clash with it.
(()=>{
const MAX_REC=20,MAX_FILE=30,W=680,PL=52,PR=12,PW=W-PL-PR;
const WV={H:92,T:6,B:70},SP={H:196,T:10,B:166},SG={H:226,T:8,B:196};   // plot boxes, in viewBox units
const S={x:null,y:null,removed:null,fs:44100,name:'',cuts:[],specX:null,specY:null,ref:0,sgRef:0,ms:0,
 tool:'band',method:'stft',sgShow:'edit',listen:'edit',pos:0,shown:false};
let player=null,rec=null,buffers={},pending=0,tapReady=null;

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const settings=()=>({N:+$('eN').value,taper:+$('eTaper').value,harmonics:+$('eHarm').value,cents:+$('eCents').value});
const dur=()=>S.x?S.x.length/S.fs:1;
const isLog=()=>$('eLog').checked;
const dispHop=()=>Math.max(256,Math.ceil(S.x.length/700));           // about 700 spectrogram frames
const fftSize=()=>{let P=1;while(P<2*S.x.length)P<<=1;return P;};      // as in fftEdit()

// Frequency axis: u = 0…1 across the plot, linear or logarithmic.
function fRange(){const nyq=S.fs/2,v=+$('eFmax').value;return [isLog()?40:0,v?Math.min(v,nyq):nyq];}
function fu(f){const [lo,hi]=fRange();return isLog()?Math.log(Math.max(f,lo)/lo)/Math.log(hi/lo):f/hi;}
function uf(u){const [lo,hi]=fRange();return isLog()?lo*Math.pow(hi/lo,u):u*hi;}
const fx=f=>PL+fu(f)*PW,xf=x=>uf(clamp((x-PL)/PW,0,1));
const tx=t=>PL+t/dur()*PW,xt=x=>clamp((x-PL)/PW,0,1)*dur();
const fyG=f=>SG.B-fu(f)*(SG.B-SG.T),yfG=y=>uf(clamp((SG.B-y)/(SG.B-SG.T),0,1));

const fmtHz=f=>f<1000?f.toFixed(f<100?1:0)+' Hz':(f/1000).toFixed(f<10000?2:1)+' kHz';
const fmtT=t=>t.toFixed(t<10?2:1)+' s';
const fmtDb=v=>v<-150?'−∞ dB':(v<-0.05?'−':'')+Math.abs(v).toFixed(1)+' dB';
function noteOf(f){if(!(f>20))return '';const m=f2m(f),r=Math.round(m),c=Math.round((m-r)*100);return nm(r)+(c?` ${c>0?'+':'−'}${Math.abs(c)}¢`:'');}
function fTicks(){const [lo,hi]=fRange();if(isLog())return [50,100,200,500,1000,2000,5000,10000,20000].filter(f=>f>=lo&&f<=hi);
 const st=hi<=2000?500:hi<=5000?1000:hi<=10000?2000:5000,out=[];for(let f=0;f<=hi+1e-9;f+=st)out.push(f);return out;}
const tickHz=f=>f>=1000?f/1000+'k':String(f);
function tTicks(){const d=dur(),st=d<=3?0.5:d<=8?1:d<=20?2:5,out=[];for(let t=0;t<=d+1e-9;t+=st)out.push(+t.toFixed(2));return out;}

// Spectrogram colours: one blue ramp from the card colour (quiet) to dark blue (loud); reversed in dark mode.
const dark=matchMedia('(prefers-color-scheme: dark)');
const RAMP={light:['#ffffff','#cce3fd','#84b9f3','#338ced','#1b64be','#0e3d7e'],dark:['#1d1d1b','#0e3d7e','#1757ac','#2370cd','#519ced','#b6d5f8']};
const ramp=()=>RAMP[dark.matches?'dark':'light'];
function lut(){const st=ramp().map(h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16))),L=new Uint8ClampedArray(768);
 for(let i=0;i<256;i++){const u=i/255*(st.length-1),j=Math.min(st.length-2,Math.floor(u)),f=u-j;for(let c=0;c<3;c++)L[i*3+c]=st[j][c]+(st[j+1][c]-st[j][c])*f;}return L;}

// ---------- analysis ----------
function analyseOriginal(){const o=settings();S.specX=stftMagnitude(S.x,o.N,dispHop());
 S.ref=-Infinity;for(const v of S.specX.avg)S.ref=Math.max(S.ref,v);
 S.sgRef=-Infinity;for(const v of S.specX.db)S.sgRef=Math.max(S.sgRef,v);}
function reprocess(){clearTimeout(pending);$('eBusy').textContent='Processing…';pending=setTimeout(compute,20);}
function compute(){if(!S.x)return;const o=settings(),t=performance.now(),resume=player&&S.listen!=='orig'?curPos():null;
 S.y=!S.cuts.length?S.x:S.method==='stft'?stftEdit(S.x,S.fs,S.cuts,o):fftEdit(S.x,S.fs,S.cuts,o);
 S.ms=performance.now()-t;
 S.removed=S.x.map((v,i)=>v-S.y[i]);
 S.specY=S.cuts.length?stftMagnitude(S.y,o.N,dispHop()):S.specX;
 buffers.edit=buffers.removed=null;
 drawAll();stats();$('eBusy').textContent='';
 if(resume!==null)play(resume);}
function stats(){if(!S.x||!S.cuts.length){$('eStat').textContent=S.x?'Nothing removed yet, so the edited clip is the same as the original.':'';return;}
 let ex=0,er=0;for(let i=0;i<S.x.length;i++){ex+=S.x[i]*S.x[i];er+=S.removed[i]*S.removed[i];}const r=er/(ex||1);
 $('eStat').textContent=`The removed part holds ${(100*r).toFixed(r<0.01?2:1)}% of the energy (${fmtDb(10*Math.log10(r+1e-30))} relative to the original). Computed in ${S.ms.toFixed(0)} ms.`;}

// ---------- cuts ----------
// Bands as the current method will remove them (narrow ones widened to ±2 bins).
function effBands(c){const o=settings(),binHz=S.fs/(S.method==='stft'?o.N:fftSize());return cutBands(c,S.fs,{...o,minHalf:2*binHz});}
function pushCut(c){S.cuts.push(c);renderCuts();reprocess();}
function addFromRange(fLo,fHi,t0,t1){const timed=t0!=null;let c;
 if(S.tool==='band')c={type:'band',lo:fLo,hi:fHi};
 else{const avg=timed?regionAverage(S.specX,S.fs,t0,t1):S.specX.avg;c={type:'note',f0:strongestPeak(avg,S.fs/S.specX.N,fLo,fHi)};}
 if(timed){c.t0=t0;c.t1=t1;}pushCut(c);}
// A click snaps to the biggest peak within ±4% (about ±70 cents) of where you clicked.
function addFromClick(f){const binHz=S.fs/S.specX.N,fp=strongestPeak(S.specX.avg,binHz,Math.min(f/1.04,f-2*binHz),Math.max(f*1.04,f+2*binHz));
 pushCut(S.tool==='band'?{type:'band',lo:fp*0.985,hi:fp*1.015}:{type:'note',f0:fp});}
function renderCuts(){const tb=$('eCuts');tb.textContent='';const fft=S.method==='fft';
 const cell=(tr,v)=>{const td=document.createElement('td');td.textContent=v;tr.appendChild(td);return td;};
 if(!S.cuts.length){const tr=document.createElement('tr');cell(tr,'Nothing removed yet.').colSpan=4;tr.style.color='var(--fg2)';tb.appendChild(tr);}
 S.cuts.forEach((c,i)=>{const tr=document.createElement('tr'),n=c.type==='note'?effBands(c).length:0;
  const what=c.type==='band'?'Band':`Note ${nm(Math.round(f2m(c.f0)))}`;
  cell(tr,what);
  cell(tr,c.type==='band'?`${fmtHz(c.lo)} – ${fmtHz(c.hi)}`:`${fmtHz(c.f0)} · ${n>1?`harmonics 1–${n}`:'fundamental only'}`);
  cell(tr,c.t0==null?'whole clip':`${fmtT(c.t0)} – ${fmtT(c.t1)}`+(fft?' (ignored: one FFT has no time axis)':''));
  const b=document.createElement('button');b.textContent='Restore';b.setAttribute('aria-label',`Restore ${what} (${i+1})`);
  b.onclick=()=>{S.cuts.splice(i,1);renderCuts();reprocess();};cell(tr,'').appendChild(b);tb.appendChild(tr);});
 $('eUndo').disabled=$('eClear').disabled=!S.cuts.length;}
function drawCutsOn(s,kind){const tp=+$('eTaper').value,[vlo,vhi]=fRange();
 S.cuts.forEach(c=>{const timed=c.t0!=null&&S.method==='stft';
  for(const [lo,hi] of effBands(c)){if(hi+tp<vlo||lo-tp>vhi)continue;
   if(kind==='spec'){const a=fx(Math.max(lo,vlo)),b=fx(Math.min(hi,vhi));
    if(tp>0){const a2=fx(Math.max(lo-tp,vlo)),b2=fx(Math.min(hi+tp,vhi));mk(s,'rect',{x:a2,y:SP.T,width:Math.max(0,b2-a2),height:SP.B-SP.T,style:'fill:var(--cut)',opacity:timed?0.05:0.1});}
    mk(s,'rect',{x:a,y:SP.T,width:Math.max(1,b-a),height:SP.B-SP.T,style:'fill:var(--cut)',opacity:timed?0.14:0.3});}
   else{const t0=timed?c.t0:0,t1=timed?c.t1:dur(),ya=fyG(Math.min(hi,vhi)),yb=fyG(Math.max(lo,vlo));
    mk(s,'rect',{x:tx(t0),y:ya,width:Math.max(1,tx(t1)-tx(t0)),height:Math.max(2,yb-ya),style:'fill:var(--cut)',opacity:0.3});}}});}

// ---------- drawing ----------
function drawAll(){drawWave();drawSpectrum();drawSpectrogram();updHead();}
function empty(s,box,msg){mk(s,'text',{x:W/2,y:(box.T+box.B)/2+4,'text-anchor':'middle',class:'lb'},msg);}
function hit(s,box){return mk(s,'rect',{x:PL,y:box.T,width:PW,height:box.B-box.T,fill:'transparent',style:'cursor:crosshair'});}

function drawWave(){const s=$('eWave');s.textContent='';const {T,B}=WV,mid=(T+B)/2;S.wHead=null;
 mk(s,'line',{x1:PL,x2:W-PR,y1:mid,y2:mid,style:'stroke:var(--line)'});
 if(!S.x)return empty(s,WV,'No audio yet');
 tTicks().forEach(t=>mk(s,'text',{x:tx(t),y:B+16,'text-anchor':'middle'},t+' s'));
 let peak=1e-9;for(const v of S.x)peak=Math.max(peak,Math.abs(v));
 const area=d=>{const C=PW,L=d.length,top=[],bot=[],Y=v=>(mid-v/peak*(mid-T)).toFixed(1);
  for(let c=0;c<C;c++){let a=Infinity,b=-Infinity;const i0=Math.floor(c*L/C),i1=Math.max(i0+1,Math.floor((c+1)*L/C));
   for(let i=i0;i<i1&&i<L;i++){const v=d[i];if(v<a)a=v;if(v>b)b=v;}const x=(PL+c+0.5).toFixed(1);top.push(x+','+Y(b));bot.push(x+','+Y(a));}
  return 'M'+top.join('L')+'L'+bot.reverse().join('L')+'Z';};
 mk(s,'path',{d:area(S.x),style:'fill:var(--line2)'});
 if(S.cuts.length)mk(s,'path',{d:area(S.y),style:'fill:var(--acc)',opacity:0.8});
 mk(s,'text',{x:PL-6,y:T+8,'text-anchor':'end'},'peak');
 S.wHead=mk(s,'line',{y1:T-4,y2:B+4,style:'stroke:var(--fg)','stroke-width':1.5});
 hit(s,WV).style.cursor='pointer';}

function specPath(avg,binHz,Y){const [lo,hi]=fRange(),k0=Math.max(1,Math.ceil(lo/binHz)),k1=Math.min(avg.length-1,Math.floor(hi/binHz));
 let d='',col=null,best=-Infinity;const put=()=>{d+=(d?'L':'M')+col.toFixed(1)+','+Y(best).toFixed(1);};
 for(let k=k0;k<=k1;k++){const x=Math.round(fx(k*binHz)*2)/2,v=avg[k]-S.ref;if(x!==col){if(col!==null)put();col=x;best=v;}else if(v>best)best=v;}
 if(col!==null)put();return d;}
const spY=db=>SP.T+clamp(-db,0,90)/90*(SP.B-SP.T);
function drawSpectrum(){const s=$('eSpec');s.textContent='';const {T,B}=SP;
 [0,-30,-60,-90].forEach(d=>{mk(s,'line',{x1:PL,x2:W-PR,y1:spY(d),y2:spY(d),style:'stroke:var(--line)'});mk(s,'text',{x:PL-6,y:spY(d)+4,'text-anchor':'end'},d+' dB');});
 fTicks().forEach(f=>mk(s,'text',{x:fx(f),y:B+16,'text-anchor':f===0?'start':'middle'},tickHz(f)));
 mk(s,'text',{x:PL-6,y:B+16,'text-anchor':'end'},'Hz');
 if(!S.x)return empty(s,SP,'Record or load a clip to see its spectrum');
 drawCutsOn(s,'spec');const binHz=S.fs/S.specX.N;
 mk(s,'path',{d:specPath(S.specX.avg,binHz,spY),fill:'none',style:'stroke:var(--mut)','stroke-width':1.25,'stroke-linejoin':'round'});
 if(S.cuts.length)mk(s,'path',{d:specPath(S.specY.avg,binHz,spY),fill:'none',style:'stroke:var(--acc)','stroke-width':1.5,'stroke-linejoin':'round'});
 S.spSel=mk(s,'rect',{y:T,height:B-T,width:0,style:'fill:var(--cut)',opacity:0.25,visibility:'hidden'});
 S.spHair=mk(s,'line',{y1:T,y2:B,style:'stroke:var(--fg2)','stroke-dasharray':'3 3',visibility:'hidden'});
 hit(s,SP);}

function drawSpectrogram(){const s=$('eSg'),cv=$('eSgCanvas'),g=cv.getContext('2d'),{T,B}=SG;s.textContent='';S.sgHead=S.sgHalo=null;
 Object.assign(cv.style,{left:PL/W*100+'%',top:T/SG.H*100+'%',width:PW/W*100+'%',height:(B-T)/SG.H*100+'%'});
 $('eScale').style.background=`linear-gradient(90deg,${ramp().join(',')})`;
 fTicks().forEach(f=>mk(s,'text',{x:PL-6,y:fyG(f)+4,'text-anchor':'end'},tickHz(f)));
 const spec=S.sgShow==='orig'||!S.cuts.length?S.specX:S.specY;
 if(!spec){g.clearRect(0,0,cv.width,cv.height);return empty(s,SG,'No audio yet');}
 tTicks().forEach(t=>mk(s,'text',{x:tx(t),y:B+16,'text-anchor':'middle'},t+' s'));
 const cw=cv.width=PW*2,ch=cv.height=(B-T)*2,img=g.createImageData(cw,ch),D=img.data,C=lut();
 const {db,frames:M,bins:nb,N,hop}=spec,binHz=S.fs/N,k0=new Int32Array(ch),k1=new Int32Array(ch),d=dur();
 for(let r=0;r<ch;r++){const fTop=uf(1-r/ch),fBot=uf(1-(r+1)/ch);let a=Math.ceil(fBot/binHz),b=Math.ceil(fTop/binHz)-1;
  if(b<a)a=b=Math.round((fBot+fTop)/2/binHz);k0[r]=clamp(a,0,nb-1);k1[r]=clamp(b,0,nb-1);}
 for(let c=0;c<cw;c++){const t=(c+0.5)/cw*d,base=clamp(Math.round((t*S.fs-N/2)/hop),0,M-1)*nb;
  for(let r=0;r<ch;r++){let v=-Infinity;for(let k=k0[r];k<=k1[r];k++)if(db[base+k]>v)v=db[base+k];
   const i=Math.round(clamp((v-S.sgRef+80)/80,0,1)*255)*3,p=(r*cw+c)*4;D[p]=C[i];D[p+1]=C[i+1];D[p+2]=C[i+2];D[p+3]=255;}}
 g.putImageData(img,0,0);
 mk(s,'rect',{x:PL,y:T,width:PW,height:B-T,style:'fill:none;stroke:var(--line)'});
 drawCutsOn(s,'sg');
 S.sgSel=mk(s,'rect',{style:'fill:var(--cut);stroke:var(--cut)','fill-opacity':0.2,visibility:'hidden'});
 S.sgHalo=mk(s,'line',{y1:T,y2:B,style:'stroke:var(--card)','stroke-width':3.5});
 S.sgHead=mk(s,'line',{y1:T,y2:B,style:'stroke:var(--fg)','stroke-width':1.5});
 hit(s,SG);}

// ---------- hover and selection ----------
function tip(wrap,p,box,lines){const el=wrap.querySelector('.tip');el.hidden=false;el.textContent='';
 const b=document.createElement('b');b.textContent=lines[0];const sp=document.createElement('span');sp.textContent=lines[1];el.append(b,sp);
 el.style.left=clamp(p.x/W*100,12,88)+'%';el.style.top=p.y/box.H*100+'%';el.classList.toggle('below',p.y<box.T+60);}
const hideTip=wrap=>{wrap.querySelector('.tip').hidden=true;};
const show=(el,on)=>el&&el.setAttribute('visibility',on?'visible':'hidden');
// Pointer handling shared by the three plots: a press that barely moves is a click, anything else a drag.
function interact(svg,box,h){let start=null;
 const pt=e=>{const r=svg.getBoundingClientRect();return {x:(e.clientX-r.left)/r.width*W,y:(e.clientY-r.top)/r.height*box.H};};
 const inside=p=>p.x>=PL&&p.x<=W-PR&&p.y>=box.T&&p.y<=box.B;
 svg.addEventListener('pointerdown',e=>{if(!S.x||e.button>0)return;const p=pt(e);if(!inside(p))return;start=p;svg.setPointerCapture(e.pointerId);e.preventDefault();});
 svg.addEventListener('pointermove',e=>{if(!S.x)return;const p=pt(e);if(!start&&!inside(p))return h.leave();h.move({x:clamp(p.x,PL,W-PR),y:clamp(p.y,box.T,box.B)},start);});
 svg.addEventListener('pointerup',e=>{if(!start)return;const p=pt(e),a=start;start=null;h.end&&h.end();
  if(Math.abs(p.x-a.x)<4&&Math.abs(p.y-a.y)<4)h.click(a);else h.select(a,{x:clamp(p.x,PL,W-PR),y:clamp(p.y,box.T,box.B)});});
 svg.addEventListener('pointerleave',()=>{if(!start)h.leave();});
 svg.addEventListener('pointercancel',()=>{start=null;h.end&&h.end();h.leave();});}

function wireCharts(){
 interact($('eWave'),WV,{move(){},leave(){},click(p){seek(xt(p.x));},select(a,p){seek(xt(p.x));}});
 const sw=$('eSpecWrap');interact($('eSpec'),SP,{
  move(p,a){const f=xf(p.x),k=Math.round(f/(S.fs/S.specX.N)),o=S.specX.avg[k]-S.ref,e=S.specY.avg[k]-S.ref;
   S.spHair.setAttribute('x1',p.x);S.spHair.setAttribute('x2',p.x);show(S.spHair,true);
   if(a){S.spSel.setAttribute('x',Math.min(a.x,p.x));S.spSel.setAttribute('width',Math.abs(p.x-a.x));show(S.spSel,true);}
   tip(sw,p,SP,[S.cuts.length&&Math.abs(e-o)>0.05?`${fmtDb(o)} → ${fmtDb(e)}`:fmtDb(o),`${fmtHz(f)} · ${noteOf(f)}`]);},
  leave(){show(S.spHair,false);hideTip(sw);},end(){show(S.spSel,false);},
  click(p){addFromClick(xf(p.x));},
  select(a,p){addFromRange(xf(Math.min(a.x,p.x)),xf(Math.max(a.x,p.x)));}});
 const gw=$('eSgWrap');interact($('eSg'),SG,{
  move(p,a){const spec=S.sgShow==='orig'||!S.cuts.length?S.specX:S.specY,t=xt(p.x),f=yfG(p.y);
   const m=clamp(Math.round((t*S.fs-spec.N/2)/spec.hop),0,spec.frames-1),k=clamp(Math.round(f/(S.fs/spec.N)),0,spec.bins-1);
   if(a){S.sgSel.setAttribute('x',Math.min(a.x,p.x));S.sgSel.setAttribute('y',Math.min(a.y,p.y));S.sgSel.setAttribute('width',Math.abs(p.x-a.x));S.sgSel.setAttribute('height',Math.abs(p.y-a.y));show(S.sgSel,true);}
   tip(gw,p,SG,[fmtDb(spec.db[m*spec.bins+k]-S.sgRef),`${fmtT(t)} · ${fmtHz(f)} · ${noteOf(f)}`]);},
  leave(){hideTip(gw);},end(){show(S.sgSel,false);},
  click(p){seek(xt(p.x));},
  select(a,p){let t0=xt(Math.min(a.x,p.x)),t1=xt(Math.max(a.x,p.x));if(t1-t0>=0.98*dur())t0=t1=null;
   addFromRange(yfG(Math.max(a.y,p.y)),yfG(Math.min(a.y,p.y)),t0,t1);}});}

// ---------- playback ----------
function bufferFor(k){if(!buffers[k]){const d=k==='orig'?S.x:k==='edit'?S.y:S.removed,b=ctx().createBuffer(1,d.length,S.fs),ch=b.getChannelData(0);
 for(let i=0;i<d.length;i++)ch[i]=d[i];buffers[k]=b;}return buffers[k];}
const curPos=()=>player?Math.min(dur(),player.off+(actx.currentTime-player.t0)):S.pos;
function play(from){stopPlay(true);const ac=ctx(),node=ac.createBufferSource();if(from>=dur()-0.02)from=0;
 node.buffer=bufferFor(S.listen);node.connect(ac.destination);node.start(0,from);player={node,t0:ac.currentTime,off:from};
 node.onended=()=>{if(player&&player.node===node){player=null;S.pos=0;$('ePlay').textContent='▶ Play';updHead();}};
 $('ePlay').textContent='■ Stop';requestAnimationFrame(tick);}
function stopPlay(restarting){if(!player)return;const p=player;S.pos=curPos();player=null;p.node.onended=null;
 try{p.node.stop();}catch(e){}p.node.disconnect();if(!restarting){$('ePlay').textContent='▶ Play';updHead();}}
function tick(){if(!player)return;updHead();requestAnimationFrame(tick);}
function seek(t){S.pos=clamp(t,0,dur());if(player)play(S.pos);else updHead();}
function updHead(){const t=curPos(),x=tx(t);for(const l of [S.wHead,S.sgHalo,S.sgHead])if(l){l.setAttribute('x1',x);l.setAttribute('x2',x);}
 $('ePos').textContent=S.x?`${t.toFixed(1)} / ${dur().toFixed(1)} s`:'';}
function download(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([encodeWav(S.y,S.fs)],{type:'audio/wav'}));
 a.download=(S.name||'clip').replace(/[^\w-]+/g,'-')+'-edited.wav';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),2000);}

// ---------- input: microphone, file, demo ----------
// Raw samples come from a tiny AudioWorklet that posts each 128-sample block (averaged to mono).
// Browsers without AudioWorklet fall back to the older ScriptProcessorNode.
const TAP="registerProcessor('capture-tap',class extends AudioWorkletProcessor{process(i){const c=i[0];if(c&&c.length){const o=new Float32Array(c[0].length);for(const ch of c)for(let k=0;k<o.length;k++)o[k]+=ch[k]/c.length;this.port.postMessage(o,[o.buffer]);}return true;}});";
async function tapNode(ac,onData){
 if(ac.audioWorklet&&typeof AudioWorkletNode!=='undefined'){try{
  tapReady=tapReady||ac.audioWorklet.addModule(URL.createObjectURL(new Blob([TAP],{type:'text/javascript'})));
  await tapReady;const n=new AudioWorkletNode(ac,'capture-tap');n.port.onmessage=e=>onData(e.data);return n;}catch(e){tapReady=null;}}
 const n=ac.createScriptProcessor(4096,1,1);n.onaudioprocess=e=>onData(e.inputBuffer.getChannelData(0).slice());return n;}
window.tapNode=tapNode;   // the live tab's sheet music recorder (sheet.js) uses it too
async function startRec(){$('eErr').textContent='';
 if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){$('eErr').textContent="This browser can't use the microphone from this page. Open it over HTTPS or from localhost.";return;}
 const ac=ctx();stopPlay();let stream;
 try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});}
 catch(e){$('eErr').textContent=e&&e.name==='NotAllowedError'?'Microphone access was blocked. Allow it in the browser’s site settings, then try again.':'Could not open the microphone ('+(e&&e.name||'error')+').';return;}
 const r={stream,chunks:[],n:0,peak:0,fs:ac.sampleRate,max:MAX_REC*ac.sampleRate};rec=r;
 r.src=ac.createMediaStreamSource(stream);r.sink=ac.createGain();r.sink.gain.value=0;r.sink.connect(ac.destination);
 r.node=await tapNode(ac,d=>{if(rec!==r)return;r.chunks.push(d);r.n+=d.length;let p=0;for(let i=0;i<d.length;i++)p=Math.max(p,Math.abs(d[i]));
  r.peak=Math.max(p,r.peak*0.95);if(r.n>=r.max)stopRec();});
 if(rec!==r)return;
 r.src.connect(r.node);r.node.connect(r.sink);
 $('eRec').textContent='■ Stop recording';$('eRecRow').hidden=false;recTick();}
function recTick(){if(!rec)return;$('eRecT').textContent=`${(rec.n/rec.fs).toFixed(1)} s of ${MAX_REC} s`;$('eRecLvl').style.width=Math.min(100,rec.peak*100)+'%';requestAnimationFrame(recTick);}
function stopRec(){const r=rec;if(!r)return;rec=null;r.stream.getTracks().forEach(t=>t.stop());
 for(const n of [r.src,r.node,r.sink])try{n&&n.disconnect();}catch(e){}
 if(r.node){if(r.node.port)r.node.port.onmessage=null;else r.node.onaudioprocess=null;}
 $('eRec').textContent='● Record';$('eRecRow').hidden=true;
 const x=new Float64Array(Math.min(r.n,r.max));let o=0;for(const c of r.chunks)for(let i=0;i<c.length&&o<x.length;i++)x[o++]=c[i];
 if(x.length<0.25*r.fs){$('eErr').textContent='That recording was too short. Record at least a second.';return;}
 setClip(x,r.fs,'Recording');}
async function openFile(f){$('eErr').textContent='';
 try{const b=await ctx().decodeAudioData(await f.arrayBuffer()),L=Math.min(b.length,MAX_FILE*b.sampleRate),x=new Float64Array(L);
  for(let c=0;c<b.numberOfChannels;c++){const d=b.getChannelData(c);for(let i=0;i<L;i++)x[i]+=d[i]/b.numberOfChannels;}
  setClip(x,b.sampleRate,f.name.replace(/\.[^.]+$/,''),b.length>L?`first ${MAX_FILE} s only`:'');}
 catch(e){$('eErr').textContent="That file couldn't be decoded. Try WAV or MP3.";}}
function setClip(x,fs,name,note){stopPlay();S.x=x;S.fs=fs;S.name=name;S.cuts=[];S.pos=0;buffers={};
 $('eInfo').textContent=`${name} · ${(x.length/fs).toFixed(1)} s · ${(fs/1000).toFixed(1)} kHz, mono`+(note?` · ${note}`:'');
 $('ePlay').disabled=$('eSave').disabled=false;analyseOriginal();renderCuts();updLabels();compute();}

// ---------- controls ----------
function seg(id,key,after){const g=$(id),bs=[...g.querySelectorAll('button')];
 bs.forEach(b=>b.onclick=()=>{S[key]=b.dataset.v;bs.forEach(o=>o.setAttribute('aria-pressed',o===b));after();});}
function updLabels(){const o=settings(),fs=S.fs;
 $('eTaperV').textContent=o.taper?o.taper+' Hz':'0 (brick wall)';
 $('eHarmV').textContent=o.harmonics>1?`1–${o.harmonics}`:'fundamental only';
 $('eCentsV').textContent=`±${o.cents} cents`;
 $('eNV').textContent=`Δf = ${(fs/o.N).toFixed(1)} Hz · frame ${(o.N/fs*1000).toFixed(0)} ms`;
 const P=S.x?fftSize():0;
 $('eMethodHint').textContent=S.method==='stft'
  ?`STFT: Hann-windowed frames of N = ${o.N} samples, hop N/4, rebuilt by weighted overlap-add. A cut is at least ±2 bins (±${(2*fs/o.N).toFixed(1)} Hz) wide, the width of the window's main lobe.`
  :`One FFT of the whole clip, zero-padded to P = ${P||'2L'} points: Δf = ${P?(fs/P).toFixed(3):'fs/P'} Hz, so cuts can be very narrow, but there is no time axis, so time ranges are ignored. N only sets the plots.`;
 $('eHint').textContent=S.tool==='band'
  ?'Band tool: drag across the spectrum to remove a range of frequencies, or click a peak to remove just that peak. Drag a box on the spectrogram to remove a range only during that time. Click the waveform or spectrogram to move the playhead.'
  :'Note tool: click a note’s lowest peak (its fundamental) in the spectrum to remove the note and its harmonics. Drag a box around a fundamental on the spectrogram to remove that note only during that time.';}
function init(){
 seg('eTool','tool',updLabels);
 seg('eMethod','method',()=>{updLabels();renderCuts();reprocess();});
 seg('eSgShow','sgShow',()=>{drawSpectrogram();updHead();});
 seg('eListen','listen',()=>{if(player)play(curPos());});
 ['eTaper','eHarm','eCents'].forEach(i=>$(i).addEventListener('input',()=>{updLabels();if(S.x){renderCuts();if(S.cuts.length)reprocess();}}));
 $('eN').onchange=()=>{updLabels();if(S.x){analyseOriginal();reprocess();}};
 $('eFmax').onchange=$('eLog').onchange=()=>{if(S.x){drawSpectrum();drawSpectrogram();updHead();}};
 dark.addEventListener('change',()=>{drawSpectrogram();updHead();});
 $('eRec').onclick=()=>rec?stopRec():startRec();
 $('eOpen').onclick=()=>$('eFile').click();
 $('eFile').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)openFile(f);};
 $('eDemo').onclick=()=>setClip(demoClip(44100),44100,'Demo clip');
 $('ePlay').onclick=()=>player?stopPlay():play(S.pos);
 $('eSave').onclick=download;
 for(let m=36;m<=96;m++){const o=document.createElement('option');o.value=m;o.textContent=`${nm(m)} · ${m2f(m).toFixed(1)} Hz`;if(m===64)o.selected=true;$('eNote').appendChild(o);}
 $('eAddBand').onclick=()=>{const lo=+$('eLo').value,hi=+$('eHi').value;
  if(!S.x||!($('eLo').value&&$('eHi').value)||!(lo>=0&&hi>lo&&hi<=S.fs/2)){$('eAddErr').textContent=`Enter two frequencies with 0 ≤ from < to ≤ ${fmtHz(S.fs/2)}.`;return;}
  $('eAddErr').textContent='';pushCut({type:'band',lo,hi});};
 $('eAddNote').onclick=()=>{if(S.x)pushCut({type:'note',f0:m2f(+$('eNote').value)});};
 $('eUndo').onclick=()=>{S.cuts.pop();renderCuts();reprocess();};
 $('eClear').onclick=()=>{S.cuts=[];renderCuts();reprocess();};
 wireCharts();updLabels();renderCuts();drawAll();}

init();
window.editorView={
 show(){if(!S.shown){S.shown=true;if(!S.x)setClip(demoClip(44100),44100,'Demo clip');}},
 hide(){stopPlay();stopRec();}};
})();
