import { LL, RouteAlt } from './lib/types';

const CV = (import.meta.env.VITE_CV_API_URL as string | undefined)?.replace(/\/$/, '');

export interface VisionResult {
  cls: string;
  box: number[];
  confidence: number;
}

export interface VisionResponse {
  status?: string;
  model?: string;
  total_detections?: number;
  detections: VisionResult[];
}

export interface RoadDamageResponse extends VisionResponse {
  status: string;
  model: string;
  total_detections: number;
}

export interface BackendHealth {
  status: string;
  vision: { available: boolean; message?: string };
  road_damage: { available: boolean; message?: string };
  traffic: { available: boolean; provider?: string | null; message?: string };
  ambulance_detection: { available: boolean; message?: string };
}

export interface DemoSensorEvent {
  type: 'obstacle_detected' | 'obstacle_reported' | 'sensor_disconnected' | 'gps_unavailable' | 'route_status_changed';
  location?: LL;
  distanceCm?: number;
  severity?: 'critical' | 'important' | 'informational';
}

export interface DemoSensorEventResponse {
  event: {
    event_id: string;
    type: DemoSensorEvent['type'];
    source: 'simulated';
    occurred_at: string;
  };
  delivery: string;
}

export interface TrafficIncident {
  id: string;
  category: number | string | null;
  description: string;
  delay_seconds: number | null;
  location: LL | null;
}

export interface TrafficNearbyResponse {
  provider: string;
  fetched_at: string;
  flow: {
    current_speed_kmh: number;
    free_flow_speed_kmh: number;
    confidence: number | null;
    road_closed: boolean;
    congestion: 'unknown' | 'light' | 'moderate' | 'heavy';
    location: { lat: number; lng: number };
  };
  incidents: TrafficIncident[];
}

interface TrafficRoutesResponse {
  provider: string;
  fetched_at: string;
  routes: {
    id: string;
    name: string;
    distance_m: number;
    duration_seconds: number;
    traffic_delay_seconds: number;
    path: LL[];
    steps: {
      instruction: string;
      location: LL;
      distance_m: number;
    }[];
  }[];
}

export const backendProvider = {
  configured: !!CV,

  async health(): Promise<BackendHealth> {
    if (!CV) throw new Error('VITE_CV_API_URL is not set.');
    const response = await fetch(`${CV}/health`);
    if (!response.ok) throw new Error(`Backend health check failed: ${response.status}`);
    return await response.json() as BackendHealth;
  },
};

export const sensorProvider = {
  configured: !!CV,

  async sendDemoEvent(event: DemoSensorEvent): Promise<DemoSensorEventResponse> {
    if (!CV) throw new Error('VITE_CV_API_URL is not set.');
    const body = {
      type: event.type,
      source: 'simulated',
      location: event.location
        ? { lat: event.location[0], lng: event.location[1] }
        : null,
      distance_cm: event.distanceCm ?? null,
      severity: event.severity ?? 'informational',
    };
    const response = await fetch(`${CV}/api/demo/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(result?.detail || `Sensor event request failed: ${response.status}`);
    }
    return await response.json() as DemoSensorEventResponse;
  },
};

export const cvProvider = {
  configured: !!CV,

  async detect(img: File): Promise<VisionResult[]> {
    if (!CV) throw new Error('VITE_CV_API_URL is not set.');

    const form = new FormData();
    form.append('file', img);
    const response = await fetch(`${CV}/detect`, { method: 'POST', body: form });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.detail || `Image detection failed: ${response.status}`);
    }

    const data = await response.json() as VisionResponse;
    return data.detections ?? [];
  },
};

export const roadDamageProvider = {
  configured: !!CV,

  async detect(img: File): Promise<RoadDamageResponse> {
    if (!CV) throw new Error('VITE_CV_API_URL is not set.');

    const form = new FormData();
    form.append('file', img);
    const response = await fetch(`${CV}/detect/road-damage`, { method: 'POST', body: form });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.detail || `Road damage detection failed: ${response.status}`);
    }

    return await response.json() as RoadDamageResponse;
  },
};

export interface RoadRouteStep {
  instruction: string;
  maneuver: string;
  location: LL;
  distanceM: number;
  durationMin: number;
}

export interface RoadRoute extends RouteAlt {
  durationMin: number;
  steps: RoadRouteStep[];
  trafficDelayMin?: number;
}

interface OsrmStep {
  name?: string;
  maneuver?: { type?: string; modifier?: string };
  location?: [number, number];
  distance?: number;
  duration?: number;
}

interface OsrmLeg {
  distance?: number;
  duration?: number;
  steps?: OsrmStep[];
}

interface OsrmRoute {
  distance?: number;
  duration?: number;
  geometry?: { coordinates?: [number, number][] };
  legs?: OsrmLeg[];
}

interface OsrmResponse {
  code?: string;
  message?: string;
  routes?: OsrmRoute[];
}

function stepInstruction(step: OsrmStep): string {
  const maneuver = step.maneuver;
  if (!maneuver) return step.name ? `Continue on ${step.name}` : 'Continue';

  const modifier = maneuver.modifier ? ` ${maneuver.modifier}` : '';
  const action: Record<string, string> = {
    depart: 'Depart',
    turn: 'Turn',
    continue: 'Continue',
    'new name': 'Continue on',
    merge: 'Merge',
    on_ramp: 'Take the ramp',
    off_ramp: 'Take the ramp',
    fork: 'Take the fork',
    end_of_road: 'Turn',
    roundabout: 'Enter the roundabout',
    arrive: 'Arrive',
  };

  const prefix = action[maneuver.type ?? ''] ?? 'Continue';
  return `${prefix}${modifier}${step.name ? ` ${step.name}` : ''}`.trim();
}

export async function getRoadRoutes(origin: LL, destination: LL): Promise<RoadRoute[]> {
  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${origin[1]},${origin[0]};${destination[1]},${destination[0]}` +
    `?overview=full&geometries=geojson&steps=true&alternatives=true`;

  const response = await fetch(url);
  if (!response.ok) throw new Error(`Road routing unavailable (${response.status}).`);

  const data = await response.json() as OsrmResponse;
  if (data.code !== 'Ok' || !data.routes?.length) {
    throw new Error(data.message || 'No road route was found.');
  }

  return data.routes.slice(0, 3).map((route, index) => {
    const path: LL[] = (route.geometry?.coordinates ?? []).map(([lon, lat]) => [lat, lon]);
    const steps: RoadRouteStep[] = [];
    for (const leg of route.legs ?? []) {
      for (const step of leg.steps ?? []) {
        if (!step.location) continue;
        steps.push({
          instruction: stepInstruction(step),
          maneuver: step.maneuver?.type ?? 'continue',
          location: [step.location[1], step.location[0]],
          distanceM: step.distance ?? 0,
          durationMin: (step.duration ?? 0) / 60,
        });
      }
    }
    return {
      id: `road-${index + 1}`,
      name: ['Fastest road route', 'Alternative road route', 'Third road route'][index],
      path,
      distKm: (route.distance ?? 0) / 1000,
      barriers: [],
      restrictions: [],
      durationMin: (route.duration ?? 0) / 60,
      steps,
    };
  });
}

export const trafficProvider = {
  configured: !!CV,

  async nearby(location: LL, radiusKm = 2): Promise<TrafficNearbyResponse> {
    if (!CV) throw new Error('VITE_CV_API_URL is not set.');
    const query = new URLSearchParams({
      lat: String(location[0]),
      lng: String(location[1]),
      radius_km: String(radiusKm),
    });
    const response = await fetch(`${CV}/api/traffic/nearby?${query}`);
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.detail || `Traffic lookup failed: ${response.status}`);
    }
    return await response.json() as TrafficNearbyResponse;
  },

  async routes(origin: LL, destination: LL): Promise<{ routes: RoadRoute[]; fetchedAt: string }> {
    if (!CV) throw new Error('VITE_CV_API_URL is not set.');
    const query = new URLSearchParams({
      origin_lat: String(origin[0]),
      origin_lng: String(origin[1]),
      destination_lat: String(destination[0]),
      destination_lng: String(destination[1]),
    });
    const response = await fetch(`${CV}/api/traffic/routes?${query}`);
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.detail || `Traffic-aware routes failed: ${response.status}`);
    }
    const data = await response.json() as TrafficRoutesResponse;
    return {
      fetchedAt: data.fetched_at,
      routes: data.routes.map(route => ({
        id: route.id,
        name: route.name,
        path: route.path,
        distKm: route.distance_m / 1000,
        barriers: [],
        restrictions: [],
        durationMin: route.duration_seconds / 60,
        trafficDelayMin: route.traffic_delay_seconds / 60,
        steps: route.steps.map(step => ({
          instruction: step.instruction,
          maneuver: 'continue',
          location: step.location,
          distanceM: step.distance_m,
          durationMin: 0,
        })),
      })),
    };
  },
};

export interface TrafficAwareRoutesResult {
  routes: RoadRoute[];
  source: 'tomtom' | 'osrm';
  fetchedAt?: string;
  message: string;
}

export async function getTrafficAwareRoadRoutes(
  origin: LL,
  destination: LL,
): Promise<TrafficAwareRoutesResult> {
  let trafficMessage = '';
  if (CV) {
    try {
      const health = await backendProvider.health();
      if (health.traffic.available) {
        try {
          const result = await trafficProvider.routes(origin, destination);
          return {
            routes: result.routes,
            source: 'tomtom',
            fetchedAt: result.fetchedAt,
            message: 'TomTom traffic-aware routing is active.',
          };
        } catch (error) {
          trafficMessage = error instanceof Error ? error.message : 'Traffic-aware routing failed.';
        }
      } else {
        trafficMessage = health.traffic.message || 'Live traffic is not configured.';
      }
    } catch (error) {
      trafficMessage = error instanceof Error ? error.message : 'Traffic provider status is unavailable.';
    }
  } else {
    trafficMessage = 'VITE_CV_API_URL is not set; live traffic routes are unavailable.';
  }

  return {
    routes: await getRoadRoutes(origin, destination),
    source: 'osrm',
    message: `${trafficMessage} Using OSRM road routes without live traffic.`,
  };
}
