
import ast
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from fastapi import HTTPException


MODEL_PATH = (
    Path(__file__).resolve().parent.parent
    / "models"
    / "road-damage"
    / "road-damage.onnx"
)

INPUT_SIZE = 640
CONFIDENCE_THRESHOLD = 0.25
NMS_THRESHOLD = 0.45

CLASS_NAMES = [
    "Longitudinal Crack",
    "Transverse Crack",
    "Alligator Crack",
    "Pothole",
    "Other",
]


def load_road_model():
    if not MODEL_PATH.is_file():
        raise FileNotFoundError(str(MODEL_PATH))

    session = ort.InferenceSession(
        str(MODEL_PATH),
        providers=["CPUExecutionProvider"],
    )

    metadata = session.get_modelmeta().custom_metadata_map
    names = metadata.get("names")

    if names:
        parsed = ast.literal_eval(names)
        labels = [parsed[i] for i in range(len(parsed))]
    else:
        labels = CLASS_NAMES

    return session, labels


def run_road_detection(image_bytes, session, labels):
    if session is None:
        raise HTTPException(
            status_code=503,
            detail="Road damage model unavailable."
        )

    image = cv2.imdecode(
        np.frombuffer(image_bytes, dtype=np.uint8),
        cv2.IMREAD_COLOR,
    )

    if image is None:
        raise HTTPException(
            status_code=415,
            detail="Invalid image."
        )

    original_height, original_width = image.shape[:2]

    scale = min(
        INPUT_SIZE / original_width,
        INPUT_SIZE / original_height,
    )

    new_width = round(original_width * scale)
    new_height = round(original_height * scale)

    resized = cv2.resize(
        image,
        (new_width, new_height),
    )

    canvas = np.full(
        (INPUT_SIZE, INPUT_SIZE, 3),
        114,
        dtype=np.uint8,
    )

    pad_x = (INPUT_SIZE - new_width) // 2
    pad_y = (INPUT_SIZE - new_height) // 2

    canvas[
        pad_y:pad_y + new_height,
        pad_x:pad_x + new_width
    ] = resized

    rgb = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB)

    tensor = np.transpose(
        rgb.astype(np.float32) / 255.0,
        (2, 0, 1),
    )[None, ...]

    input_name = session.get_inputs()[0].name
    output = session.run(
        None,
        {input_name: tensor},
    )[0]

    predictions = output[0].T

    boxes_by_class = {}

    for prediction in predictions:
        cx, cy, width, height = prediction[:4]

        scores = prediction[4:]
        class_id = int(np.argmax(scores))
        confidence = float(scores[class_id])

        if confidence < CONFIDENCE_THRESHOLD:
            continue

        if class_id >= len(labels):
            continue

        x1 = (cx - width / 2 - pad_x) / scale
        y1 = (cy - height / 2 - pad_y) / scale
        x2 = (cx + width / 2 - pad_x) / scale
        y2 = (cy + height / 2 - pad_y) / scale

        x1 = max(0, min(float(x1), original_width))
        y1 = max(0, min(float(y1), original_height))
        x2 = max(0, min(float(x2), original_width))
        y2 = max(0, min(float(y2), original_height))

        box_width = x2 - x1
        box_height = y2 - y1

        if box_width <= 1 or box_height <= 1:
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
            x, y, w, h = boxes[int(index)]

            results.append({
                "cls": labels[class_id],
                "box": [
                    round(x / original_width * 100, 2),
                    round(y / original_height * 100, 2),
                    round(w / original_width * 100, 2),
                    round(h / original_height * 100, 2),
                ],
                "confidence": round(
                    scores[int(index)], 4
                ),
            })

    results.sort(
        key=lambda item: item["confidence"],
        reverse=True,
    )

    return results[:100]
