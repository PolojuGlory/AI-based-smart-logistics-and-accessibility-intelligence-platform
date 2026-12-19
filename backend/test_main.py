from fastapi.testclient import TestClient

import main as backend_main
from main import app

client = TestClient(app)


def test_health_reports_loaded_vision_models():
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json()["vision"]["available"] is True
    assert response.json()["road_damage"]["available"] is True


def test_demo_event_is_explicitly_simulated():
    response = client.post(
        "/api/demo/events",
        json={
            "type": "obstacle_detected",
            "location": {"lat": 16.5, "lng": 80.6},
            "distance_cm": 42,
        },
    )

    assert response.status_code == 202
    assert response.json()["event"]["source"] == "simulated"
    assert "not persisted or broadcast" in response.json()["delivery"]


def test_demo_event_rejects_invalid_coordinates():
    response = client.post(
        "/api/demo/events",
        json={
            "type": "obstacle_detected",
            "location": {"lat": 91, "lng": 80.6},
        },
    )

    assert response.status_code == 422


def test_detection_rejects_invalid_image_content():
    response = client.post(
        "/detect",
        files={"file": ("sample.png", b"\x89PNG\r\n\x1a\nimage-data", "image/png")},
    )

    assert response.status_code == 415
    assert "Could not decode" in response.json()["detail"]


def test_traffic_endpoints_require_a_server_side_provider_key(monkeypatch):
    monkeypatch.setattr(backend_main, "TOMTOM_API_KEY", None)

    nearby = client.get("/api/traffic/nearby", params={"lat": 16.5, "lng": 80.6})
    routes = client.get(
        "/api/traffic/routes",
        params={
            "origin_lat": 16.5,
            "origin_lng": 80.6,
            "destination_lat": 16.51,
            "destination_lng": 80.61,
        },
    )

    assert nearby.status_code == 503
    assert routes.status_code == 503
