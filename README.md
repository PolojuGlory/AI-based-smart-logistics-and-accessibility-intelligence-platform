# AccessIQ — Smart Logistics & Accessibility Intelligence (hackathon prototype)
React + TypeScript + Tailwind + Lucide + Leaflet/OpenStreetMap.
```
npm install
npm run dev      # http://localhost:5173
npm run build
```
## Data honesty
Badges: **simulated** (generated demo), **reported** (citizen/user input, unverified), **verified** (inspected; demo record only), **live** (inference or location from an enabled local device/API; not independently verified).
The sample detections, initial map records, signal states and ambulance corridor scenario are demo data. Uploaded-image inference uses the configured backend. Routes use demo geometry for pedestrian and wheelchair profiles; driving profiles request OSRM road routes.
## Integrations (`src/services.ts`)
The FastAPI backend in `backend/` provides `GET /health`, validated demo events at `POST /api/demo/events`, general object detection at `POST /detect`, and dedicated road-damage detection at `POST /detect/road-damage`. The included YOLO and road-damage ONNX files are loaded at backend startup; `/health` reports whether each model loaded successfully. Demo events are request-only and are not persisted or broadcast.

Run the backend from the project root after installing Python:
```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
Copy-Item backend\.env.example backend\.env
# Edit backend\.env and set TOMTOM_API_KEY if you have a provider key.
# For deployment, set ACCESSIQ_CORS_ORIGINS to the exact frontend origin(s).
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --reload --host 127.0.0.1 --port 8000 --env-file backend\.env
```
In a separate terminal, copy `.env.example` to `.env.local` and run `npm.cmd run dev`. The example points `VITE_CV_API_URL` at the local backend. Restart Vite after changing environment variables. This URL is public client configuration; do not put provider keys in Vite variables. Run `npm.cmd test` for frontend tests and `npm.cmd run typecheck` for TypeScript checking.

The Traffic workspace can request browser camera permission and analyse frames every five seconds with both existing models. Road-damage findings are added to browser-local history, the map and alerts only when a GPS fix is available; uploaded-image GPS is the location at upload time, not verified image EXIF location. Matching unresolved model reports within 35 metres are suppressed. Status, manual severity triage, status/severity filters, and JSON/CSV exports are local to the browser; this is not a municipal repair workflow.

Live flow, incidents and traffic-aware route alternatives use the optional TomTom server-side integration. Add a valid `TOMTOM_API_KEY` to the backend process environment to enable it; `/health` reports whether it is configured. Without a key, flow/incident data is unavailable and driving routes use OSRM without live traffic.

The camera congestion figure is a local-view estimate from recent car, truck, bus, motorcycle and bicycle detections, not a citywide traffic feed. The connected models do not identify accidents, wrong-way driving or flooding. Traffic-signal colors are experimental pixel-based estimates from detected traffic-light boxes, may be unknown or incorrect, and must not be used for driving decisions or signal control. The included object model has no ambulance class, so ambulance identification and location tracking are unavailable. The ambulance corridor sequence is explicitly simulated and restores the prior demo signal state; no real traffic signal is controlled and no emergency priority is requested.

No physical sensors are connected. The Sensors & Analytics tab checks backend/model health and can send an explicitly simulated event to `POST /api/demo/events`; the backend does not persist or broadcast these events.

No real sensor gateway is connected. Hardware sensor messages need an authorized ingestion service before they can appear as live events. Keep traffic-provider secrets server-side; only public client configuration belongs in Vite environment variables.
Scoring weights/profiles: `src/lib/routing.ts`.

## Production limitations
This repository is not production-ready for multi-user or municipal operation: there is no authentication, role-based authorization, central report database, audit log, repair-worker workflow, protected file storage, sensor gateway, offline server-sync queue, or deployment manifest. Road reports and status edits are browser-local and must not be treated as official verification or repair records. Configure CORS to exact trusted origins and terminate TLS at a trusted reverse proxy before exposing the API. Do not deploy the demo endpoint as an operational sensor-ingestion service.
