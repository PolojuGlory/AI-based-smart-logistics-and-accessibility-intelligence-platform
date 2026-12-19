import {Ev,LL,Mode,Obstacle,RouteAlt,Weights} from './types';
export const MODES:Record<Mode,{label:string;speed:number;delay:number;weights:Weights}>={
logistics:{label:'Logistics',speed:28,delay:2,weights:{distance:.3,time:.35,obstacles:.15,barriers:0,restrictions:.2}},
wheelchair:{label:'Wheelchair',speed:3.5,delay:1.5,weights:{distance:.1,time:.1,obstacles:.25,barriers:.45,restrictions:.1}},
pedestrian:{label:'Pedestrian',speed:4.5,delay:1,weights:{distance:.2,time:.3,obstacles:.2,barriers:.2,restrictions:.1}},
emergency:{label:'Emergency',speed:45,delay:1,weights:{distance:.1,time:.6,obstacles:.2,barriers:0,restrictions:.1}}};
const R=6371;const rad=(x:number)=>x*Math.PI/180;
export const hav=(a:LL,b:LL)=>{const dl=rad(b[0]-a[0]),dn=rad(b[1]-a[1]);const x=Math.sin(dl/2)**2+Math.cos(rad(a[0]))*Math.cos(rad(b[0]))*Math.sin(dn/2)**2;return 2*R*Math.asin(Math.sqrt(x))};
const dense=(p:LL[]):LL[]=>{const o:LL[]=[];for(let i=0;i<p.length-1;i++)for(let k=0;k<12;k++){const t=k/12;o.push([p[i][0]+(p[i+1][0]-p[i][0])*t,p[i][1]+(p[i+1][1]-p[i][1])*t])}o.push(p[p.length-1]);return o};
// DEMO route generator: offset polylines, NOT real road routing. Replace via RoutingProvider in services.ts.
export function makeAlts(o:LL,d:LL):RouteAlt[]{const dy=d[0]-o[0],dx=d[1]-o[1];const mid:LL=[(o[0]+d[0])/2,(o[1]+d[1])/2];
const T=[{n:'Direct arterial',k:0,b:[{label:'Kerb without ramp at junction',block:false}],r:[{label:'Heavy-vehicle ban 07:00–10:00',applies:['logistics'] as Mode[]}]},
{n:'Market side streets',k:.18,b:[{label:'Staircase footbridge',block:true},{label:'Broken pavement',block:false}],r:[]},
{n:'Ring-road bypass',k:-.25,b:[],r:[{label:'Narrow bridge, 3.5 t limit',applies:['logistics'] as Mode[]}]}];
return T.map((t,i)=>{const via:LL=[mid[0]-dx*t.k,mid[1]+dy*t.k];const path=dense([o,via,d]);let L=0;for(let j=1;j<path.length;j++)L+=hav(path[j-1],path[j]);
return{id:'r'+i,name:t.n,path,distKm:L*1.2,barriers:t.b,restrictions:t.r}})}
export function evaluate(alts:RouteAlt[],mode:Mode,w:Weights,obs:Obstacle[],routeTimes?:Record<string,number>):Ev[]{const m=MODES[mode];
const raw=alts.map(a=>{const near=obs.filter(ob=>a.path.some(p=>hav(p,ob.pos)<0.15));const sev=near.reduce((s,x)=>s+(x.severity==='critical'?4:x.severity==='high'?2:x.severity==='medium'?1:.5),0);
const bar=mode==='wheelchair'||mode==='pedestrian'?a.barriers:[];const res=a.restrictions.filter(r=>r.applies.includes(mode));
const time=routeTimes?.[a.id]??a.distKm/m.speed*60+sev*m.delay;const blk=mode==='wheelchair'?bar.find(b=>b.block):undefined;
return{alt:a,time,obstNear:near,sev,barriers:bar,restr:res,blocked:!!blk,reason:blk?`Contains a blocking barrier: ${blk.label}`:''}});
const mx=(f:(r:typeof raw[0])=>number)=>Math.max(1,...raw.map(f));const [md,mt,mo,mb,mr]=[mx(r=>r.alt.distKm),mx(r=>r.time),mx(r=>r.sev),mx(r=>r.barriers.length),mx(r=>r.restr.length)];
return raw.map(r=>({...r,cost:w.distance*r.alt.distKm/md+w.time*r.time/mt+w.obstacles*r.sev/mo+w.barriers*r.barriers.length/mb+w.restrictions*r.restr.length/mr}))
.sort((a,b)=>(+a.blocked-+b.blocked)||a.cost-b.cost)}
export function explain(ev:Ev[]):string[]{const ok=ev.filter(e=>!e.blocked);if(!ok.length)return['No alternative is suitable for this mode in the demo data — every route has a blocking barrier.'];
const b=ok[0],r=ok[1];const out=[`${b.alt.name} has the lowest weighted penalty (${b.cost.toFixed(2)}${r?` vs ${r.cost.toFixed(2)} for ${r.alt.name}`:''}).`];
if(r){const c=(n:number,u:string,x:string)=>{if(Math.abs(n)>=.05)out.push(`${n<0?'Lower':'Higher'} ${x} than ${r.alt.name} by ${Math.abs(n).toFixed(1)} ${u}.`)};
c(b.alt.distKm-r.alt.distKm,'km','distance');c(b.time-r.time,'min','estimated time');c(b.obstNear.length-r.obstNear.length,'','count of obstacles near path');
if(b.barriers.length!==r.barriers.length)out.push(`${b.barriers.length} accessibility barrier(s) vs ${r.barriers.length}.`);if(b.restr.length!==r.restr.length)out.push(`${b.restr.length} applicable restriction(s) vs ${r.restr.length}.`)}
ev.filter(e=>e.blocked).forEach(e=>out.push(`Excluded ${e.alt.name}: ${e.reason}.`));
out.push('Caveat: ranking uses demo geometry plus simulated/reported data. Accessibility is NOT verified unless an entry is labelled “verified”.');return out}
