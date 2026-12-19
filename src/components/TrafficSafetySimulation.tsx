import { useEffect, useRef, useState } from 'react';
import { Alert } from '../lib/types';
import { Btn, Card } from './ui';

type SignalState = 'red' | 'yellow' | 'green';
type CorridorPhase = 'idle' | 'ambulance' | 'route' | 'priority' | 'restoring' | 'complete';

interface TrafficSafetySimulationProps {
  addAlert: (alert: Omit<Alert, 'id' | 'ack' | 'time'>) => void;
}

const SIGNAL_STATES: SignalState[] = ['red', 'yellow', 'green'];
const CORRIDOR_PHASES: { id: CorridorPhase; label: string }[] = [
  { id: 'ambulance', label: 'Ambulance presence simulated' },
  { id: 'route', label: 'Emergency route selected in demo' },
  { id: 'priority', label: 'Green signal priority simulated' },
  { id: 'restoring', label: 'Normal traffic signal plan restored in simulation' },
  { id: 'complete', label: 'Demo corridor complete' },
];

export default function TrafficSafetySimulation({ addAlert }: TrafficSafetySimulationProps) {
  const [signalState, setSignalState] = useState<SignalState>('red');
  const [corridorPhase, setCorridorPhase] = useState<CorridorPhase>('idle');
  const [corridorRunning, setCorridorRunning] = useState(false);
  const timerRef = useRef<number | null>(null);
  const addAlertRef = useRef(addAlert);
  addAlertRef.current = addAlert;

  const advanceSignalDemo = () => {
    const currentIndex = SIGNAL_STATES.indexOf(signalState);
    const nextState = SIGNAL_STATES[(currentIndex + 1) % SIGNAL_STATES.length];
    setSignalState(nextState);
    addAlertRef.current({
      title: `SIMULATED traffic signal state: ${nextState.toUpperCase()}`,
      severity: 'info',
      label: 'simulated',
    });
  };

  const startCorridorDemo = () => {
    if (corridorRunning) return;
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    const normalSignalState = signalState;

    setCorridorRunning(true);
    setCorridorPhase('ambulance');
    addAlertRef.current({
      title: 'SIMULATED ambulance green corridor scenario started',
      severity: 'info',
      label: 'simulated',
    });

    let phaseIndex = 0;
    timerRef.current = window.setInterval(() => {
      phaseIndex += 1;
      const phase = CORRIDOR_PHASES[phaseIndex];
      if (!phase) return;
      setCorridorPhase(phase.id);
      if (phase.id === 'priority') {
        setSignalState('green');
        addAlertRef.current({
          title: 'SIMULATED green priority applied for ambulance corridor',
          severity: 'info',
          label: 'simulated',
        });
      }
      if (phase.id === 'restoring') {
        setSignalState(normalSignalState);
        addAlertRef.current({
          title: 'SIMULATED ambulance passed; normal traffic signal plan restored',
          severity: 'info',
          label: 'simulated',
        });
      }
      if (phase.id === 'complete') {
        if (timerRef.current !== null) window.clearInterval(timerRef.current);
        timerRef.current = null;
        setCorridorRunning(false);
      }
    }, 1400);
  };

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
  }, []);

  const activePhaseIndex = CORRIDOR_PHASES.findIndex(phase => phase.id === corridorPhase);

  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Card>
        <div className="flex items-center justify-between gap-3">
          <div className="font-semibold">Traffic signal state demo</div>
          <span className="rounded-full border border-violet-400/40 bg-violet-500/10 px-2 py-1 text-[10px] font-semibold text-violet-300">SIMULATED</span>
        </div>
        <p className="text-xs text-slate-400 mt-2">
          The current vision model only detects traffic-light objects; these colors are manually cycled demo states, not recognition or control.
        </p>
        <div className="mt-4 flex items-center gap-4">
          <div className="rounded-2xl bg-slate-900 border border-white/10 p-2 flex flex-col gap-2" aria-label={`Simulated traffic signal ${signalState}`}>
            {SIGNAL_STATES.map(state => (
              <span key={state} className={`h-7 w-7 rounded-full border border-white/10 ${
                state === signalState
                  ? state === 'red' ? 'bg-rose-500 shadow-[0_0_16px_rgba(244,63,94,.7)]'
                    : state === 'yellow' ? 'bg-amber-400 shadow-[0_0_16px_rgba(251,191,36,.7)]'
                      : 'bg-emerald-400 shadow-[0_0_16px_rgba(52,211,153,.7)]'
                  : 'bg-slate-700'
              }`} />))}
          </div>
          <div>
            <div className="text-sm text-slate-400">Demo state</div>
            <div className="text-xl font-bold uppercase">{signalState}</div>
            <Btn variant="ghost" className="mt-2" onClick={advanceSignalDemo}>Advance demo state</Btn>
          </div>
        </div>
      </Card>

      <Card>
        <div className="flex items-center justify-between gap-3">
          <div className="font-semibold">Ambulance green corridor</div>
          <span className="rounded-full border border-violet-400/40 bg-violet-500/10 px-2 py-1 text-[10px] font-semibold text-violet-300">SIMULATION ONLY</span>
        </div>
        <p className="text-xs text-slate-400 mt-2">
          The model cannot identify ambulances. This scenario does not contact traffic signals, change lights, or grant real-world priority.
        </p>
        <div className="mt-4 space-y-2" aria-live="polite">
          {CORRIDOR_PHASES.map((phase, index) => {
            const complete = activePhaseIndex >= index;
            return (
              <div key={phase.id} className={`text-sm flex items-center gap-2 ${complete ? 'text-emerald-300' : 'text-slate-500'}`}>
                <span className={`h-2 w-2 rounded-full ${complete ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                {phase.label}
              </div>
            );
          })}
        </div>
        <Btn className="mt-4" onClick={startCorridorDemo} disabled={corridorRunning}>
          {corridorRunning ? 'Running simulated corridor...' : corridorPhase === 'complete' ? 'Restart corridor demo' : 'Run corridor demo'}
        </Btn>
      </Card>
    </div>
  );
}
