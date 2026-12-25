// Rider level engine: reads GPX/FIT rides, measures them and estimates a level.
// Shared by rider-level/ and profile/. Loaded as a classic script before the page's own.
const LV=['Beginner','Intermediate','Advanced','Expert'];
const WIN=100,SM=50,STOP=2,GAP=60,LIFT=2000,EBF=1300,MINW=5,PCT=75;
const CA=[[300,1],[550,2],[800,3],[1050,4]],CAE=[[600,1],[900,2],[1200,3],[1500,4]];
const DB=[[-6,-3,.5,[[12,1],[18,2],[24,3],[30,4]]],[-10,-6,1,[[10,1],[15,2],[21,3],[27,4]]],[-15,-10,1.5,[[8,1],[12,2],[17,3],[23,4]]],[-25,-15,2,[[6,1],[9,2],[13,3],[18,4]]],[-60,-25,2.5,[[4,1],[6,2],[9,3],[13,4]]]];

function hav(a,b,c,d){const r=6371000,R=Math.PI/180,p1=a*R,p2=c*R,dp=p2-p1,dl=(d-b)*R;const x=Math.sin(dp/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;return 2*r*Math.asin(Math.sqrt(x))}
function interp(x,xs,ys){if(x<=xs[0])return ys[0];for(let i=1;i<xs.length;i++)if(x<=xs[i])return ys[i-1]+(ys[i]-ys[i-1])*(x-xs[i-1])/(xs[i]-xs[i-1]);return ys[ys.length-1]}
function pct(a,p){const s=[...a].sort((x,y)=>x-y),k=(s.length-1)*p/100,f=Math.floor(k),c=Math.ceil(k);return s[f]+(s[c]-s[f])*(k-f)}
const score=(v,an)=>Math.min(4,Math.max(1,interp(v,an.map(a=>a[0]),an.map(a=>a[1]))));
const lname=s=>LV[Math.min(3,Math.max(0,Math.floor(s+1e-9)-1))];

function parseGPX(txt){
  const doc=new DOMParser().parseFromString(txt,'application/xml'),segs=[];
  for(const sg of doc.getElementsByTagNameNS('*','trkseg')){
    const pts=[];
    for(const p of sg.getElementsByTagNameNS('*','trkpt')){
      const t=p.getElementsByTagNameNS('*','time')[0],e=p.getElementsByTagNameNS('*','ele')[0];
      if(!t)continue;pts.push({t:Date.parse(t.textContent)/1000,lat:+p.getAttribute('lat'),lon:+p.getAttribute('lon'),ele:e?+e.textContent:null});
    }
    if(pts.length)segs.push(pts);
  }
  return segs;
}
function parseFIT(buf){
  const v=new DataView(buf),hs=v.getUint8(0),end=hs+v.getUint32(4,true),defs={},pts=[];let o=hs,last=0;
  const rd=(t,off,le,sz)=>{const b=t&31;
    if(b===0||b===2||b===10||b===13)return sz===1?v.getUint8(off):null;
    if(b===1)return v.getInt8(off);
    if(b===3)return v.getInt16(off,le);if(b===4||b===11)return v.getUint16(off,le);
    if(b===5)return v.getInt32(off,le);if(b===6||b===12)return v.getUint32(off,le);return null};
  while(o<end&&o<buf.byteLength){
    const h=v.getUint8(o++);
    if(h&0x80){const lt=(h>>5)&3,d=defs[lt];if(!d)break;const off=h&31;let ts=(last&~31)+off;if(off<(last&31))ts+=32;last=ts;o=readData(d,o,ts);continue}
    const lt=h&15;
    if(h&0x40){const le=v.getUint8(o+1)===0,gm=le?v.getUint16(o+2,true):v.getUint16(o+2,false),n=v.getUint8(o+4);o+=5;const f=[];
      for(let i=0;i<n;i++){f.push([v.getUint8(o),v.getUint8(o+1),v.getUint8(o+2)]);o+=3}
      let dev=0;if(h&0x20){const nd=v.getUint8(o++);for(let i=0;i<nd;i++){dev+=v.getUint8(o+1);o+=3}}
      defs[lt]={le,gm,f,dev};continue}
    const d=defs[lt];if(!d)break;o=readData(d,o,null);
  }
  function readData(d,o,cts){const r={};for(const[n,sz,t]of d.f){r[n]=rd(t,o,d.le,sz);o+=sz}o+=d.dev;
    if(r[253]!=null&&r[253]!==0xFFFFFFFF)last=r[253];
    if(d.gm===20){const ts=r[253]??cts,la=r[0],lo=r[1];let alt=r[78]!=null&&r[78]!==0xFFFFFFFF?r[78]:(r[2]!=null&&r[2]!==0xFFFF?r[2]:null);
      if(ts!=null&&la!=null&&lo!=null&&la!==0x7FFFFFFF&&lo!==0x7FFFFFFF)pts.push({t:ts+631065600,lat:la*180/2**31,lon:lo*180/2**31,ele:alt==null?null:alt/5-500})}
    return o}
  return pts.length?[pts]:[];
}
function windows(seg){
  if(seg.some(p=>p.ele==null))return[];
  const d=[0];for(let i=1;i<seg.length;i++)d.push(d[i-1]+hav(seg[i-1].lat,seg[i-1].lon,seg[i].lat,seg[i].lon));
  const L=d[d.length-1];if(L<WIN)return[];
  const g=[];for(let x=0;x<L;x+=5)g.push(x);
  const el=seg.map(p=>p.ele),tt=seg.map(p=>p.t-seg[0].t);
  const ip=(arr)=>{const out=[];let j=0;for(const x of g){while(j<d.length-2&&d[j+1]<x)j++;const span=d[j+1]-d[j]||1;out.push(arr[j]+(arr[j+1]-arr[j])*Math.min(1,Math.max(0,(x-d[j])/span)))}return out};
  const la=ip(seg.map(p=>p.lat)),lo=ip(seg.map(p=>p.lon)),e0=ip(el),tg=ip(tt),k=Math.max(1,SM/5|0),e=e0.map((_,i)=>{let s=0;for(let j=i-k;j<=i+k;j++)s+=e0[Math.min(e0.length-1,Math.max(0,j))];return s/(2*k+1)});
  const n=WIN/5,w=[];for(let i=0;i+n<g.length;i+=n){const dt=tg[i+n]-tg[i];if(dt>0)w.push({dist:g[i+n]-g[i],dz:e[i+n]-e[i],dt,e:e[i+n],e0:e[i],lat:la[i+n/2|0],lon:lo[i+n/2|0]})}
  return w;
}
function summarise(name,segs){
  const r={name,km:0,h:0,up:0,down:0,lift:0,w:[],prof:[]};let cd=0;
  for(const s of segs){let cur=[s[0]];const parts=[];for(let i=1;i<s.length;i++){if(s[i].t-s[i-1].t>GAP){parts.push(cur);cur=[]}cur.push(s[i])}parts.push(cur);
    for(const p of parts){if(p.length<3)continue;for(const w of windows(p)){const sp=3.6*w.dist/w.dt;if(!r.prof.length)r.prof.push({d:0,e:w.e0,g:0,sp:0});cd+=w.dist/1000;const pe={d:cd,e:w.e,g:100*w.dz/w.dist,sp,stop:sp<STOP,lift:w.dz>0&&3600*w.dz/w.dt>LIFT,lat:w.lat,lon:w.lon,len:w.dist};w.p=pe;r.prof.push(pe);if(sp<STOP)continue;const vam=3600*w.dz/w.dt;if(w.dz>0&&vam>LIFT){r.lift++;continue}
      w.g=100*w.dz/w.dist;w.sp=sp;w.vam=vam;r.w.push(w);r.km+=w.dist/1000;r.h+=w.dt/3600;if(w.dz>0)r.up+=w.dz;else r.down-=w.dz}}}
  return r;
}
function estimate(rs,eb,tr){
  const ALL=rs.flatMap(r=>r.w),why=[],warn=[];let climb=null,desc=null;
  const hasS=rs.every(r=>r.surf==='ok'||r.surf==='sample'),trailOnly=tr&&hasS,W=trailOnly?ALL.filter(w=>w.p.s==='trail'):ALL;
  if(trailOnly)why.push(`Trails only: ${(W.reduce((a,w)=>a+w.dist,0)/1000).toFixed(1)} km of trail are judged; asphalt and dirt roads are left out.`);
  else if(tr)warn.push(rs.some(r=>r.surf==='loading')?'Surface data is still loading, so for now everything counts, roads included.':'Surface type is unknown, so Trails only cannot apply and everything counts, roads included.');
  else why.push('All surfaces count: asphalt, dirt roads and trails.');
  const C=W.filter(w=>w.g>5);
  if(C.length>=MINW){const vam=pct(C.map(w=>w.vam),PCT),m=C.reduce((a,w)=>a+w.dz,0),s=score(vam,eb?CAE:CA);climb={vam,m,s,l:lname(s)};
    why.push(`Climbs at about ${Math.round(vam)} m/h vertical on grades over 5 % (${Math.round(m)} m of climbing analysed), which fits ${climb.l} fitness.`);
    if(!eb&&vam>EBF)warn.push('Climbing is unusually fast. If this rider was on an e-bike, tick E-bike.')}
  else warn.push('Not enough climbing over 5 % to judge fitness.');
  const DW=W;
  const bins=[];let ws=0,ss=0;
  for(const[lo,hi,wt,an]of DB){const sel=DW.filter(w=>w.g>=lo&&w.g<hi);const b={lo,hi,an,n:sel.length};
    if(sel.length>=MINW){b.v=pct(sel.map(w=>w.sp),PCT);b.s=score(b.v,an);const we=wt*Math.min(1,sel.length/20);ws+=we;ss+=we*b.s}bins.push(b)}
  if(ws>0){const s=ss/ws,steep=Math.min(0,...DW.map(w=>w.g)),top=bins.filter(b=>b.v!=null).reduce((a,b)=>b.lo<a.lo?b:a);desc={s,l:lname(s),steep};
    why.push(`Descends at ${top.v.toFixed(1)} km/h on ${-top.hi} to ${-top.lo} % downhill (steepest 100 m stretch ${Math.round(-steep)} %), which fits ${desc.l} descending.`);
    if(steep>-15)warn.push('No descents steeper than 15 % in these rides, so skill on steep trails is unproven.')}
  else warn.push('Not enough descending to judge skill.');
  let ov=null;const sc=[climb,desc].filter(Boolean).map(x=>x.s);
  if(sc.length){const s=Math.min(...sc);ov={s,l:lname(s)};if(climb&&desc&&Math.abs(climb.s-desc.s)>=1)why.push(`Overall is set by the weaker side (${climb.s<desc.s?'climbing':'descending'}), a full level below the other.`)}
  const lift=rs.reduce((a,r)=>a+r.lift,0);if(lift)warn.push(`${lift} stretches looked like a lift or shuttle and were left out.`);
  const km=rs.reduce((a,r)=>a+r.km,0),conf=km<15||rs.length<2?'low':km<60?'medium':'high';
  if(conf==='low')warn.push('Add more rides (at least 2, over 15 km in total) for a firmer estimate.');
  return{ov,climb,desc,bins,why,warn,conf,km};
}
const PAVED=/^(asphalt|concrete|paved|paving_stones|sett|chipseal|concrete:plates|concrete:lanes|metal)$/,UNP=/gravel|compacted|dirt|ground|unpaved|earth|grass|sand|mud|rock|pebble|woodchips|soil/;
function kind(t){const h=t.highway||'',su=t.surface||'';
  if(/^(path|footway|bridleway|steps)$/.test(h))return PAVED.test(su)?'road':'trail';
  if(h==='track')return PAVED.test(su)||(!su&&t.tracktype==='grade1')?'road':'dirt';
  if(h==='cycleway')return UNP.test(su)?'dirt':'road';
  if(t['mtb:scale']!=null)return 'trail';
  return UNP.test(su)?'dirt':'road'}
const EPS=['https://overpass-api.de/api/interpreter','https://overpass.private.coffee/api/interpreter','https://maps.mail.ru/osm/tools/overpass/api/interpreter','https://overpass.kumi.systems/api/interpreter'];
let surfErr=[];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function q1(u,q){const r=await fetch(u,{method:'POST',body:'data='+encodeURIComponent(q),headers:{'Content-Type':'application/x-www-form-urlencoded'}});const t=await r.text();
  if(!r.ok||t.trim()[0]!=='{'){const m=t.match(/<(?:remark|title|strong)[^>]*>([^<]{3,120})/i);throw new Error(`HTTP ${r.status}${m?' '+m[1].trim():''}`)}
  const j=JSON.parse(t);if(j.remark&&!j.elements.length)throw new Error(j.remark.slice(0,120));return j.elements}
async function overpass(pts,onp){
  // ask only for ways within 30 m of the track, in chunks, so each request stays small
  const C=50,chunks=[];for(let i=0;i<pts.length;i+=C-1)chunks.push(pts.slice(i,i+C));
  const out=new Map();surfErr=[];
  for(let c=0;c<chunks.length;c++){
    const q=`[out:json][timeout:60];way["highway"](around:30,${chunks[c].map(p=>p.lat.toFixed(6)+','+p.lon.toFixed(6)).join(',')});out tags geom;`;
    let ok=false;const errs=[];
    for(let a=0;a<2&&!ok;a++)for(const u of EPS){try{for(const w of await q1(u,q))out.set(w.id,w);ok=true;break}catch(e){errs.push(`${new URL(u).host}: ${e.message}`)}}
    if(!ok){surfErr=errs;throw new Error(errs.join('; '))}
    onp&&onp((c+1)/chunks.length);if(c<chunks.length-1)await sleep(300)}
  return[...out.values()]}
async function addSurface(r,onProgress){
  const P=r.prof.filter(p=>p.lat!=null);if(!P.length){r.surf='none';return}
  const S=P.filter((p,i)=>i%2===0||i===P.length-1);
  let ways;try{ways=await overpass(S,f=>{r.prog=f;onProgress&&onProgress(f)})}catch(e){r.surf='blocked';return}
  const c=Math.cos(P[0].lat*Math.PI/180),X=lon=>lon*111320*c,Y=lat=>lat*110540,MAXD=25;
  const W=ways.filter(w=>w.geometry&&w.tags).map(w=>{const pts=w.geometry.map(g=>[X(g.lon),Y(g.lat)]);return{t:w.tags,k:kind(w.tags),pts,x0:Math.min(...pts.map(q=>q[0]))-MAXD,x1:Math.max(...pts.map(q=>q[0]))+MAXD,y0:Math.min(...pts.map(q=>q[1]))-MAXD,y1:Math.max(...pts.map(q=>q[1]))+MAXD}});
  for(const p of P){const x=X(p.lon),y=Y(p.lat);let best=MAXD,bw=null;
    for(const w of W){if(x<w.x0||x>w.x1||y<w.y0||y>w.y1)continue;const q=w.pts;
      for(let i=1;i<q.length;i++){const ax=q[i-1][0],ay=q[i-1][1],dx=q[i][0]-ax,dy=q[i][1]-ay,L=dx*dx+dy*dy,u=L?Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/L)):0,d=Math.hypot(x-ax-u*dx,y-ay-u*dy);if(d<best){best=d;bw=w}}}
    p.s=bw?bw.k:'unknown';if(bw){p.hw=bw.t.highway;p.su=bw.t.surface||'';p.sc=bw.t['mtb:scale']||'';p.nm=bw.t.name||''}}
  r.surf='ok';
}
