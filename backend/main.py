
from datetime import datetime, timezone
import math
import os
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4

import cv2
import httpx
import numpy as np
import onnxruntime as ort

from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field
from backend.road_damage import load_road_model, run_road_detection

MAX_IMAGE_BYTES = 10 * 1024 * 1024
TOMTOM_API_KEY = (os.getenv("TOMTOM_API_KEY") or "").strip() or None
ALLOWED_IMAGE_TYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
}

MODEL_PATH = (
    Path(__file__).resolve().parent.parent
    / "models"
    / "yolo11n.onnx"
)

INPUT_WIDTH = 640
INPUT_HEIGHT = 480
CONFIDENCE_THRESHOLD = 0.25
NMS_THRESHOLD = 0.45

COCO_CLASSES = [
    "person", "bicycle", "car", "motorcycle", "airplane",
    "bus", "train", "truck", "boat", "traffic light",
    "fire hydrant", "stop sign", "parking meter", "bench",
    "bird", "cat", "dog", "horse", "sheep", "cow",
    "elephant", "bear", "zebra", "giraffe", "backpack",
    "umbrella", "handbag", "tie", "suitcase", "frisbee",
    "skis", "snowboard", "sports ball", "kite",
    "baseball bat", "baseball glove", "skateboard",
    "surfboard", "tennis racket", "bottle", "wine glass",
    "cup", "fork", "knife", "spoon", "bowl", "banana",
    "apple", "sandwich", "orange", "broccoli", "carrot",
    "hot dog", "pizza", "donut", "cake", "chair", "couch",
    "potted plant", "bed", "dining table", "toilet",
    "tv", "laptop", "mouse", "remote", "keyboard",
    "cell phone", "microwave", "oven", "toaster", "sink",
    "refrigerator", "book", "clock", "vase", "scissors",
    "teddy bear", "hair drier", "toothbrush",
]

app = FastAPI(title="AccessIQ API", version="1.0.0")

cors_origins_setting = os.getenv("ACCESSIQ_CORS_ORIGINS")
cors_origins = (
    [origin.strip().rstrip("/") for origin in cors_origins_setting.split(",") if origin.strip()]
    if cors_origins_setting is not None
    else ["http://localhost:5173", "http://127.0.0.1:5173"]
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


# Load the ONNX model without importing PyTorch.
model = None
model_error = None

try:
    if not MODEL_PATH.is_file():
        raise FileNotFoundError(
            f"Model not found: {MODEL_PATH}"
        )

    model = ort.InferenceSession(
        str(MODEL_PATH),
        providers=["CPUExecutionProvider"],
    )
except Exception as exc:
    model_error = str(exc)


# Load dedicated road-damage model.
road_model = None
road_model_error = None
road_model_classes = []

try:
    road_model, road_model_classes = load_road_model()
except Exception as exc:
    road_model_error = str(exc)
class Coordinates(BaseModel):
    model_config = ConfigDict(extra="forbid")
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class DemoEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    event_id: UUID = Field(default_factory=uuid4)
    type: Literal[
        "obstacle_detected",
        "obstacle_reported",
        "sensor_disconnected",
        "gps_unavailable",
        "route_status_changed",
    ]
    source: Literal["simulated"] = "simulated"
    occurred_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc)
    )
    location: Coordinates | None = None
    distance_cm: float | None = Field(
        default=None, ge=0, le=10000
    )
    severity: Literal[
        "critical", "important", "informational"
    ] = "informational"


@app.get("/")
def home():
    return {
        "message": "AccessIQ Backend API is running",
        "status": "ok",
        "docs": "/docs",
    }


@app.get("/health")
def health():
    return {
        "status": "ok",
        "vision": {
            "available": model is not None,
            "mode": "onnx" if model is not None else "unavailable",
            "message": (
                "YOLO ONNX model loaded successfully."
                if model is not None
                else model_error
            ),
        },
        "road_damage": {
            "available": road_model is not None,
            "classes": road_model_classes,
            "message": (
                "Road damage ONNX model loaded successfully."
                if road_model is not None
                else road_model_error
            ),
        },
        "traffic": {
            "available": bool(TOMTOM_API_KEY),
            "provider": "TomTom" if TOMTOM_API_KEY else None,
            "message": (
                "TomTom traffic provider configured."
                if TOMTOM_API_KEY
                else "Set TOMTOM_API_KEY in the backend environment to enable live traffic."
            ),
        },
        "ambulance_detection": {
            "available": False,
            "message": (
                "The included COCO model has no ambulance class. "
                "A purpose-trained detector or authorized emergency feed is required."
            ),
        },
    }


def require_tomtom_key() -> str:
    if not TOMTOM_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="Live traffic is not configured. Set TOMTOM_API_KEY on the backend.",
        )
    return TOMTOM_API_KEY


async def tomtom_get(client: httpx.AsyncClient, url: str, params: dict):
    try:
        response = await client.get(url, params=params)
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=502,
            detail="Could not connect to the TomTom traffic provider.",
        ) from exc

    if response.status_code in (401, 403):
        raise HTTPException(
            status_code=502,
            detail="TomTom rejected the configured traffic credentials.",
        )
    if response.is_error:
        raise HTTPException(
            status_code=502,
            detail=f"TomTom traffic provider returned status {response.status_code}.",
        )
    try:
        return response.json()
    except ValueError as exc:
        raise HTTPException(
            status_code=502,
            detail="TomTom returned an invalid response.",
        ) from exc


def first_traffic_coordinate(coordinates):
    current = coordinates
    while isinstance(current, list) and current:
        if (
            len(current) >= 2
            and isinstance(current[0], (int, float))
            and isinstance(current[1], (int, float))
        ):
            return {
                "lat": float(current[1]),
                "lng": float(current[0]),
            }
        current = current[0]
    return None


@app.get("/api/traffic/nearby")
async def traffic_nearby(
    lat: float = Query(ge=-90, le=90),
    lng: float = Query(ge=-180, le=180),
    radius_km: float = Query(default=2, gt=0, le=20),
):
    api_key = require_tomtom_key()
    latitude_delta = radius_km / 111.0
    longitude_delta = radius_km / (111.32 * max(0.01, math.cos(math.radians(lat))))
    west = max(-180.0, lng - longitude_delta)
    east = min(180.0, lng + longitude_delta)
    south = max(-90.0, lat - latitude_delta)
    north = min(90.0, lat + latitude_delta)
    base = "https://api.tomtom.com"

    async with httpx.AsyncClient(timeout=12) as client:
        flow = await tomtom_get(
            client,
            f"{base}/traffic/services/4/flowSegmentData/absolute/10/json",
            {
                "key": api_key,
                "point": f"{lat},{lng}",
                "unit": "KMPH",
            },
        )
        incident_data = await tomtom_get(
            client,
            f"{base}/traffic/services/5/incidentDetails",
            {
                "key": api_key,
                "bbox": f"{west},{south},{east},{north}",
                "fields": "{incidents{type,geometry{type,coordinates},properties{iconCategory,magnitudeOfDelay,events{description},delay}}}",
                "language": "en-US",
                "timeValidityFilter": "present",
            },
        )

    flow_segment = flow.get("flowSegmentData")
    if not isinstance(flow_segment, dict):
        raise HTTPException(
            status_code=502,
            detail="TomTom did not return traffic flow for this location.",
        )

    try:
        current_speed = float(flow_segment["currentSpeed"])
        free_flow_speed = float(flow_segment["freeFlowSpeed"])
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=502,
            detail="TomTom returned incomplete traffic speed data.",
        ) from exc

    ratio = current_speed / free_flow_speed if free_flow_speed > 0 else None
    congestion = (
        "unknown" if ratio is None
        else "heavy" if ratio < 0.3
        else "moderate" if ratio < 0.65
        else "light"
    )
    if not isinstance(incident_data, dict):
        raise HTTPException(status_code=502, detail="TomTom returned invalid incident data.")
    incident_items = incident_data.get("incidents") or []
    if not isinstance(incident_items, list):
        raise HTTPException(status_code=502, detail="TomTom returned invalid incident data.")

    incidents = []
    for index, incident in enumerate(incident_items):
        if not isinstance(incident, dict):
            continue
        properties = incident.get("properties") or {}
        if not isinstance(properties, dict):
            properties = {}
        events = properties.get("events") or []
        if not isinstance(events, list):
            events = []
        first_event = events[0] if events and isinstance(events[0], dict) else {}
        delay_seconds = properties.get("delay")
        if not isinstance(delay_seconds, (int, float)):
            delay_seconds = None
        incidents.append({
            "id": str(incident.get("id", index)),
            "category": properties.get("iconCategory"),
            "description": first_event.get("description", "Traffic incident"),
            "delay_seconds": delay_seconds,
            "location": first_traffic_coordinate(
                (incident.get("geometry") or {}).get("coordinates")
            ),
        })

    return {
        "provider": "TomTom",
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "flow": {
            "current_speed_kmh": current_speed,
            "free_flow_speed_kmh": free_flow_speed,
            "confidence": flow_segment.get("confidence"),
            "road_closed": bool(flow_segment.get("roadClosure", False)),
            "congestion": congestion,
            "location": {"lat": lat, "lng": lng},
        },
        "incidents": incidents,
    }


@app.get("/api/traffic/routes")
async def traffic_routes(
    origin_lat: float = Query(ge=-90, le=90),
    origin_lng: float = Query(ge=-180, le=180),
    destination_lat: float = Query(ge=-90, le=90),
    destination_lng: float = Query(ge=-180, le=180),
):
    api_key = require_tomtom_key()
    locations = (
        f"{origin_lat},{origin_lng}:"
        f"{destination_lat},{destination_lng}"
    )
    url = f"https://api.tomtom.com/routing/1/calculateRoute/{locations}/json"
    async with httpx.AsyncClient(timeout=15) as client:
        data = await tomtom_get(
            client,
            url,
            {
                "key": api_key,
                "traffic": "true",
                "routeType": "fastest",
                "maxAlternatives": 2,
                "computeTravelTimeFor": "all",
                "instructionsType": "text",
                "language": "en-US",
            },
        )

    if not isinstance(data, dict) or not isinstance(data.get("routes"), list):
        raise HTTPException(status_code=502, detail="TomTom returned invalid route data.")

    normalized_routes = []
    for index, route in enumerate(data["routes"]):
        if not isinstance(route, dict):
            continue
        summary = route.get("summary") or {}
        if not isinstance(summary, dict):
            continue
        route_legs = route.get("legs") or []
        if not isinstance(route_legs, list):
            continue
        points = [
            [point["latitude"], point["longitude"]]
            for leg in route_legs
            if isinstance(leg, dict)
            for point in (leg.get("points") or [])
            if isinstance(point, dict)
            and isinstance(point.get("latitude"), (int, float))
            and isinstance(point.get("longitude"), (int, float))
        ]
        if len(points) < 2:
            continue

        steps = []
        guidance = route.get("guidance") or {}
        if not isinstance(guidance, dict):
            guidance = {}
        instructions = guidance.get("instructions") or []
        if not isinstance(instructions, list):
            instructions = []
        for instruction in instructions:
            if not isinstance(instruction, dict):
                continue
            point = instruction.get("point") or {}
            if not isinstance(point, dict):
                continue
            if not isinstance(point.get("latitude"), (int, float)) or not isinstance(point.get("longitude"), (int, float)):
                continue
            steps.append({
                "instruction": instruction.get("message") or instruction.get("instruction", "Continue"),
                "location": [point["latitude"], point["longitude"]],
                "distance_m": instruction.get("routeOffsetInMeters", 0),
            })

        normalized_routes.append({
            "id": f"tomtom-{index + 1}",
            "name": f"Traffic-aware route {index + 1}",
            "distance_m": summary.get("lengthInMeters", 0),
            "duration_seconds": summary.get("travelTimeInSeconds", 0),
            "traffic_delay_seconds": summary.get("trafficDelayInSeconds", 0),
            "path": points,
            "steps": steps,
        })

    if not normalized_routes:
        raise HTTPException(
            status_code=502,
            detail="TomTom did not return a usable traffic-aware route.",
        )

    return {
        "provider": "TomTom",
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "routes": normalized_routes,
    }


@app.post("/api/demo/events", status_code=202)
def accept_demo_event(event: DemoEvent):
    return {
        "event": event.model_dump(mode="json"),
        "delivery": "accepted for demo; not persisted or broadcast",
    }


def run_detection(image_bytes: bytes):
    if model is None:
        raise HTTPException(
            status_code=503,
            detail="YOLO ONNX model is unavailable.",
        )

    image_array = np.frombuffer(image_bytes, dtype=np.uint8)
    image = cv2.imdecode(image_array, cv2.IMREAD_COLOR)

    if image is None:
        raise HTTPException(
            status_code=415,
            detail="Could not decode the uploaded image.",
        )

    original_height, original_width = image.shape[:2]

    resized = cv2.resize(
        image,
        (INPUT_WIDTH, INPUT_HEIGHT),
    )

    rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB)

    tensor = (
        np.transpose(rgb, (2, 0, 1))
        .astype(np.float32)
        / 255.0
    )

    tensor = np.expand_dims(tensor, axis=0)

    input_name = model.get_inputs()[0].name
    raw_output = model.run(
        None,
        {input_name: tensor},
    )[0]

    predictions = raw_output[0].T

    boxes_by_class = {}

    scale_x = original_width / INPUT_WIDTH
    scale_y = original_height / INPUT_HEIGHT

    for prediction in predictions:
        center_x, center_y, width, height = prediction[:4]

        class_scores = prediction[4:]
        class_id = int(np.argmax(class_scores))
        confidence = float(class_scores[class_id])

        if confidence < CONFIDENCE_THRESHOLD:
            continue

        if class_id >= len(COCO_CLASSES):
            continue

        x1 = (center_x - width / 2) * scale_x
        y1 = (center_y - height / 2) * scale_y
        box_width = width * scale_x
        box_height = height * scale_y

        x1 = max(0, min(float(x1), original_width))
        y1 = max(0, min(float(y1), original_height))
        box_width = max(
            0,
            min(float(box_width), original_width - x1),
        )
        box_height = max(
            0,
            min(float(box_height), original_height - y1),
        )

        if box_width <= 0 or box_height <= 0:
            continue

        box = [
            int(x1),
            int(y1),
            int(box_width),
            int(box_height),
        ]

        boxes_by_class.setdefault(class_id, []).append(
            (box, confidence)
        )

    results = []

    # Apply NMS separately for each class.
    for class_id, detections in boxes_by_class.items():
        boxes = [item[0] for item in detections]
        scores = [item[1] for item in detections]

        selected = cv2.dnn.NMSBoxes(
            boxes,
            scores,
            CONFIDENCE_THRESHOLD,
            NMS_THRESHOLD,
        )

        if len(selected) == 0:
            continue

        for index in np.array(selected).flatten():
            x, y, width, height = boxes[int(index)]
            confidence = scores[int(index)]

            results.append({
                "cls": COCO_CLASSES[class_id],
                "box": [
                    round(x / original_width * 100, 2),
                    round(y / original_height * 100, 2),
                    round(width / original_width * 100, 2),
                    round(height / original_height * 100, 2),
                ],
                "confidence": round(confidence, 4),
            })

    results.sort(
        key=lambda item: item["confidence"],
        reverse=True,
    )

    return results[:100]


@app.post("/detect")
async def detect(file: UploadFile = File(...)):
    if file.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(
            status_code=415,
            detail="Upload a JPEG, PNG, or WebP image.",
        )

    try:
        image_bytes = await file.read(MAX_IMAGE_BYTES + 1)
    finally:
        await file.close()

    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Image exceeds the 10 MB limit.",
        )

    valid_signature = (
        file.content_type == "image/jpeg"
        and image_bytes.startswith(b"\xff\xd8\xff")
    ) or (
        file.content_type == "image/png"
        and image_bytes.startswith(b"\x89PNG\r\n\x1a\n")
    ) or (
        file.content_type == "image/webp"
        and image_bytes.startswith(b"RIFF")
        and image_bytes[8:12] == b"WEBP"
    )

    if not valid_signature:
        raise HTTPException(
            status_code=415,
            detail="File content does not match its image type.",
        )

    return run_detection(image_bytes)

@app.post("/detect/road-damage")
async def detect_road_damage(file: UploadFile = File(...)):
    if file.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(
            status_code=415,
            detail="Upload a JPEG, PNG, or WebP image.",
        )

    try:
        image_bytes = await file.read(MAX_IMAGE_BYTES + 1)
    finally:
        await file.close()

    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Image exceeds the 10 MB limit.",
        )

    valid_signature = (
        file.content_type == "image/jpeg"
        and image_bytes.startswith(b"\xff\xd8\xff")
    ) or (
        file.content_type == "image/png"
        and image_bytes.startswith(b"\x89PNG\r\n\x1a\n")
    ) or (
        file.content_type == "image/webp"
        and image_bytes.startswith(b"RIFF")
        and image_bytes[8:12] == b"WEBP"
    )

    if not valid_signature:
        raise HTTPException(
            status_code=415,
            detail="File content does not match its image type.",
        )

    results = run_road_detection(
        image_bytes,
        road_model,
        road_model_classes,
    )

    return {
        "status": "success",
        "model": "road-damage-onnx",
        "total_detections": len(results),
        "detections": results,
    }

