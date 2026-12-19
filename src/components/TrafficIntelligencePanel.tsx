import { useEffect, useRef, useState } from 'react';
import { Activity, RefreshCw, Route } from 'lucide-react';
import { Alert, LL, Obstacle } from '../lib/types';
import { POIS, VEHICLES } from '../lib/data';
import { backendProvider, TrafficNearbyResponse, trafficProvider } from '../services';
import MapView from './MapView';
import { Btn, Card, Empty, ErrorBox } from './ui';

interface TrafficIntelligencePanelProps {
  location: LL | null;
  obstacles: Obstacle[];
  addAlert: (alert: Omit<Alert, 'id' | 'ack' | 'time'>) => void;
  onOpenRoutes: () => void;
}

export default function TrafficIntelligencePanel({
  location,
  obstacles,
  addAlert,
  onOpenRoutes,
}: TrafficIntelligencePanelProps) {
  const [trafficStatus, setTrafficStatus] = useState<{ available: boolean; message: string } | null>(null);
  const [data, setData] = useState<TrafficNearbyResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const addAlertRef = useRef(addAlert);
  const seenIncidentsRef = useRef(new Set<string>());
  const locationRef = useRef(location);

  locationRef.current = location;
  addAlertRef.current = addAlert;

  const refresh = async (position: LL | null = locationRef.current) => {
    if (!position) {
      setError('GPS location is required to request nearby traffic data.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const result = await trafficProvider.nearby(position);
      setData(result);
      for (const incident of result.incidents) {
        if (seenIncidentsRef.current.has(incident.id)) continue;
        seenIncidentsRef.current.add(incident.id);
        addAlertRef.current({
          title: `TomTom traffic incident: ${incident.description}`,
          severity: incident.delay_seconds !== null && incident.delay_seconds >= 600 ? 'critical' : 'warning',
          label: 'live',
        });
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Traffic data request failed.');
    } finally {
      setLoading(false);
    }
  };

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    let active = true;
    backendProvider.health()
      .then(health => {
        if (active) {
          setTrafficStatus({
            available: health.traffic.available,
            message: health.traffic.message || (health.traffic.available ? 'Traffic provider available.' : 'Live traffic provider is not configured.'),
          });
        }
      })
      .catch(caught => {
        if (active) {
          setTrafficStatus({ available: false, message: caught instanceof Error ? caught.message : 'Backend health is unavailable.' });
        }
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!trafficStatus?.available) return;
    void refreshRef.current(locationRef.current);
    const interval = window.setInterval(() => {
      void refreshRef.current(locationRef.current);
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [trafficStatus?.available]);

  const observation = data ? {
    location: [data.flow.location.lat, data.flow.location.lng] as LL,
    congestion: data.flow.congestion,
    currentSpeedKmh: data.flow.current_speed_kmh,
    freeFlowSpeedKmh: data.flow.free_flow_speed_kmh,
  } : null;

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 font-semibold"><Activity size={18} className="text-cyan-300" />Live traffic provider</div>
            <p className="text-xs text-slate-400 mt-1">TomTom flow speeds and incident reports. Requires a server-side API key and a current GPS fix.</p>
          </div>
          <div className="flex gap-2">
            <Btn variant="ghost" disabled={loading || !trafficStatus?.available} onClick={() => void refresh()}>
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />{loading ? 'Updating...' : 'Refresh traffic'}
            </Btn>
            <Btn variant="ghost" onClick={onOpenRoutes}><Route size={15} />Traffic-aware routes</Btn>
          </div>
        </div>
        {trafficStatus && !trafficStatus.available && <div className="text-sm text-amber-300 mt-3">{trafficStatus.message}</div>}
        {!location && <div className="text-xs text-slate-400 mt-3">Waiting for GPS. Traffic requests are not sent without a location.</div>}
        {error && <div className="mt-3"><ErrorBox text={error} /></div>}
        {data && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
            <div className="rounded-xl bg-white/5 p-3"><div className="text-xs text-slate-400">Provider</div><div className="font-semibold mt-1">{data.provider}</div></div>
            <div className="rounded-xl bg-white/5 p-3"><div className="text-xs text-slate-400">Current speed</div><div className="font-semibold mt-1">{data.flow.current_speed_kmh.toFixed(0)} km/h</div></div>
            <div className="rounded-xl bg-white/5 p-3"><div className="text-xs text-slate-400">Free-flow speed</div><div className="font-semibold mt-1">{data.flow.free_flow_speed_kmh.toFixed(0)} km/h</div></div>
            <div className="rounded-xl bg-white/5 p-3"><div className="text-xs text-slate-400">Congestion</div><div className="font-semibold capitalize mt-1">{data.flow.road_closed ? 'Road closed' : data.flow.congestion}</div></div>
          </div>
        )}
        {data && <div className="text-xs text-slate-500 mt-3">Updated {new Date(data.fetched_at).toLocaleString()} · TomTom confidence {data.flow.confidence === null ? 'unavailable' : `${(data.flow.confidence * 100).toFixed(0)}%`}</div>}
      </Card>

      {data && (
        <div className="grid lg:grid-cols-5 gap-4">
          <div className="lg:col-span-3">
            <MapView
              pois={POIS}
              obstacles={obstacles}
              vehicles={VEHICLES}
              userLocation={location}
              trafficEvents={data.incidents}
              trafficObservation={observation}
              layers={['pois', 'obstacles', 'vehicles', 'traffic']}
              className="h-80"
            />
          </div>
          <Card className="lg:col-span-2">
            <div className="font-semibold mb-3">Nearby traffic incidents</div>
            {data.incidents.length === 0
              ? <Empty text="TomTom returned no incidents in the requested area." />
              : <div className="space-y-3 max-h-80 overflow-y-auto">
                {data.incidents.map(incident => (
                  <div key={incident.id} className="border-b border-white/5 pb-3">
                    <div className="text-sm font-medium">{incident.description}</div>
                    <div className="text-xs text-slate-400 mt-1">
                      {incident.delay_seconds === null ? 'Delay unavailable' : `${Math.round(incident.delay_seconds / 60)} min delay`}
                      {incident.location ? ` · ${incident.location[0].toFixed(4)}, ${incident.location[1].toFixed(4)}` : ' · No mappable incident coordinate'}
                    </div>
                  </div>
                ))}
              </div>}
          </Card>
        </div>
      )}
    </div>
  );
}
