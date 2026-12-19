
import {useEffect,useRef} from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {Ev,LL,Obstacle,Poi,TrafficSignalObservation} from '../lib/types';
import {TrafficIncident} from '../services';

const PC={hospital:'#f43f5e',warehouse:'#f59e0b',depot:'#22d3ee'};
const LCOL:Record<string,string>={simulated:'#a78bfa',reported:'#fbbf24',verified:'#34d399',live:'#22d3ee'};

interface P{
  pois:Poi[];
  obstacles:Obstacle[];
  vehicles?:{id:string;name:string;pos:LL}[];
  routes?:Ev[];
  selected?:string;
  layers?:string[];
  onClick?:(p:LL)=>void;
  onTileError?:()=>void;
  className?:string;
  marker?:LL|null;
  userLocation?:LL|null;
  followUser?:boolean;
  trafficEvents?:TrafficIncident[];
  trafficObservation?:{
    location:LL;
    congestion:string;
    currentSpeedKmh:number;
    freeFlowSpeedKmh:number;
  }|null;
  signalObservations?:TrafficSignalObservation[];
}

const ALL=['pois','obstacles','vehicles','routes','traffic','signals'];

export default function MapView({
  pois,obstacles,vehicles=[],routes=[],selected,layers=ALL,
  onClick,onTileError,className='h-96',marker,
  userLocation,followUser=false,trafficEvents=[],trafficObservation,signalObservations=[]
}:P){

  const el=useRef<HTMLDivElement>(null);
  const map=useRef<L.Map|null>(null);
  const grp=useRef<L.LayerGroup|null>(null);
  const ck=useRef(onClick);
  ck.current=onClick;
  const te=useRef(onTileError);
  te.current=onTileError;
  const fit=useRef('');

  useEffect(()=>{
    const m=L.map(el.current!).setView([16.515,80.645],13);
    const t=L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{
      attribution:'© OpenStreetMap contributors',
      maxZoom:19
    });

    t.on('tileerror',()=>te.current?.());
    t.addTo(m);
    grp.current=L.layerGroup().addTo(m);
    map.current=m;
    m.on('click',e=>ck.current?.([e.latlng.lat,e.latlng.lng]));

    return()=>{m.remove()};
  },[]);

  useEffect(()=>{
    const g=grp.current!;
    const has=(k:string)=>layers.includes(k);
    g.clearLayers();

    const dot=(p:LL,c:string,r:number,tip:string)=>
      L.circleMarker(p,{
        radius:r,
        color:'#fff',
        weight:1.5,
        fillColor:c,
        fillOpacity:.95
      }).bindTooltip(tip).addTo(g);

    if(has('routes'))routes.forEach(e=>{
      const sel=e.alt.id===selected;
      L.polyline(e.alt.path,{
        color:e.blocked?'#f43f5e':sel?'#22d3ee':'#64748b',
        weight:sel?6:3,
        opacity:sel?.95:.6,
        dashArray:e.blocked?'2 8':sel?undefined:'8 6'
      }).bindTooltip(e.alt.name+(e.blocked?' (not suitable)':'')).addTo(g);
    });

    if(has('pois'))pois.forEach(p=>
      dot(p.pos,PC[p.kind],9,`${p.name} (${p.kind}, demo location)`)
    );

    if(has('obstacles'))obstacles.forEach(o=>{
      const details=[
        `${o.type} — ${o.label.toUpperCase()}`,
        `Severity: ${o.severity}`,
        o.confidence!==undefined?`Confidence: ${(o.confidence*100).toFixed(1)}%`:null,
        `GPS: ${o.pos[0].toFixed(5)}, ${o.pos[1].toFixed(5)}`,
        o.reportStatus?`Report: ${o.reportStatus}`:null,
      ].filter((detail):detail is string=>detail!==null).join(' · ');
      dot(o.pos,LCOL[o.label],7,details);
    });

    if(has('traffic')&&trafficObservation){
      const color=trafficObservation.congestion==='heavy'
        ?'#f43f5e'
        :trafficObservation.congestion==='moderate'
          ?'#f59e0b'
          :'#34d399';
      dot(
        trafficObservation.location,
        color,
        11,
        `TomTom traffic: ${trafficObservation.congestion}, ${trafficObservation.currentSpeedKmh.toFixed(0)} km/h current / ${trafficObservation.freeFlowSpeedKmh.toFixed(0)} km/h free-flow`
      );
    }

    if(has('traffic'))trafficEvents.forEach(incident=>{
      if(!incident.location)return;
      dot(
        incident.location,
        '#fb7185',
        9,
        `TomTom incident: ${incident.description}${incident.delay_seconds!==null?` · ${Math.round(incident.delay_seconds/60)} min delay`:''}`
      );
    });

    if(has('signals'))signalObservations.forEach(signal=>{
      if(!signal.cameraLocation)return;
      const color=signal.state==='red'
        ?'#f43f5e'
        :signal.state==='yellow'
          ?'#f59e0b'
          :signal.state==='green'
            ?'#34d399'
            :'#94a3b8';
      dot(
        signal.cameraLocation,
        color,
        8,
        `Camera observation point: traffic-light state estimate ${signal.state.toUpperCase()}${signal.state==='unknown'?'':' ('+(signal.confidence*100).toFixed(0)+'% color dominance)'}. Observed ${new Date(signal.observedAt).toLocaleTimeString()}. Signal coordinates not resolved; estimate is unverified.`
      );
    });

    if(has('vehicles'))vehicles.forEach(v=>
      L.marker(v.pos,{
        icon:L.divIcon({
          className:'',
          html:'<div style="width:16px;height:16px;background:#3b82f6;border:2px solid #fff;border-radius:4px;transform:rotate(45deg)"></div>',
          iconSize:[16,16]
        })
      }).bindTooltip(v.name+' — SIMULATED position, not GPS').addTo(g)
    );

    if(marker)dot(marker,'#ec4899',8,'Selected location');

    if(userLocation){
      dot(userLocation,'#2563eb',10,'Your current GPS location');
      dot(userLocation,'#60a5fa',17,'GPS accuracy area');
      if(followUser){
        map.current?.setView(userLocation,16);
      }
    }

    const key=routes.map(r=>r.alt.id+r.alt.path.length).join()+selected+String(routes[0]?.alt.path[0]);

    if(routes.length&&fit.current!==key){
      fit.current=key;
      const s=routes.find(r=>r.alt.id===selected)||routes[0];
      map.current!.fitBounds(L.latLngBounds(s.alt.path),{padding:[40,40]});
    }

  },[pois,obstacles,vehicles,routes,selected,layers,marker,userLocation,followUser,trafficEvents,trafficObservation,signalObservations]);

  return <div ref={el} className={`dark-map rounded-2xl overflow-hidden border border-cyan-400/20 z-0 ${className}`}/>;
}
