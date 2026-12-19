import {useEffect,useMemo,useRef,useState} from 'react';
import {Search,Navigation,Check,Ban,SlidersHorizontal,MapPin,LocateFixed} from 'lucide-react';
import {Mode,Obstacle,Weights,Poi,LL} from '../lib/types';
import {POIS,DEPOT,VEHICLES} from '../lib/data';
import {MODES,evaluate,explain,makeAlts,hav} from '../lib/routing';
import {getTrafficAwareRoadRoutes,RoadRoute} from '../services';
import MapView from './MapView';
import {Btn,Card,Empty,ErrorBox,inputCls} from './ui';

interface SearchResult{
  name:string;
  lat:number;
  lon:number;
}

interface PhotonFeature{
  properties:{
    name?:string;
    city?:string;
    state?:string;
    country?:string;
  };
  geometry:{
    coordinates:[number,number];
  };
}

interface PhotonResponse{
  features?:PhotonFeature[];
}

export default function RoutePlanner({obstacles,fixedMode}:{obstacles:Obstacle[];fixedMode?:Mode}){

  const [mode,setMode]=useState<Mode>(fixedMode||'wheelchair');
  const [q,setQ]=useState('');
  const [dest,setDest]=useState<Poi>(POIS[1]);
  const [origin,setOrigin]=useState<LL>(DEPOT.pos);
  const [originLabel,setOriginLabel]=useState('Demo Depot');
  const [results,setResults]=useState<SearchResult[]>([]);
  const [roadRoutes,setRoadRoutes]=useState<RoadRoute[]>([]);
  const [routeSource,setRouteSource]=useState<'tomtom'|'osrm'>('osrm');
  const [trafficRouteNote,setTrafficRouteNote]=useState('');
  const [loading,setLoading]=useState(false);
  const [searching,setSearching]=useState(false);
  const [routeError,setRouteError]=useState('');
  const [searchError,setSearchError]=useState('');
  const [sel,setSel]=useState<string>();
  const [w,setW]=useState<Weights>(MODES[mode].weights);
  const [msg,setMsg]=useState('');
  const [tileErr,setTileErr]=useState(false);
  const [navigationActive,setNavigationActive]=useState(false);
  const [liveLocation,setLiveLocation]=useState<LL|null>(null);
  const [gpsNavigationError,setGpsNavigationError]=useState('');
  const watchId=useRef<number|null>(null);
const lastRerouteAt=useRef(0);
const lastSpokenStep=useRef('');
  const driving=mode==='logistics'||mode==='emergency';

  const changeMode=(m:Mode)=>{
    setMode(m);
    setW(MODES[m].weights);
    setSel(undefined);
    setMsg('');
  };

  const useGPS=()=>{
    if(!navigator.geolocation){
      setRouteError('GPS is not supported by this browser.');
      return;
    }

    setRouteError('Getting your current GPS location...');

    navigator.geolocation.getCurrentPosition(
      position=>{
        setOrigin([position.coords.latitude,position.coords.longitude]);
        setOriginLabel('My current GPS location');
        setSel(undefined);
        setRouteError('');
      },
      error=>{
        setRouteError(
          error.code===1?'Location permission denied. Allow location access in browser settings.':
          error.code===2?'GPS location unavailable.':
          'GPS request timed out. Try again.'
        );
      },
      {enableHighAccuracy:false,maximumAge:10000,timeout:60000}
    );
  };

  const startNavigation=()=>{
    if(!usingRealRoutes||!selectedRoute||selectedRoute.blocked)return;
    if(!navigator.geolocation){
      setGpsNavigationError('GPS is not supported by this browser.');
      return;
    }
    if(watchId.current!==null)return;

    setGpsNavigationError('');
    setNavigationActive(true);

    watchId.current=navigator.geolocation.watchPosition(
      position=>{
        setLiveLocation([position.coords.latitude,position.coords.longitude]);
        setGpsNavigationError('');
      },
      error=>{
        setGpsNavigationError(
          error.code===1?'Location permission denied.':
          error.code===2?'GPS location unavailable.':
          'GPS request timed out.'
        );
        if(watchId.current!==null)navigator.geolocation.clearWatch(watchId.current);
        watchId.current=null;
        setNavigationActive(false);
      },
      {enableHighAccuracy:false,maximumAge:10000,timeout:60000}
    );
  };


const stopNavigation=()=>{
  if(watchId.current!==null){
    navigator.geolocation.clearWatch(watchId.current);
  }

  watchId.current=null;
  setNavigationActive(false);
  setGpsNavigationError('');
  lastSpokenStep.current='';

  if('speechSynthesis' in window){
    window.speechSynthesis.cancel();
  }
};
  useEffect(()=>{
    return()=>{
      if(watchId.current!==null)navigator.geolocation.clearWatch(watchId.current);
    };
  },[]);

  const searchDestination=async()=>{
    if(!q.trim())return;

    setSearching(true);
    setSearchError('');
    setResults([]);

    try{
      const url=`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5`;
      const response=await fetch(url);

      if(!response.ok)throw new Error('Destination search service unavailable.');

      const data=await response.json() as PhotonResponse;

      const found:SearchResult[]=(data.features??[]).map(item=>({
        name:[
          item.properties.name,
          item.properties.city,
          item.properties.state,
          item.properties.country
        ].filter((value): value is string => Boolean(value)).filter((v,i,a)=>a.indexOf(v)===i).join(', '),
        lon:item.geometry.coordinates[0],
        lat:item.geometry.coordinates[1]
      }));

      if(!found.length)throw new Error('No matching destination found.');

      setResults(found);
    }catch(error){
      setSearchError(error instanceof Error?error.message:'Destination search failed.');
    }finally{
      setSearching(false);
    }
  };

  const selectDestination=(place:SearchResult)=>{
    setDest({
      id:`search-${place.lat}-${place.lon}`,
      name:place.name,
      kind:'hospital',
      pos:[place.lat,place.lon]
    });
    setResults([]);
    setSel(undefined);
    setMsg('');
    setRouteError('');
  };

  useEffect(()=>{
    let active=true;

    if(!driving){
      setRoadRoutes([]);
      setLoading(false);
      setRouteError('');
      setTrafficRouteNote('');
      return;
    }

    setLoading(true);
    setRouteError('');
    setRoadRoutes([]);

    getTrafficAwareRoadRoutes(origin,dest.pos)
      .then(result=>{
        if(active){
          setRoadRoutes(result.routes);
          setRouteSource(result.source);
          setTrafficRouteNote(result.message);
          setSel(undefined);
        }
      })
      .catch(error=>{
        if(active){
          setRouteError(error instanceof Error?error.message:'Road routing failed.');
        }
      })
      .finally(()=>{
        if(active)setLoading(false);
      });

    return()=>{active=false};
  },[origin,dest,driving]);

  const usingRealRoutes=driving&&roadRoutes.length>0;

  const ev=useMemo(
    ()=>evaluate(
      usingRealRoutes?roadRoutes:makeAlts(origin,dest.pos),
      mode,w,obstacles,
      usingRealRoutes
        ?Object.fromEntries(roadRoutes.map(route=>[route.id,route.durationMin]))
        :undefined
    ),
    [usingRealRoutes,roadRoutes,origin,dest,mode,w,obstacles]
  );

  const best=ev.find(e=>!e.blocked);
  const active=sel||best?.alt.id;
  const selectedRoute=ev.find(e=>e.alt.id===active);
const activeRoad=roadRoutes.find(r=>r.id===selectedRoute?.alt.id);

const currentPathIndex=liveLocation&&selectedRoute
  ?selectedRoute.alt.path.reduce((best,point,index)=>{
      return hav(liveLocation,point)<hav(liveLocation,selectedRoute.alt.path[best])
        ?index:best;
    },0)
  :0;

const nextStep=activeRoad?.steps.find(step=>{
  const stepIndex=selectedRoute?.alt.path.reduce((best,point,index)=>{
    return hav(step.location,point)<hav(step.location,selectedRoute.alt.path[best])
      ?index:best;
  },0)??0;

  return stepIndex>currentPathIndex+2;
});

const distanceToNextTurn=liveLocation&&nextStep
  ?hav(liveLocation,nextStep.location)*1000
  :null;
useEffect(()=>{
  if(!navigationActive||!nextStep||distanceToNextTurn===null)return;

  const stepKey=nextStep.instruction+'-'+nextStep.location.join(',');

  if(distanceToNextTurn<=200&&lastSpokenStep.current!==stepKey){
    lastSpokenStep.current=stepKey;

    if('speechSynthesis' in window){
      window.speechSynthesis.cancel();

      const speech=new SpeechSynthesisUtterance(
        `${nextStep.instruction} in ${Math.round(distanceToNextTurn)} metres`
      );

      speech.lang='en-IN';
      speech.rate=1;
      window.speechSynthesis.speak(speech);
    }
  }
},[navigationActive,nextStep,distanceToNextTurn]);
const remainingRouteKm=selectedRoute
  ?selectedRoute.alt.path.slice(currentPathIndex+1).reduce(
      (total,point,index,points)=>{
        const previous=index===0
          ?selectedRoute.alt.path[currentPathIndex]
          :points[index-1];
        return total+hav(previous,point);
      },
      liveLocation
        ?hav(liveLocation,selectedRoute.alt.path[currentPathIndex])
        :0
    )
  :0;

const remainingEtaMin=activeRoad&&selectedRoute
  ?activeRoad.distKm>0
    ?activeRoad.durationMin*(remainingRouteKm/activeRoad.distKm)
    :0
  :0;

 const distanceFromRouteKm=liveLocation&&selectedRoute
  ?Math.min(...selectedRoute.alt.path.slice(1).map((point,i)=>{
      const a=selectedRoute.alt.path[i];
      const b=point;
      const lat=(liveLocation[0]+a[0]+b[0])/3;
      const x=(p:LL)=>p[1]*111.32*Math.cos(lat*Math.PI/180);
      const y=(p:LL)=>p[0]*111.32;
      const px=x(liveLocation),py=y(liveLocation);
      const ax=x(a),ay=y(a),bx=x(b),by=y(b);
      const dx=bx-ax,dy=by-ay;
      const t=Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/(dx*dx+dy*dy||1)));
      return Math.hypot(px-(ax+t*dx),py-(ay+t*dy));
    }))
  :null;
  const offRoute=distanceFromRouteKm!==null&&distanceFromRouteKm>0.1;
useEffect(()=>{
  if(!navigationActive||!offRoute||!liveLocation||loading)return;

  const now=Date.now();
  if(now-lastRerouteAt.current<30000)return;

  lastRerouteAt.current=now;
  setOrigin(liveLocation);
  setOriginLabel('Updated GPS location');
  setSel(undefined);
  setMsg('Off-route detected. Recalculating route...');
},[navigationActive,offRoute,liveLocation,loading]);
  const why=useMemo(()=>explain(ev),[ev]);

  const matches=POIS.filter(
    p=>p.id!=='depot'&&p.name.toLowerCase().includes(q.toLowerCase())
  );

  return <div className="grid lg:grid-cols-5 gap-5">

    <div className="lg:col-span-2 space-y-4">

      {!fixedMode&&<Card>
        <div className="text-xs text-slate-400 mb-2">Travel mode</div>
        <div className="grid grid-cols-2 gap-2">
          {(Object.keys(MODES) as Mode[]).map(m=>
            <button key={m} onClick={()=>changeMode(m)}
              className={`rounded-xl px-3 py-2 text-sm border ${
                m===mode?'border-cyan-400 bg-cyan-400/15 text-cyan-200':'border-white/10 hover:border-cyan-400/40'
              }`}>
              {MODES[m].label}
            </button>
          )}
        </div>
      </Card>}

      <Card>
        <div className="font-semibold text-sm mb-3">Journey locations</div>

        <div className="text-xs text-slate-400 mb-2">Starting point</div>

        <div className="flex items-center gap-2 mb-3">
          <MapPin size={16} className="text-cyan-300"/>
          <span className="text-sm text-slate-200">{originLabel}</span>
        </div>

        <button onClick={useGPS}
          className="w-full rounded-xl border border-cyan-400/40 bg-cyan-400/10 text-cyan-200 px-3 py-2 text-sm flex items-center justify-center gap-2">
          <LocateFixed size={16}/> Use my current GPS location
        </button>

        <div className="text-xs text-slate-400 mt-4 mb-2">Destination</div>

        <div className="relative">
          <Search size={16} className="absolute left-3 top-3 text-slate-500"/>
          <input aria-label="Search destination"
            value={q}
            onChange={e=>setQ(e.target.value)}
            onKeyDown={e=>{if(e.key==='Enter')searchDestination()}}
            placeholder="Search city or destination..."
            className={inputCls+' pl-9'}/>
        </div>

        <button onClick={searchDestination} disabled={searching||!q.trim()}
          className="w-full mt-2 rounded-xl bg-cyan-400 text-slate-950 font-semibold px-3 py-2 text-sm disabled:opacity-50">
          {searching?'Searching...':'Search destination'}
        </button>

        {searchError&&<div className="text-xs text-rose-300 mt-2">{searchError}</div>}

        {results.length>0&&<div className="mt-3 space-y-1 max-h-40 overflow-auto">
          {results.map((place,i)=>
            <button key={i} onClick={()=>selectDestination(place)}
              className="w-full text-left rounded-lg px-3 py-2 text-sm hover:bg-cyan-400/10 border border-white/5">
              <MapPin size={13} className="inline mr-2 text-cyan-300"/>
              {place.name}
            </button>
          )}
        </div>}

        <div className="mt-3 text-xs text-slate-400">Selected destination</div>
        <div className="text-sm text-cyan-200 mt-1">{dest.name}</div>

        <div className="mt-3 text-xs text-slate-500">Or select an existing demo destination</div>
        <div className="mt-2 space-y-1">
          {matches.map(p=>
            <button key={p.id}
              onClick={()=>{setDest(p);setSel(undefined);setMsg('');setRouteError('')}}
              className={`w-full text-left rounded-lg px-3 py-2 text-sm ${
                dest.id===p.id?'bg-cyan-400/15 text-cyan-200':'hover:bg-white/5'
              }`}>
              {p.name}
            </button>
          )}
        </div>
      </Card>

      <Card>
        <div className="flex items-center gap-2 text-sm font-semibold mb-3">
          <SlidersHorizontal size={16}/>Route-scoring weights
        </div>

        {(Object.keys(w) as (keyof Weights)[]).map(k=>
          <label key={k} className="flex items-center gap-3 text-xs mb-2 capitalize">
            <span className="w-24">{k}</span>
            <input type="range" min={0} max={1} step={.05}
              value={w[k]}
              onChange={e=>setW({...w,[k]:+e.target.value})}
              className="flex-1 accent-cyan-400"/>
            <span className="w-8 text-right">{w[k].toFixed(2)}</span>
          </label>
        )}

        <Btn variant="ghost" className="mt-1 w-full"
          onClick={()=>setW(MODES[mode].weights)}>
          Reset to {MODES[mode].label} defaults
        </Btn>
      </Card>
    </div>

    <div className="lg:col-span-3 space-y-4">
{navigationActive&&activeRoad&&<Card>
  <div className="text-xs text-cyan-300 font-semibold mb-2">LIVE TURN-BY-TURN NAVIGATION</div>
  <div className="text-xl font-bold text-white">{nextStep?.instruction||'Continue on the current road'}</div>
  <div className="text-sm text-slate-300 mt-2">
    {distanceToNextTurn!==null
      ?`Next turn in ${Math.round(distanceToNextTurn)} metres`
      :'Waiting for GPS location...'}
  </div>
  <div className="grid grid-cols-2 gap-3 mt-4">
    <div className="rounded-xl bg-white/5 p-3">
      <div className="text-xs text-slate-400">Remaining distance</div>
      <div className="text-lg font-semibold">{remainingRouteKm.toFixed(1)} km</div>
    </div>
    <div className="rounded-xl bg-white/5 p-3">
      <div className="text-xs text-slate-400">Estimated time remaining</div>
      <div className="text-lg font-semibold">{Math.ceil(remainingEtaMin)} min</div>
    </div>
  </div>
</Card>}

      {tileErr&&<ErrorBox text="Map tiles failed to load (offline or blocked). Routes and markers still work."/>}

      {routeError&&<ErrorBox text={routeError}/>}

      {loading&&<div className="text-sm text-cyan-300">Finding real road routes...</div>}

      <MapView pois={POIS} obstacles={obstacles}
        vehicles={mode==='logistics'?VEHICLES:[]}
        routes={ev} selected={active}
        marker={dest.pos}
        userLocation={liveLocation}
        followUser={navigationActive}
        onTileError={()=>setTileErr(true)}
        className="h-72 sm:h-96"/>

      <div className="text-xs text-slate-400">
        {usingRealRoutes
          ?routeSource==='tomtom'
            ?'Live traffic-aware routes from TomTom.'
            :'Real road geometry from OSRM; travel times are not live traffic.'
          :driving
            ?'Demo routes shown until real road routing is available.'
            :'Demo routing mode. Pedestrian and wheelchair-specific road routing is not connected yet.'}
      </div>
      {trafficRouteNote&&usingRealRoutes&&<div className={`text-xs ${routeSource==='tomtom'?'text-emerald-300':'text-amber-300'}`}>{trafficRouteNote}</div>}

      <div className="grid sm:grid-cols-3 gap-3">
        {ev.map(e=>{
          const road=usingRealRoutes
            ?roadRoutes.find(r=>r.id===e.alt.id)
            :undefined;

          return <button key={e.alt.id}
            onClick={()=>setSel(e.alt.id)}
            className={`text-left rounded-2xl border p-4 transition ${
              e.alt.id===active
                ?'border-cyan-400 bg-cyan-400/10'
                :'border-white/10 bg-navy-900/60 hover:border-cyan-400/40'
            } ${e.blocked?'opacity-70':''}`}>

            <div className="flex justify-between items-start">
              <div className="font-semibold text-sm">{e.alt.name}</div>
              {e.alt.id===best?.alt.id
                ?<span className="text-[10px] bg-emerald-400/20 text-emerald-300 rounded-full px-2 py-0.5 flex items-center gap-1"><Check size={10}/>Recommended</span>
                :e.blocked&&<Ban size={14} className="text-rose-400"/>}
            </div>

            <div className="mt-2 text-xs space-y-1 text-slate-300">
              <div>Distance: {e.alt.distKm.toFixed(1)} km</div>
              <div>
                ETA: {road
                  ?`${Math.round(road.durationMin)} min${routeSource==='tomtom'?' (live traffic)':' (estimate)'}`
                  :Math.round(e.time)+' min (model)'}
              </div>
              <div>Obstacles near: {e.obstNear.length}</div>
              <div>Barriers: {e.barriers.length?e.barriers.map(b=>b.label).join('; '):'none recorded'}</div>
              <div>Restrictions: {e.restr.length?e.restr.map(r=>r.label).join('; '):'none applicable'}</div>
              <div className="text-slate-400">Score: {e.blocked?'excluded':e.cost.toFixed(2)}</div>
            </div>
          </button>
        })}
      </div>

      <Card>
        <div className="font-semibold text-sm mb-2">Why this recommendation?</div>
        <ul className="list-disc pl-5 text-sm space-y-1 text-slate-300">
          {why.map((t,i)=><li key={i}>{t}</li>)}
        </ul>

        <div className="mt-4 flex flex-wrap gap-2 items-center">
          {!navigationActive
            ?<Btn disabled={!usingRealRoutes||!selectedRoute||selectedRoute.blocked||loading}
                onClick={startNavigation}>
                <Navigation size={16}/>Start Navigation
              </Btn>
            :<Btn onClick={stopNavigation}>
                Stop Navigation
              </Btn>}
          {navigationActive&&<span className="text-xs text-cyan-300">Live GPS tracking active</span>}
          {offRoute&&navigationActive&&distanceFromRouteKm!==null&&<span className="text-xs text-rose-300">Off-route warning: you are approximately {Math.round(distanceFromRouteKm*1000)} m from the selected route.</span>}
          {gpsNavigationError&&<span className="text-xs text-rose-300">{gpsNavigationError}</span>}
          {msg&&<span className="text-xs text-violet-300">{msg}</span>}
        </div>
      </Card>
    </div>
  </div>;
}


