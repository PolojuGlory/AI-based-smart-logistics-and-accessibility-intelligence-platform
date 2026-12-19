import { useEffect, useRef, useState } from 'react';
import { Activity, Car } from 'lucide-react';
import { Alert } from '../lib/types';
import { VisionResult } from '../services';
import { Card } from './ui';

interface CameraTrafficInsightsProps {
  detections: VisionResult[];
  lastScanAt: number | null;
  addAlert: (alert: Omit<Alert, 'id' | 'ack' | 'time'>) => void;
}

type CongestionLevel = 'warming' | 'light' | 'moderate' | 'heavy';

interface Sample {
  time: number;
  count: number;
}

const VEHICLE_CLASSES = new Set(['car', 'truck', 'bus', 'motorcycle', 'bicycle']);
const WINDOW_MS = 60_000;

function getCongestionLevel(average: number): CongestionLevel {
  if (average <= 1) return 'light';
  if (average <= 3) return 'moderate';
  return 'heavy';
}

const LEVEL_STYLE: Record<CongestionLevel, string> = {
  warming: 'text-slate-300',
  light: 'text-emerald-300',
  moderate: 'text-amber-300',
  heavy: 'text-rose-300',
};

export default function CameraTrafficInsights({
  detections,
  lastScanAt,
  addAlert,
}: CameraTrafficInsightsProps) {
  const samplesRef = useRef<Sample[]>([]);
  const processedScanRef = useRef<number | null>(null);
  const previousLevelRef = useRef<CongestionLevel>('warming');
  const lastAlertAtRef = useRef(0);
  const addAlertRef = useRef(addAlert);
  const [sampleCount, setSampleCount] = useState(0);
  const [averageVehicles, setAverageVehicles] = useState(0);
  const [level, setLevel] = useState<CongestionLevel>('warming');
  const [currentCount, setCurrentCount] = useState(0);

  addAlertRef.current = addAlert;
  const vehicleCounts = detections
    .filter(detection => VEHICLE_CLASSES.has(detection.cls.toLowerCase()))
    .reduce<Record<string, number>>((counts, detection) => {
      const className = detection.cls.toLowerCase();
      counts[className] = (counts[className] ?? 0) + 1;
      return counts;
    }, {});

  useEffect(() => {
    if (lastScanAt === null || processedScanRef.current === lastScanAt) return;
    processedScanRef.current = lastScanAt;

    const now = lastScanAt;
    const count = detections.filter(detection => VEHICLE_CLASSES.has(detection.cls.toLowerCase())).length;
    const samples = samplesRef.current.filter(sample => now - sample.time <= WINDOW_MS);
    samples.push({ time: now, count });
    samplesRef.current = samples;
    setCurrentCount(count);
    setSampleCount(samples.length);

    if (samples.length < 3) {
      setLevel('warming');
      setAverageVehicles(samples.reduce((sum, sample) => sum + sample.count, 0) / samples.length);
      return;
    }

    const average = samples.reduce((sum, sample) => sum + sample.count, 0) / samples.length;
    const nextLevel = getCongestionLevel(average);
    setAverageVehicles(average);
    setLevel(nextLevel);

    if (nextLevel === 'heavy' && previousLevelRef.current !== 'heavy' && now - lastAlertAtRef.current >= WINDOW_MS) {
      lastAlertAtRef.current = now;
      addAlertRef.current({
        title: `Camera congestion estimate: heavy (${average.toFixed(1)} vehicles per frame)`,
        severity: 'warning',
        label: 'live',
      });
    }
    previousLevelRef.current = nextLevel;
  }, [detections, lastScanAt]);

  return (
    <Card>
      <div className="flex items-center gap-2 font-semibold">
        <Activity size={17} className="text-cyan-300" />
        Camera-based congestion estimate
      </div>
      <p className="text-xs text-slate-400 mt-1">
        Local view only. Counts car, truck, bus, motorcycle and bicycle detections over recent scans; it is not a citywide traffic feed. No accident, wrong-way, flooding or ambulance model is connected.
      </p>
      <div className="flex flex-wrap gap-2 mt-3">
        {Object.entries(vehicleCounts).length
          ? Object.entries(vehicleCounts).map(([name, count]) => (
            <span key={name} className="rounded-full bg-white/5 px-2 py-1 text-xs text-slate-300">{name}: {count}</span>
          ))
          : <span className="text-xs text-slate-500">No supported vehicle classes in the latest model result.</span>}
      </div>
      <div className="grid sm:grid-cols-3 gap-3 mt-4">
        <div className="rounded-xl bg-white/5 p-3">
          <div className="text-xs text-slate-400">Current frame</div>
          <div className="flex items-center gap-2 mt-1"><Car size={16} className="text-cyan-300" /><span className="text-lg font-semibold">{currentCount}</span><span className="text-xs text-slate-400">vehicles</span></div>
        </div>
        <div className="rounded-xl bg-white/5 p-3">
          <div className="text-xs text-slate-400">Rolling average</div>
          <div className="text-lg font-semibold mt-1">{averageVehicles.toFixed(1)} <span className="text-xs font-normal text-slate-400">vehicles / frame</span></div>
        </div>
        <div className="rounded-xl bg-white/5 p-3">
          <div className="text-xs text-slate-400">Camera estimate</div>
          <div className={`text-lg font-semibold mt-1 capitalize ${LEVEL_STYLE[level]}`}>{level}</div>
        </div>
      </div>
      <div className="text-xs text-slate-500 mt-3">
        {sampleCount < 3 ? `Collecting scans (${sampleCount}/3 minimum).` : `${sampleCount} model scans included in the rolling window.`}
      </div>
    </Card>
  );
}
