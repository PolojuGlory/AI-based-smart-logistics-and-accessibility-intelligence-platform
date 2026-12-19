import { useEffect, useRef, useState } from 'react';
import { Cpu, RefreshCw, Send } from 'lucide-react';
import { Alert, LL } from '../lib/types';
import { BackendHealth, backendProvider, sensorProvider } from '../services';
import { Btn, Card, ErrorBox } from './ui';

interface SensorStatusPanelProps {
  location: LL | null;
  addAlert: (alert: Omit<Alert, 'id' | 'ack' | 'time'>) => void;
}

export default function SensorStatusPanel({ location, addAlert }: SensorStatusPanelProps) {
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [eventMessage, setEventMessage] = useState('');
  const addAlertRef = useRef(addAlert);
  addAlertRef.current = addAlert;

  const refreshHealth = async () => {
    setLoading(true);
    setError('');
    try {
      setHealth(await backendProvider.health());
    } catch (caught) {
      setHealth(null);
      setError(caught instanceof Error ? caught.message : 'Backend health check failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshHealth();
  }, []);

  const sendDemoEvent = async () => {
    setSending(true);
    setError('');
    setEventMessage('');
    try {
      const result = await sensorProvider.sendDemoEvent({
        type: 'obstacle_detected',
        location: location ?? undefined,
        severity: 'informational',
      });
      setEventMessage(result.delivery);
      addAlertRef.current({
        title: `SIMULATED sensor event accepted (${result.event.type})`,
        severity: 'info',
        label: 'simulated',
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not submit sensor event.');
    } finally {
      setSending(false);
    }
  };

  const statusText = (available: boolean) => available ? 'Connected' : 'Unavailable';

  return (
    <Card>
      <div className="flex flex-wrap justify-between items-start gap-3">
        <div>
          <div className="flex items-center gap-2 font-semibold"><Cpu size={18} className="text-cyan-300" />Sensor and IoT connectivity</div>
          <p className="text-xs text-slate-400 mt-1">Backend/model status is checked from /health. No physical sensor gateway is connected in this project.</p>
        </div>
        <Btn variant="ghost" onClick={() => void refreshHealth()} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />Refresh status
        </Btn>
      </div>

      {error && <div className="mt-3"><ErrorBox text={error} /></div>}

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
        <div className="rounded-xl bg-white/5 p-3">
          <div className="text-xs text-slate-400">FastAPI backend</div>
          <div className={`font-semibold mt-1 ${health ? 'text-emerald-300' : 'text-amber-300'}`}>{health ? 'Connected' : 'Not connected'}</div>
        </div>
        <div className="rounded-xl bg-white/5 p-3">
          <div className="text-xs text-slate-400">General YOLO model</div>
          <div className={`font-semibold mt-1 ${health?.vision.available ? 'text-emerald-300' : 'text-amber-300'}`}>{health ? statusText(health.vision.available) : 'Unknown'}</div>
        </div>
        <div className="rounded-xl bg-white/5 p-3">
          <div className="text-xs text-slate-400">Road-damage ONNX</div>
          <div className={`font-semibold mt-1 ${health?.road_damage.available ? 'text-emerald-300' : 'text-amber-300'}`}>{health ? statusText(health.road_damage.available) : 'Unknown'}</div>
        </div>
        <div className="rounded-xl bg-white/5 p-3">
          <div className="text-xs text-slate-400">Ambulance detector</div>
          <div className="font-semibold mt-1 text-amber-300">{health?.ambulance_detection.available ? 'Connected' : health ? 'Unavailable' : 'Unknown'}</div>
        </div>
        <div className="rounded-xl bg-white/5 p-3">
          <div className="text-xs text-slate-400">Physical IoT sensors</div>
          <div className="font-semibold mt-1 text-slate-300">Not connected</div>
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-violet-400/30 bg-violet-500/5 p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium">Simulated incoming sensor event</div>
            <div className="text-xs text-slate-400 mt-1">Uses the existing POST /api/demo/events endpoint; the backend accepts but does not persist or broadcast it.</div>
            {eventMessage && <div className="text-xs text-violet-300 mt-1">{eventMessage}</div>}
          </div>
          <Btn variant="ghost" onClick={() => void sendDemoEvent()} disabled={sending || !sensorProvider.configured}>
            <Send size={14} />{sending ? 'Sending...' : 'Send demo event'}
          </Btn>
        </div>
        {location
          ? <div className="text-xs text-slate-500 mt-2">Current GPS will be attached: {location[0].toFixed(5)}, {location[1].toFixed(5)}</div>
          : <div className="text-xs text-amber-300 mt-2">GPS unavailable; demo event will have no location.</div>}
      </div>
    </Card>
  );
}
