import { useEffect, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, Camera, Car, Check, Download, Gauge, LayoutDashboard,
  MapPin, Menu, Play, Route, Settings, Siren, Truck, Upload, X,
} from 'lucide-react';
import MapView from '../components/MapView';
import LiveCameraMonitor from '../components/LiveCameraMonitor';
import RoutePlanner from '../components/RoutePlanner';
import TrafficSafetySimulation from '../components/TrafficSafetySimulation';
import TrafficIntelligencePanel from '../components/TrafficIntelligencePanel';
import SensorStatusPanel from '../components/SensorStatusPanel';
import { Btn, Card, Empty, ErrorBox, LabelBadge, Loading } from '../components/ui';
import { ALERTS, OBSTACLES, POIS, SAMPLES, sampleImg, VEHICLES } from '../lib/data';
import { Alert, LL, Obstacle, RoadDamageReportStatus, RoadDamageSeverity, TrafficSignalObservation } from '../lib/types';
import { isDuplicateRoadDamageReport } from '../lib/roadReports';
import { cvProvider, roadDamageProvider } from '../services';

type Tab = 'overview' | 'map' | 'routes' | 'detection' | 'alerts' | 'traffic' | 'sensors';
const ROAD_DAMAGE_HISTORY_KEY = 'accessiq.road-damage-history.v1';

function isRoadDamageRecord(value: unknown): value is Obstacle {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<Obstacle>;
  return typeof record.id === 'string'
    && typeof record.type === 'string'
    && Array.isArray(record.pos)
    && record.pos.length === 2
    && record.pos.every(coordinate => typeof coordinate === 'number' && Number.isFinite(coordinate))
    && ['simulated', 'reported', 'verified', 'live'].includes(record.label ?? '')
    && typeof record.note === 'string'
    && typeof record.time === 'string'
    && ['low', 'medium', 'high', 'critical'].includes(record.severity ?? '')
    && (record.confidence === undefined || (typeof record.confidence === 'number' && Number.isFinite(record.confidence)))
    && (record.reportStatus === undefined || ['new', 'reviewed', 'resolved'].includes(record.reportStatus));
}

function isRoadDamageObstacle(obstacle: Obstacle): boolean {
  const text = `${obstacle.type} ${obstacle.note}`.toLowerCase();
  return text.includes('pothole')
    || text.includes('crack')
    || text.includes('road damage')
    || text.includes('road-damage');
}

function loadRoadDamageHistory(): { records: Obstacle[]; error: string } {
  try {
    const saved = window.localStorage.getItem(ROAD_DAMAGE_HISTORY_KEY);
    if (!saved) return { records: [], error: '' };
    const parsed: unknown = JSON.parse(saved);
    if (!Array.isArray(parsed) || !parsed.every(isRoadDamageRecord)) {
      return { records: [], error: 'Saved road-damage history is invalid and was not loaded.' };
    }
    return { records: parsed.filter(isRoadDamageObstacle), error: '' };
  } catch {
    return { records: [], error: 'Browser storage is unavailable; road-damage history will not persist after this session.' };
  }
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function Detect({
  addObs,
  addAlert,
  location,
  history,
  onReportUpdate,
}: {
  addObs: (obstacle: Omit<Obstacle, 'id' | 'time'>) => boolean;
  addAlert: (alert: Omit<Alert, 'id' | 'ack' | 'time'>) => void;
  location: LL | null;
  history: Obstacle[];
  onReportUpdate: (id: string, update: Partial<Pick<Obstacle, 'severity' | 'reportStatus'>>) => void;
}) {
  const [selected, setSelected] = useState(SAMPLES[0]);
  const [state, setState] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [error, setError] = useState('');
  const [upload, setUpload] = useState<{ url: string; detections: { cls: string; box: number[]; confidence: number }[] } | null>(null);
  const [demoAdded, setDemoAdded] = useState(false);
  const [roadResult, setRoadResult] = useState<{ url: string; detections: { cls: string; box: number[]; confidence: number }[] } | null>(null);
  const [roadLoading, setRoadLoading] = useState(false);
  const [roadError, setRoadError] = useState('');
  const [roadLocation, setRoadLocation] = useState<LL | null>(null);
  const [roadAdded, setRoadAdded] = useState(false);
  const [roadReportNotice, setRoadReportNotice] = useState('');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'new' | 'reviewed' | 'resolved'>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | RoadDamageSeverity>('all');

  const runDemo = () => {
    setState('running');
    setDemoAdded(false);
    setUpload(null);
    window.setTimeout(() => setState('done'), 900);
  };

  const onFile = async (file?: File) => {
    if (!file) return;
    setState('running');
    setError('');
    setUpload(null);
    try {
      const detections = await cvProvider.detect(file);
      setUpload({ url: URL.createObjectURL(file), detections });
      setState('done');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Image detection failed.');
      setState('error');
    }
  };

  const onRoadFile = async (file?: File) => {
    if (!file) return;
    setRoadLoading(true);
    setRoadError('');
    setRoadResult(null);
    setRoadLocation(location);
    setRoadAdded(false);
    setRoadReportNotice('');

    if (!location) {
      if (!navigator.geolocation) {
        setRoadError('GPS is unavailable. Detection can continue, but the result cannot be mapped.');
      } else {
        navigator.geolocation.getCurrentPosition(
          position => setRoadLocation([position.coords.latitude, position.coords.longitude]),
          () => setRoadError('GPS location was unavailable at upload. Allow location access to map this report.'),
          { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
        );
      }
    }

    try {
      const result = await roadDamageProvider.detect(file);
      setRoadResult({ url: URL.createObjectURL(file), detections: result.detections });
    } catch (caught) {
      setRoadError(caught instanceof Error ? caught.message : 'Road damage detection failed.');
    } finally {
      setRoadLoading(false);
    }
  };

  const addRoadDetections = () => {
    if (!roadResult || !roadLocation || roadResult.detections.length === 0 || roadAdded) return;

    let added = 0;
    let duplicates = 0;
    roadResult.detections.forEach(detection => {
      const name = detection.cls.toLowerCase();
      const severity = name.includes('pothole') || name.includes('alligator') ? 'high' : 'medium';
      const created = addObs({
        type: detection.cls,
        pos: roadLocation,
        severity,
        label: 'live',
        note: `AI road damage detection. Confidence: ${(detection.confidence * 100).toFixed(1)}%. GPS captured at upload; image capture location is not verified.`,
        confidence: detection.confidence,
        model: 'road-damage-onnx',
        reportStatus: 'new',
      });
      if (created) {
        added += 1;
        addAlert({
          title: `AI detected ${detection.cls}`,
          severity: severity === 'high' ? 'critical' : 'warning',
          label: 'live',
        });
      } else {
        duplicates += 1;
      }
    });
    setRoadAdded(true);
    setRoadReportNotice(
      added
        ? `${added} report${added === 1 ? '' : 's'} added${duplicates ? `; ${duplicates} nearby duplicate${duplicates === 1 ? '' : 's'} skipped` : ''}.`
        : 'Matching unresolved road-damage reports already exist within 35 metres; no duplicate was added.'
    );
  };

  const [x, y, w, h] = selected.det.box;

  return (
    <div className="space-y-5">
      <div className="grid lg:grid-cols-5 gap-5">
        <div className="lg:col-span-3 space-y-3">
          <div className="rounded-xl border border-violet-400/40 bg-violet-500/10 text-violet-200 text-xs p-3">
            SIMULATED DEMO — sample images use predefined results. Uploaded images use the connected AI backend.
          </div>
          <div className="relative rounded-2xl overflow-hidden border border-cyan-400/20">
            <img src={upload ? upload.url : sampleImg(selected.color, selected.name)} alt={selected.name} className="w-full" />
            {state === 'done' && !upload && (
              <div className="absolute border-2 border-fuchsia-400" style={{ left: x + '%', top: y + '%', width: w + '%', height: h * 0.6 + '%' }}>
                <span className="absolute -top-5 left-0 text-[10px] bg-fuchsia-500 px-1 rounded">DEMO · {selected.det.cls}</span>
              </div>
            )}
            {state === 'running' && <div className="absolute inset-0 bg-navy-950/70"><Loading text="Analysing..." /></div>}
          </div>
          <div className="flex flex-wrap gap-2">
            {SAMPLES.map(sample => (
              <button key={sample.id} onClick={() => { setSelected(sample); setState('idle'); setUpload(null); }}
                className={`px-3 py-1.5 rounded-full text-xs border ${selected.id === sample.id ? 'border-cyan-400 bg-cyan-400/15' : 'border-white/10'}`}>
                {sample.name}
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-2 space-y-3">
          <Card>
            <div className="font-semibold mb-3">General object detection</div>
            <div className="flex gap-2 flex-wrap">
              <Btn onClick={runDemo} disabled={state === 'running'}><Play size={16} />Run demo detection</Btn>
              <label className="inline-flex items-center gap-2 rounded-xl border border-cyan-400/30 px-4 py-2.5 text-sm font-semibold text-cyan-200 cursor-pointer hover:bg-cyan-400/10">
                <Upload size={16} />Upload image
                <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={event => onFile(event.target.files?.[0])} />
              </label>
            </div>
          </Card>
          {state === 'error' && <ErrorBox text={error} />}
          {state === 'idle' && <Card><Empty text="No results yet. Run the demo detection." /></Card>}
          {state === 'done' && (
            <Card>
              <div className="flex items-center gap-2 mb-2">
                <LabelBadge l={upload ? 'live' : 'simulated'} />
                <span className="font-semibold text-sm">Detection result</span>
              </div>
              {upload ? (
                upload.detections.length
                  ? upload.detections.map((result, index) => <div key={index} className="text-sm">{result.cls} · confidence {(result.confidence * 100).toFixed(0)}%</div>)
                  : <Empty text="No objects detected" />
              ) : (
                <>
                  <div className="text-sm">{selected.det.cls}</div>
                  <div className="text-xs text-slate-400 mt-1">Confidence unavailable — simulated result.</div>
                  <Btn variant="ghost" disabled={demoAdded} className="mt-3" onClick={() => {
                    addObs({ type: selected.det.cls, pos: [16.5115 + Math.random() * 0.005, 80.64 + Math.random() * 0.005], label: 'simulated', severity: 'medium', note: 'From AI demo' });
                    addAlert({ title: `Simulated detection: ${selected.det.cls}`, severity: 'warning', label: 'simulated' });
                    setDemoAdded(true);
                  }}>
                    <Check size={16} />{demoAdded ? 'Added to map & alerts' : 'Add as simulated obstacle'}
                  </Btn>
                </>
              )}
            </Card>
          )}
        </div>
      </div>

      <Card>
        <div className="font-semibold text-lg mb-1">AI Road Damage Detection</div>
        <p className="text-xs text-slate-400 mb-4">Dedicated ONNX model for potholes and road cracks.</p>
        <div className="flex flex-wrap gap-3 items-center">
          <label className="inline-flex items-center gap-2 rounded-xl border border-violet-400/40 px-4 py-2.5 text-sm font-semibold text-violet-200 cursor-pointer hover:bg-violet-400/10">
            <Camera size={16} />Upload road image
            <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={roadLoading} onChange={event => onRoadFile(event.target.files?.[0])} />
          </label>
          {roadLoading && <span className="text-sm text-cyan-300">AI analysing road image...</span>}
        </div>
        {roadError && <div className="text-sm text-amber-300 mt-3">{roadError}</div>}
        {roadResult && (
          <div className="mt-4 space-y-3">
            <div className="relative rounded-xl overflow-hidden border border-white/10">
              <img src={roadResult.url} alt="Road damage analysis" className="w-full" />
              {roadResult.detections.map((detection, index) => (
                <div key={index} className="absolute border-2 border-rose-400" style={{ left: detection.box[0] + '%', top: detection.box[1] + '%', width: detection.box[2] + '%', height: detection.box[3] + '%' }}>
                  <span className="absolute -top-5 left-0 whitespace-nowrap bg-rose-500 text-white text-[10px] px-1 rounded">{detection.cls} · {(detection.confidence * 100).toFixed(0)}%</span>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold">{roadResult.detections.length} road damage detections</span>
              {roadLocation && <span className="text-xs text-slate-400">GPS: {roadLocation[0].toFixed(5)}, {roadLocation[1].toFixed(5)}</span>}
            </div>
            {roadResult.detections.length === 0 ? (
              <Empty text="No road damage detected in this image." />
            ) : (
              <>
                {roadResult.detections.map((detection, index) => (
                  <div key={index} className="text-sm flex justify-between gap-2 border-b border-white/5 py-2">
                    <span>{detection.cls}</span><span className="text-cyan-300">{(detection.confidence * 100).toFixed(1)}%</span>
                  </div>
                ))}
                <Btn onClick={addRoadDetections} disabled={!roadLocation || roadAdded}>
                  <MapPin size={16} />{roadAdded ? 'Report submitted' : 'Add GPS detections to map & alerts'}
                </Btn>
                {roadReportNotice && <span className="text-xs text-slate-300">{roadReportNotice}</span>}
                {!roadLocation && <p className="text-xs text-slate-400">GPS permission is needed before adding these detections to the map.</p>}
              </>
            )}
          </div>
        )}
      </Card>

      <Card>
        <div className="font-semibold text-lg mb-3">Road-damage report history</div>
        <p className="text-xs text-slate-400 mb-3">Stored in this browser only. Matching unresolved model reports within 35 metres are suppressed. Status changes do not imply municipal verification or repair.</p>
        <div className="flex flex-wrap gap-3 mb-3">
          <label className="text-xs text-slate-300 flex items-center gap-2">
            Status
            <select
              value={historyFilter}
              onChange={event => setHistoryFilter(event.target.value as typeof historyFilter)}
              className="rounded-lg bg-navy-950 border border-cyan-400/20 px-2 py-1"
            >
              <option value="all">All statuses</option>
              <option value="new">New</option>
              <option value="reviewed">Reviewed</option>
              <option value="resolved">Resolved</option>
            </select>
          </label>
          <label className="text-xs text-slate-300 flex items-center gap-2">
            Severity
            <select
              value={severityFilter}
              onChange={event => setSeverityFilter(event.target.value as typeof severityFilter)}
              className="rounded-lg bg-navy-950 border border-cyan-400/20 px-2 py-1"
            >
              <option value="all">All severities</option>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="critical">Critical</option>
            </select>
          </label>
        </div>
        {history.filter(report =>
          (historyFilter === 'all' || (report.reportStatus ?? 'new') === historyFilter)
          && (severityFilter === 'all' || report.severity === severityFilter)
        ).length === 0
          ? <Empty text="No GPS-tagged road-damage reports yet." />
          : <div className="space-y-3">
            {[...history].filter(report =>
              (historyFilter === 'all' || (report.reportStatus ?? 'new') === historyFilter)
              && (severityFilter === 'all' || report.severity === severityFilter)
            ).reverse().map(report => (
              <div key={report.id} className="rounded-xl border border-white/10 p-3">
                <div className="flex flex-wrap justify-between gap-2">
                  <div className="font-medium text-sm">{report.type}</div>
                  <LabelBadge l={report.label} />
                </div>
                <div className="text-xs text-slate-400 mt-1">
                  Confidence {report.confidence === undefined ? 'unavailable' : `${(report.confidence * 100).toFixed(1)}%`}
                  {' · '}GPS {report.pos[0].toFixed(5)}, {report.pos[1].toFixed(5)}
                  {' · '}{report.time}
                </div>
                <div className="text-xs text-slate-500 mt-1">{report.note}</div>
                <label className="text-xs text-slate-300 flex items-center gap-2 mt-3">
                  Report status
                  <select
                    aria-label={`Report status for ${report.type}`}
                    value={report.reportStatus ?? 'new'}
                    onChange={event => onReportUpdate(report.id, { reportStatus: event.target.value as RoadDamageReportStatus })}
                    className="rounded-lg bg-navy-950 border border-cyan-400/20 px-2 py-1"
                  >
                    <option value="new">New</option>
                    <option value="reviewed">Reviewed</option>
                    <option value="resolved">Resolved</option>
                  </select>
                </label>
                <label className="text-xs text-slate-300 flex items-center gap-2 mt-2">
                  Triage severity
                  <select
                    aria-label={`Triage severity for ${report.type}`}
                    value={report.severity}
                    onChange={event => onReportUpdate(report.id, { severity: event.target.value as RoadDamageSeverity })}
                    className="rounded-lg bg-navy-950 border border-cyan-400/20 px-2 py-1"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                  <span className="text-slate-500">Manual triage; not model-verified severity</span>
                </label>
              </div>
            ))}
          </div>}
      </Card>
    </div>
  );
}

export default function Dashboard() {
  const [storedHistory] = useState(loadRoadDamageHistory);
  const [tab, setTab] = useState<Tab>('overview');
  const [menu, setMenu] = useState(false);
  const [obstacles, setObstacles] = useState<Obstacle[]>(() => [
    ...OBSTACLES,
    ...storedHistory.records.filter(record => !OBSTACLES.some(obstacle => obstacle.id === record.id)),
  ]);
  const obstaclesRef = useRef(obstacles);
  obstaclesRef.current = obstacles;
  const [storageError, setStorageError] = useState(storedHistory.error);
  const [alerts, setAlerts] = useState<Alert[]>(ALERTS);
  const [gps, setGps] = useState<LL | null>(null);
  const [gpsError, setGpsError] = useState('');
  const [gpsTracking, setGpsTracking] = useState(false);
  const [signalObservations, setSignalObservations] = useState<TrafficSignalObservation[]>([]);
  const [reportError, setReportError] = useState('');
  const [csvReportError, setCsvReportError] = useState('');
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | 'unsupported'>(
    () => typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  );
  const [notificationError, setNotificationError] = useState('');
  const alertDeduplication = useRef(new Map<string, number>());
  const notifiedCriticalAlerts = useRef(new Set(ALERTS.map(alert => alert.id)));

  useEffect(() => {
    try {
      window.localStorage.setItem(
        ROAD_DAMAGE_HISTORY_KEY,
        JSON.stringify(obstacles.filter(isRoadDamageObstacle))
      );
    } catch {
      setStorageError('Browser storage is unavailable; road-damage history will not persist after this session.');
    }
  }, [obstacles]);

  useEffect(() => {
    if (!navigator.geolocation) {
      setGpsError('GPS is not supported by this browser.');
      return;
    }
    setGpsTracking(true);
    const watchId = navigator.geolocation.watchPosition(
      position => {
        setGps([position.coords.latitude, position.coords.longitude]);
        setGpsError('');
      },
      error => {
        setGpsError(error.code === 1 ? 'Location permission denied.' : 'GPS location unavailable.');
        setGpsTracking(false);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  const addObstacle = (obstacle: Omit<Obstacle, 'id' | 'time'>): boolean => {
    if (isDuplicateRoadDamageReport(obstaclesRef.current, obstacle)) return false;

    const updated = [
      ...obstaclesRef.current,
      {
        ...obstacle,
        id: makeId('obstacle'),
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ];
    obstaclesRef.current = updated;
    setObstacles(updated);
    return true;
  };

  const addAlert = (alert: Omit<Alert, 'id' | 'ack' | 'time'>) => {
    const now = Date.now();
    const previous = alertDeduplication.current.get(alert.title);
    if (previous !== undefined && now - previous < 30_000) return;
    alertDeduplication.current.set(alert.title, now);
    if (alertDeduplication.current.size > 500) {
      const oldest = alertDeduplication.current.keys().next().value;
      if (oldest) alertDeduplication.current.delete(oldest);
    }
    setAlerts(current => [{ ...alert, id: makeId('alert'), ack: false, time: new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }, ...current]);
  };

  const updateRoadReport = (id: string, update: Partial<Pick<Obstacle, 'severity' | 'reportStatus'>>) => {
    const updated = obstaclesRef.current.map(obstacle => obstacle.id === id ? { ...obstacle, ...update } : obstacle);
    obstaclesRef.current = updated;
    setObstacles(updated);
  };

  const requestBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') {
      setNotificationPermission('unsupported');
      setNotificationError('Browser notifications are not supported here.');
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      setNotificationPermission(permission);
      setNotificationError(permission === 'denied' ? 'Notifications are blocked in browser settings.' : '');
      if (permission === 'granted') {
        alerts.forEach(alert => notifiedCriticalAlerts.current.add(alert.id));
      }
    } catch (caught) {
      setNotificationError(caught instanceof Error ? caught.message : 'Could not request notification permission.');
    }
  };

  useEffect(() => {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    for (const alert of alerts) {
      if (alert.severity !== 'critical' || alert.ack || notifiedCriticalAlerts.current.has(alert.id)) continue;
      notifiedCriticalAlerts.current.add(alert.id);
      try {
        const notice = new Notification('AccessIQ critical alert', { body: alert.title, tag: alert.id });
        notice.onclick = () => {
          window.focus();
          setTab('alerts');
          notice.close();
        };
      } catch (caught) {
        setNotificationError(caught instanceof Error ? caught.message : 'Could not display a browser notification.');
      }
    }
  }, [alerts]);

  const downloadReport = () => {
    try {
      const report = {
        generated_at: new Date().toISOString(),
        note: 'Dashboard snapshot. GPS locations and alert records are local to this browser.',
        summary: {
          obstacles: obstacles.length,
          road_damage_reports: obstacles.filter(isRoadDamageObstacle).length,
          unresolved_alerts: alerts.filter(alert => !alert.ack).length,
          gps_available: gps !== null,
        },
        road_damage_reports: obstacles.filter(isRoadDamageObstacle),
        alerts,
        obstacles,
      };

      const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `accessiq-report-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setReportError('');
    } catch (caught) {
      setReportError(caught instanceof Error ? caught.message : 'Could not create the dashboard report.');
    }
  };

  const downloadCsvReport = () => {
    try {
      const cell = (value: string | number | undefined) => {
        let text = String(value ?? '');
        if (typeof value === 'string' && /^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
        return `"${text.replace(/"/g, '""')}"`;
      };
      const rows = [
        ['id', 'type', 'latitude', 'longitude', 'severity', 'source', 'confidence', 'status', 'reported_at', 'notes'],
        ...obstacles.filter(isRoadDamageObstacle).map(report => [
          report.id,
          report.type,
          report.pos[0],
          report.pos[1],
          report.severity,
          report.label,
          report.confidence === undefined ? '' : report.confidence,
          report.reportStatus ?? 'new',
          report.time,
          report.note,
        ]),
      ];
      const csv = `\uFEFF${rows.map(row => row.map(cell).join(',')).join('\r\n')}`;
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `accessiq-road-reports-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setCsvReportError('');
    } catch (caught) {
      setCsvReportError(caught instanceof Error ? caught.message : 'Could not create the CSV report.');
    }
  };

  const tabs: { id: Tab; label: string; icon: typeof LayoutDashboard }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'map', label: 'Map', icon: MapPin },
    { id: 'routes', label: 'Routes', icon: Route },
    { id: 'detection', label: 'AI Detection', icon: Camera },
    { id: 'alerts', label: 'Alerts', icon: AlertTriangle },
    { id: 'traffic', label: 'Traffic', icon: Activity },
    { id: 'sensors', label: 'Sensors & Analytics', icon: Gauge },
  ];

  return (
    <div className="min-h-screen grid-bg">
      <header className="sticky top-0 z-[1000] border-b border-cyan-400/10 bg-navy-950/90 backdrop-blur">
        <div className="max-w-7xl mx-auto h-16 px-4 flex items-center justify-between">
          <button onClick={() => location.hash = '#/'} className="font-extrabold text-lg"><span className="text-cyan-300">Access</span>IQ</button>
          <nav className="hidden lg:flex items-center gap-1">
            {tabs.map(item => (
              <button key={item.id} onClick={() => setTab(item.id)} className={`px-3 py-2 rounded-lg text-sm flex items-center gap-2 ${tab === item.id ? 'bg-cyan-400/15 text-cyan-200' : 'text-slate-300 hover:bg-white/5'}`}>
                <item.icon size={15} />{item.label}
              </button>
            ))}
          </nav>
          <button className="lg:hidden" aria-label="Menu" onClick={() => setMenu(!menu)}>{menu ? <X /> : <Menu />}</button>
        </div>
        {menu && (
          <div className="lg:hidden px-4 pb-4 grid grid-cols-2 gap-2">
            {tabs.map(item => (
              <button key={item.id} onClick={() => { setTab(item.id); setMenu(false); }} className="rounded-lg border border-white/10 px-3 py-2 text-sm text-left">{item.label}</button>
            ))}
          </div>
        )}
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6">
        {gpsError && <div className="mb-4"><ErrorBox text={gpsError} /></div>}
        {storageError && <div className="mb-4"><ErrorBox text={storageError} /></div>}

        {tab === 'overview' && (
          <div className="space-y-5">
            <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <Card><div className="text-xs text-slate-400">Active vehicles</div><div className="text-2xl font-bold mt-2">{VEHICLES.length}</div><Truck className="text-cyan-300 mt-3" /></Card>
              <Card><div className="text-xs text-slate-400">Recorded obstacles</div><div className="text-2xl font-bold mt-2">{obstacles.length}</div><AlertTriangle className="text-amber-300 mt-3" /></Card>
              <Card><div className="text-xs text-slate-400">Road-damage reports</div><div className="text-2xl font-bold mt-2">{obstacles.filter(isRoadDamageObstacle).length}</div><Camera className="text-rose-300 mt-3" /></Card>
              <Card><div className="text-xs text-slate-400">Open alerts</div><div className="text-2xl font-bold mt-2">{alerts.filter(alert => !alert.ack).length}</div><Siren className="text-rose-300 mt-3" /></Card>
              <Card><div className="text-xs text-slate-400">GPS tracking</div><div className="text-lg font-bold mt-2">{gpsTracking ? 'Active' : 'Unavailable'}</div><Gauge className="text-emerald-300 mt-3" /></Card>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Btn variant="ghost" onClick={downloadReport}><Download size={16} />Export dashboard report (JSON)</Btn>
              {reportError&&<span className="text-sm text-rose-300">{reportError}</span>}
            </div>
            <div className="grid lg:grid-cols-5 gap-5">
              <div className="lg:col-span-3"><MapView pois={POIS} obstacles={obstacles} vehicles={VEHICLES} userLocation={gps} followUser={gpsTracking} signalObservations={signalObservations} className="h-96" /></div>
              <div className="lg:col-span-2 space-y-3">
                <Card><div className="font-semibold mb-3">Recent alerts</div>{alerts.slice(0, 5).map(alert => (
                  <button key={alert.id} onClick={() => setAlerts(current => current.map(item => item.id === alert.id ? { ...item, ack: true } : item))}
                    className="w-full text-left border-b border-white/5 py-2 text-sm flex items-start justify-between gap-2">
                    <span>{alert.title}</span><LabelBadge l={alert.label} />
                  </button>
                ))}</Card>
              </div>
            </div>
          </div>
        )}

        {tab === 'map' && <MapView pois={POIS} obstacles={obstacles} vehicles={VEHICLES} userLocation={gps} followUser={gpsTracking} signalObservations={signalObservations} className="h-[calc(100vh-9rem)]" />}
        {tab === 'routes' && <RoutePlanner obstacles={obstacles} />}
        {tab === 'detection' && (
          <Detect
            addObs={addObstacle}
            addAlert={addAlert}
            location={gps}
            history={obstacles.filter(isRoadDamageObstacle)}
            onReportUpdate={updateRoadReport}
          />
        )}
        {tab === 'alerts' && (
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="font-semibold">Sensor and system alerts</div>
              <Btn variant="ghost" onClick={requestBrowserNotifications} disabled={notificationPermission !== 'default'}>
                <Siren size={16} />
                {notificationPermission === 'granted' ? 'Browser alerts enabled' : notificationPermission === 'denied' ? 'Notifications blocked' : 'Enable browser alerts'}
              </Btn>
            </div>
            {notificationError && <div className="mb-3"><ErrorBox text={notificationError} /></div>}
            <p className="text-xs text-slate-400 mb-3">Optional browser notifications are sent only for new, unacknowledged critical alerts. Permission is controlled by your browser.</p>
            {alerts.map(alert => (
              <div key={alert.id} className="flex items-center justify-between gap-3 border-b border-white/5 py-3">
                <div><div className="text-sm font-semibold">{alert.title}</div><div className="text-xs text-slate-400">{alert.time}</div></div>
                <Btn variant="ghost" disabled={alert.ack} onClick={() => setAlerts(current => current.map(item => item.id === alert.id ? { ...item, ack: true } : item))}>
                  {alert.ack ? 'Acknowledged' : 'Acknowledge'}
                </Btn>
              </div>
            ))}
          </Card>
        )}
        {tab === 'traffic' && (
          <div className="space-y-5">
            <div className="grid md:grid-cols-3 gap-4">
              <Card><Car className="text-cyan-300" /><div className="font-semibold mt-3">Congestion monitoring</div><p className="text-sm text-slate-400 mt-1">Camera-based vehicle estimates are local to the camera view; there is no citywide traffic feed.</p></Card>
              <Card><Siren className="text-emerald-300" /><div className="font-semibold mt-3">Traffic signal intelligence</div><p className="text-sm text-slate-400 mt-1">The connected model can locate traffic lights, but does not recognize red, yellow, or green state.</p></Card>
              <Card><Settings className="text-violet-300" /><div className="font-semibold mt-3">Ambulance green corridor</div><p className="text-sm text-slate-400 mt-1">Emergency route profile is available; live ambulance recognition and corridor control are not connected.</p></Card>
            </div>
            <TrafficSafetySimulation addAlert={addAlert} />
            <TrafficIntelligencePanel
              location={gps}
              obstacles={obstacles}
              addAlert={addAlert}
              onOpenRoutes={() => setTab('routes')}
            />
            <LiveCameraMonitor location={gps} addObstacle={addObstacle} addAlert={addAlert} onSignalObservations={setSignalObservations} />
          </div>
        )}
        {tab === 'sensors' && (
          <div className="space-y-5">
            <SensorStatusPanel location={gps} addAlert={addAlert} />
            <Card>
              <div className="font-semibold mb-2">Local analytics and reports</div>
              <p className="text-sm text-slate-400 mb-4">
                Export includes current obstacle records, stored road-damage history, GPS coordinates, report status and alerts. It is generated locally and does not upload data.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Btn onClick={downloadReport}><Download size={16} />Download JSON report</Btn>
                <Btn variant="ghost" onClick={downloadCsvReport}><Download size={16} />Download road reports (CSV)</Btn>
                <span className="text-xs text-slate-500">{obstacles.filter(isRoadDamageObstacle).length} road-damage records · {alerts.length} alerts</span>
                {reportError&&<span className="text-sm text-rose-300">{reportError}</span>}
                {csvReportError&&<span className="text-sm text-rose-300">{csvReportError}</span>}
              </div>
            </Card>
          </div>
        )}
      </main>
    </div>
  );
}
