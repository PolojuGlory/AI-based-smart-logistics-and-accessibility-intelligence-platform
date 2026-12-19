import {Obstacle,Alert,Poi,LL} from './types';
// ALL DATA BELOW IS DEMO DATA (coordinates approximate, around Vijayawada). Nothing here is live.
export const DEPOT:Poi={id:'depot',name:'Demo Depot (origin)',kind:'depot',pos:[16.5,80.655]};
export const POIS:Poi[]=[DEPOT,
{id:'h1',name:'Demo City Hospital A',kind:'hospital',pos:[16.519,80.621]},
{id:'h2',name:'Demo Community Hospital B',kind:'hospital',pos:[16.49,80.63]},
{id:'w1',name:'Demo Warehouse North',kind:'warehouse',pos:[16.54,80.67]},
{id:'w2',name:'Demo Warehouse East',kind:'warehouse',pos:[16.505,80.69]}];
export const VEHICLES:{id:string;name:string;pos:LL;status:string}[]=[
{id:'v1',name:'Van V-01',pos:[16.503,80.65],status:'En route (simulated position)'},
{id:'v2',name:'Truck T-07',pos:[16.53,80.665],status:'Idle (simulated position)'}];
export const OBSTACLES:Obstacle[]=[
{id:'o1',type:'Parked vehicle on footpath',pos:[16.5093,80.6382],label:'reported',note:'Citizen report (demo record)',severity:'medium',time:'09:12'},
{id:'o2',type:'Open drain / missing cover',pos:[16.513,80.63],label:'simulated',note:'Produced by the AI demo scenario, unverified',severity:'high',time:'09:40'},
{id:'o3',type:'Construction barrier',pos:[16.52,80.6625],label:'reported',note:'Reported lane closure (demo record)',severity:'medium',time:'08:05'},
{id:'o4',type:'Broken kerb ramp',pos:[16.495,80.642],label:'verified',note:'Demo record showing how a municipal-inspection-verified entry looks',severity:'high',time:'Yesterday'}];
export const ALERTS:Alert[]=[
{id:'a1',title:'Obstacle reported near Demo Depot corridor',severity:'warning',label:'reported',ack:false,time:'09:12'},
{id:'a2',title:'Simulated detection: open drain on Route A',severity:'critical',label:'simulated',ack:false,time:'09:40'},
{id:'a3',title:'Construction barrier reported on north approach',severity:'warning',label:'reported',ack:false,time:'08:05'},
{id:'a4',title:'Kerb ramp damage verified (demo record)',severity:'info',label:'verified',ack:true,time:'Yesterday'}];
export const SAMPLES=[
{id:'s1',name:'Bike on footpath',color:'#0e7490',det:{cls:'Obstruction: parked bicycle',box:[30,45,35,40]}},
{id:'s2',name:'Open manhole',color:'#6d28d9',det:{cls:'Hazard: open manhole',box:[40,55,28,30]}},
{id:'s3',name:'Construction barrier',color:'#b45309',det:{cls:'Obstruction: barrier',box:[15,35,65,45]}}];
export const sampleImg=(c:string,t:string)=>'data:image/svg+xml;utf8,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#0a1428"/><polygon points="0,400 640,400 460,170 180,170" fill="#1e293b"/><rect x="190" y="220" width="260" height="90" rx="10" fill="${c}" opacity=".85"/><text x="320" y="272" fill="#fff" font-size="22" text-anchor="middle" font-family="sans-serif">${t}</text><text x="12" y="388" fill="#64748b" font-size="13" font-family="sans-serif">Illustrative placeholder image</text></svg>`);
