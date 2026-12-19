import { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, MapPin, Radio } from 'lucide-react';
import { Alert, LL, Obstacle, SignalColor, TrafficSignalObservation } from '../lib/types';
import { cvProvider, roadDamageProvider, VisionResult } from '../services';
import CameraTrafficInsights from './CameraTrafficInsights';
import { Btn, Card, ErrorBox } from './ui';

interface LiveCameraMonitorProps {
  location: LL | null;
  addObstacle: (obstacle: Omit<Obstacle, 'id' | 'time'>) => boolean;
  addAlert: (alert: Omit<Alert, 'id' | 'ack' | 'time'>) => void;
  onSignalObservations: (observations: TrafficSignalObservation[]) => void;
}

const SCAN_INTERVAL_MS = 5000;
const SIGNAL_ALERT_COOLDOWN_MS = 60_000;

interface SignalTracker {
  state: SignalColor;
  consecutiveFrames: number;
  alertedState: SignalColor | null;
  lastAlertAt: number;
}

function estimateSignalColor(
  context: CanvasRenderingContext2D,
  detection: VisionResult,
  imageWidth: number,
  imageHeight: number,
): { state: SignalColor; confidence: number } {
  const [leftPercent, topPercent, widthPercent, heightPercent] = detection.box;
  const left = Math.max(0, Math.floor((leftPercent + widthPercent * 0.2) / 100 * imageWidth));
  const top = Math.max(0, Math.floor(topPercent / 100 * imageHeight));
  const right = Math.min(imageWidth, Math.ceil((leftPercent + widthPercent * 0.8) / 100 * imageWidth));
  const bottom = Math.min(imageHeight, Math.ceil((topPercent + heightPercent) / 100 * imageHeight));
  if (right <= left || bottom <= top) return { state: 'unknown', confidence: 0 };

  const pixels = context.getImageData(left, top, right - left, bottom - top).data;
  const counts: Record<Exclude<SignalColor, 'unknown'>, number> = { red: 0, yellow: 0, green: 0 };
  for (let index = 0; index < pixels.length; index += 4) {
    const red = pixels[index] / 255;
    const green = pixels[index + 1] / 255;
    const blue = pixels[index + 2] / 255;
    const high = Math.max(red, green, blue);
    const low = Math.min(red, green, blue);
    const delta = high - low;
    if (high < 0.58 || delta === 0 || delta / high < 0.62) continue;

    let hue = 0;
    if (high === red) hue = 60 * (((green - blue) / delta) % 6);
    else if (high === green) hue = 60 * ((blue - red) / delta + 2);
    else hue = 60 * ((red - green) / delta + 4);
    if (hue < 0) hue += 360;

    if (hue <= 12 || hue >= 348) counts.red += 1;
    else if (hue >= 38 && hue <= 68) counts.yellow += 1;
    else if (hue >= 78 && hue <= 165) counts.green += 1;
  }

  const ordered = (Object.entries(counts) as [Exclude<SignalColor, 'unknown'>, number][])
    .sort((a, b) => b[1] - a[1]);
  const [state, winningCount] = ordered[0];
  const runnerUp = ordered[1][1];
  const minimumPixels = Math.max(3, (pixels.length / 4) * 0.006);
  if (winningCount < minimumPixels || winningCount < runnerUp * 1.5) {
    return { state: 'unknown', confidence: 0 };
  }
  return {
    state,
    confidence: Math.min(0.99, winningCount / Math.max(1, winningCount + runnerUp)),
  };
}

function signalKey(detection: VisionResult): string {
  const [left, top] = detection.box;
  return `${Math.round(left / 8)}:${Math.round(top / 8)}`;
}

function isHighSeverity(className: string): boolean {
  const normalized = className.toLowerCase();
  return normalized.includes('pothole') || normalized.includes('alligator');
}

export default function LiveCameraMonitor({
  location,
  addObstacle,
  addAlert,
  onSignalObservations,
}: LiveCameraMonitorProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const runningRef = useRef(false);
  const locationRef = useRef(location);
  const addObstacleRef = useRef(addObstacle);
  const addAlertRef = useRef(addAlert);
  const onSignalObservationsRef = useRef(onSignalObservations);
  const signalTrackersRef = useRef(new Map<string, SignalTracker>());
  const snapshotUrlRef = useRef('');
  const [running, setRunning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [objectDetections, setObjectDetections] = useState<VisionResult[]>([]);
  const [roadDetections, setRoadDetections] = useState<VisionResult[]>([]);
  const [signalObservations, setSignalObservations] = useState<TrafficSignalObservation[]>([]);
  const [snapshotUrl, setSnapshotUrl] = useState('');
  const [lastScan, setLastScan] = useState('');
  const [lastObjectScanAt, setLastObjectScanAt] = useState<number | null>(null);

  locationRef.current = location;
  addObstacleRef.current = addObstacle;
  addAlertRef.current = addAlert;
  onSignalObservationsRef.current = onSignalObservations;

  const stopCamera = () => {
    runningRef.current = false;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setRunning(false);
    setStarting(false);
  };

  const startCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera access is not available in this browser or page context.');
      return;
    }

    setStarting(true);
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      if (!videoRef.current) {
        stream.getTracks().forEach(track => track.stop());
        streamRef.current = null;
        throw new Error('Camera preview is unavailable.');
      }

      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      runningRef.current = true;
      setRunning(true);
    } catch (caught) {
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
      setError(caught instanceof Error ? caught.message : 'Camera could not be started.');
    } finally {
      setStarting(false);
    }
  };

  useEffect(() => {
    if (!running) return;
    let cancelled = false;
    let timeout: number | undefined;

    const scan = async () => {
      const video = videoRef.current;
      if (cancelled || !runningRef.current) return;
      if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) {
        timeout = window.setTimeout(scan, 500);
        return;
      }

      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const frameLocation = locationRef.current;
      const context = canvas.getContext('2d');
      if (!context) {
        setError('Could not prepare a camera frame for analysis.');
        stopCamera();
        return;
      }

      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
      if (!blob) {
        setError('Could not capture a camera frame.');
        timeout = window.setTimeout(scan, SCAN_INTERVAL_MS);
        return;
      }

      const image = new File([blob], `accessiq-camera-${Date.now()}.jpg`, { type: 'image/jpeg' });
      const frameUrl = URL.createObjectURL(blob);

      const [objects, road] = await Promise.allSettled([
        cvProvider.detect(image),
        roadDamageProvider.detect(image),
      ]);
      if (cancelled || !runningRef.current) {
        URL.revokeObjectURL(frameUrl);
        return;
      }

      const failures: string[] = [];
      if (objects.status === 'fulfilled') {
        setObjectDetections(objects.value);
        const now = Date.now();
        setLastObjectScanAt(now);
        const observedSignals = objects.value
          .filter(detection => detection.cls.toLowerCase() === 'traffic light')
          .map(detection => {
            const estimate = estimateSignalColor(context, detection, canvas.width, canvas.height);
            const id = signalKey(detection);
            const previous = signalTrackersRef.current.get(id);
            const consecutiveFrames = previous?.state === estimate.state
              ? previous.consecutiveFrames + 1
              : 1;
            const tracker: SignalTracker = {
              state: estimate.state,
              consecutiveFrames,
              alertedState: previous?.alertedState ?? null,
              lastAlertAt: previous?.lastAlertAt ?? 0,
            };

            if (
              estimate.state !== 'unknown'
              && consecutiveFrames >= 2
              && tracker.alertedState !== estimate.state
              && now - tracker.lastAlertAt >= SIGNAL_ALERT_COOLDOWN_MS
            ) {
              addAlertRef.current({
                title: `Experimental camera signal estimate: ${estimate.state.toUpperCase()} (unverified)`,
                severity: estimate.state === 'green' ? 'info' : 'warning',
                label: 'live',
              });
              tracker.alertedState = estimate.state;
              tracker.lastAlertAt = now;
            }

            signalTrackersRef.current.set(id, tracker);
            return {
              id,
              state: estimate.state,
              confidence: estimate.confidence,
              cameraLocation: frameLocation,
              observedAt: now,
            };
          });
        setSignalObservations(observedSignals);
        onSignalObservationsRef.current(observedSignals);
      } else {
        setObjectDetections([]);
        setSignalObservations([]);
        onSignalObservationsRef.current([]);
        failures.push(objects.reason instanceof Error ? objects.reason.message : 'Object detection failed.');
      }
      if (road.status === 'fulfilled') {
        setRoadDetections(road.value.detections);
        const gps = frameLocation;
        if (gps) {
          for (const detection of road.value.detections) {
            const severity = isHighSeverity(detection.cls) ? 'high' : 'medium';
            const added = addObstacleRef.current({
              type: detection.cls,
              pos: gps,
              severity,
              label: 'live',
              note: `Road-damage ONNX detection. GPS captured when the frame was analysed.`,
              confidence: detection.confidence,
              model: 'road-damage-onnx',
              reportStatus: 'new',
            });
            if (!added) continue;
            addAlertRef.current({
              title: `Camera detected ${detection.cls}`,
              severity: severity === 'high' ? 'critical' : 'warning',
              label: 'live',
            });
          }
        }
      } else {
        setRoadDetections([]);
        failures.push(road.reason instanceof Error ? road.reason.message : 'Road damage detection failed.');
      }
      if (snapshotUrlRef.current) URL.revokeObjectURL(snapshotUrlRef.current);
      snapshotUrlRef.current = frameUrl;
      setSnapshotUrl(frameUrl);
      setError(failures.join(' '));
      setLastScan(new Date().toLocaleTimeString());
      timeout = window.setTimeout(scan, SCAN_INTERVAL_MS);
    };

    void scan();
    return () => {
      cancelled = true;
      if (timeout !== undefined) window.clearTimeout(timeout);
    };
  }, [running]);

  useEffect(() => () => {
    runningRef.current = false;
    streamRef.current?.getTracks().forEach(track => track.stop());
    if (snapshotUrlRef.current) URL.revokeObjectURL(snapshotUrlRef.current);
    onSignalObservationsRef.current([]);
  }, []);

  const detections = [...objectDetections, ...roadDetections];

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-semibold">
            <Camera size={18} className="text-cyan-300" />
            Continuous camera monitoring
            {running && <span className="flex items-center gap-1 text-[10px] uppercase text-rose-300"><Radio size={12} />Live</span>}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Camera frames are analysed every 5 seconds by the connected object and road-damage models.
          </p>
        </div>
        {running
          ? <Btn variant="ghost" onClick={stopCamera}><CameraOff size={16} />Stop monitoring</Btn>
          : <Btn onClick={startCamera} disabled={starting}><Camera size={16} />{starting ? 'Starting camera...' : 'Start camera monitoring'}</Btn>}
      </div>

      {error && <div className="mt-3"><ErrorBox text={error} /></div>}

      <div className="grid lg:grid-cols-2 gap-4 mt-4">
        <div className="space-y-2">
          <video ref={videoRef} muted playsInline className={`w-full rounded-xl border border-white/10 bg-navy-950 ${running ? '' : 'hidden'}`} />
          {!running && (
            <div className="min-h-36 rounded-xl border border-dashed border-white/10 flex items-center justify-center text-sm text-slate-500">
              Camera is off. Start monitoring to request access.
            </div>
          )}
          {snapshotUrl && (
            <div className="relative">
              <img src={snapshotUrl} alt="Most recent analysed camera frame" className="w-full rounded-xl border border-white/10" />
              {[...objectDetections.map(result => ({ result, kind: 'object' as const })), ...roadDetections.map(result => ({ result, kind: 'road' as const }))].map(({ result, kind }, index) => (
                <div key={`${kind}-${index}`} className={`absolute border-2 ${kind === 'road' ? 'border-rose-400' : 'border-cyan-300'}`} style={{
                  left: `${result.box[0]}%`,
                  top: `${result.box[1]}%`,
                  width: `${result.box[2]}%`,
                  height: `${result.box[3]}%`,
                }}>
                  <span className={`absolute -top-5 left-0 whitespace-nowrap text-[10px] px-1 rounded ${kind === 'road' ? 'bg-rose-500' : 'bg-cyan-600'} text-white`}>
                    {result.cls} · {(result.confidence * 100).toFixed(0)}%
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className="text-xs text-slate-400">
            {lastScan ? `Last analysed frame: ${lastScan}` : 'No camera frames analysed yet.'}
            {location
              ? <span className="ml-2 inline-flex items-center gap-1"><MapPin size={12} />GPS available</span>
              : <span className="ml-2">GPS unavailable; detections will not be added as located reports.</span>}
          </div>
        </div>

        <div>
          <div className="font-medium text-sm mb-2">Latest model results</div>
          {!detections.length
            ? <div className="text-sm text-slate-500">No detections in the latest analysed frame.</div>
            : <div className="space-y-2">
              {objectDetections.map((detection, index) => (
                <div key={`object-${index}`} className="flex justify-between gap-3 text-sm">
                  <span>{detection.cls} <span className="text-slate-500">(general model)</span></span>
                  <span className="text-cyan-300">{(detection.confidence * 100).toFixed(1)}%</span>
                </div>
              ))}
              {roadDetections.map((detection, index) => (
                <div key={`road-${index}`} className="flex justify-between gap-3 text-sm">
                  <span>{detection.cls} <span className="text-slate-500">(road-damage model)</span></span>
                  <span className="text-cyan-300">{(detection.confidence * 100).toFixed(1)}%</span>
                </div>
              ))}
            </div>}
          {roadDetections.length > 0 && !location && (
            <p className="text-xs text-amber-300 mt-3">Road damage is detected, but GPS is unavailable so it has not been added to the map or alerts.</p>
          )}
        </div>
      </div>
      <div className="mt-4 rounded-xl border border-amber-400/20 bg-amber-500/5 p-3">
        <div className="text-sm font-medium">Experimental traffic-light state estimate</div>
        <p className="text-xs text-slate-400 mt-1">Uses color pixels inside YOLO traffic-light boxes. Estimates are unverified and must not be used for driving decisions or signal control.</p>
        {signalObservations.length === 0
          ? <div className="text-xs text-slate-500 mt-2">No traffic-light object in the latest camera frame.</div>
          : <div className="mt-2 space-y-1">
            {signalObservations.map(signal => (
              <div key={signal.id} className="text-xs flex justify-between gap-3">
                <span className="uppercase">{signal.state} {signal.cameraLocation ? '(camera GPS position; signal coordinates not resolved)' : '(GPS unavailable)'}</span>
                <span>{signal.state === 'unknown' ? 'Ambiguous' : `${(signal.confidence * 100).toFixed(0)}% color dominance`}</span>
              </div>
            ))}
          </div>}
      </div>
      <CameraTrafficInsights detections={objectDetections} lastScanAt={lastObjectScanAt} addAlert={addAlert} />
    </Card>
  );
}
