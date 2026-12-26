"""CPU-first Vigil worker. YOLO loads lazily. Action stays cascade-gated."""

from __future__ import annotations

import os
import threading
import time
from typing import Any

# Fail-fast RTSP so a missing live camera cannot hold ffmpeg for 30s and stall FIND.
os.environ.setdefault(
    "OPENCV_FFMPEG_CAPTURE_OPTIONS",
    "rtsp_transport;tcp|stimeout;2000000|rw_timeout;2000000|fflags;nobuffer|max_delay;500000",
)

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from .cascade import should_run_action, should_run_pose

WORKER_BUILD = "m3-perception-exp-v1"
WORKER_CAPABILITIES = ["motion", "detect", "detect-batch", "track", "track-interval", "pose", "embed", "detect-imgsz", "detect-tiles"]
ANALYSIS_VERSION = "yolo26n/bytetrack"
DEFAULT_IMGSZ = 640
SUPPORTED_IMGSZ = (640, 960, 1280)
KEEP_CLASSES = {
    "person",
    "car",
    "truck",
    "bus",
    "motorcycle",
    "bicycle",
    "backpack",
    "handbag",
    "suitcase",
    "dog",
    "cat",
    "horse",
    "bird",
}

app = FastAPI(title="Vigil CV Worker", version=WORKER_BUILD)

from .sport_reid import router as _sport_reid_router  # noqa: E402

app.include_router(_sport_reid_router)
_model = None
_inference_lock = threading.Lock()


@app.middleware("http")
async def _require_worker_token(request: Request, call_next):
    token = os.environ.get("VIGIL_WORKER_TOKEN", "").strip()
    if not token or request.url.path == "/health":
        return await call_next(request)
    if request.headers.get("x-vigil-worker-token") != token:
        return JSONResponse({"detail": "worker token required"}, status_code=401)
    return await call_next(request)


class MotionRequest(BaseModel):
    cameraId: str
    previous: list[int] = []
    current: list[int] = []


class DetectRequest(BaseModel):
    cameraId: str
    image_b64: str | None = None
    video_path: str | None = None
    at_second: float | None = None
    conf: float = 0.25
    max_det: int = 20
    imgsz: int = 640
    keep_extra: list[str] | None = None
    tiles: int | None = None
    overlap: float = 0.0


class DetectBatchItem(BaseModel):
    image_b64: str


class DetectBatchRequest(BaseModel):
    cameraId: str
    images: list[DetectBatchItem]
    conf: float = 0.25
    max_det: int = 20
    imgsz: int = 640
    keep_extra: list[str] | None = None


class DetectTilesRequest(BaseModel):
    cameraId: str
    image_b64: str | None = None
    video_path: str | None = None
    at_second: float | None = None
    conf: float = 0.25
    max_det: int = 50
    imgsz: int = 640
    cols: int = 2
    rows: int = 2
    overlap: float = 0.15
    keep_extra: list[str] | None = None


class TrackRequest(BaseModel):
    cameraId: str
    detections: list[dict] = []
    image_b64: str | None = None
    video_path: str | None = None
    at_second: float | None = None
    start_seconds: float | None = None
    end_seconds: float | None = None
    fps: float | None = None
    conf: float = 0.25
    persist_id: str | None = None


class PoseRequest(BaseModel):
    cameraId: str
    trackId: str


class ActionRequest(BaseModel):
    model: str
    cameraId: str
    trackIds: list[str] = []
    frames: int = 32
    startedAt: str | None = None
    proximity: bool = False
    velocitySpike: bool = False
    zonePriority: bool = False


class EmbedRequest(BaseModel):
    image_b64: str
    region: str | None = "whole_body"


def _yolo():
    global _model
    if _model is not None:
        return _model
    from ultralytics import YOLO

    name = os.environ.get("VIGIL_DETECTOR_WEIGHTS", "yolo26n.pt")
    try:
        _model = YOLO(name)
    except Exception:
        _model = YOLO("yolo11n.pt")
    return _model


def _predict(model, **kwargs):
    with _inference_lock:
        return next(iter(model.predict(**kwargs)))


def _predict_many(model, source, **kwargs):
    with _inference_lock:
        return list(model.predict(source=source, **kwargs))


def _b64_bytes(image_b64: str) -> bytes:
    import base64

    raw = image_b64.strip()
    if raw.startswith("data:") and "," in raw:
        raw = raw.split(",", 1)[1]
    return base64.b64decode(raw)


def _decode_bgr(image_b64: str):
    import cv2
    import numpy as np

    arr = np.frombuffer(_b64_bytes(image_b64), dtype=np.uint8)
    if arr.size == 0:
        return None
    return cv2.imdecode(arr, cv2.IMREAD_COLOR)


def _resolve_imgsz(requested: int) -> tuple[int | None, str]:
    try:
        value = int(requested)
    except (TypeError, ValueError):
        return None, "imgsz_not_int"
    if value in SUPPORTED_IMGSZ:
        return value, "ok"
    return None, f"unsupported_imgsz:{value}"


def _effective_imgsz(model, passed: int) -> int:
    pred = getattr(model, "predictor", None)
    arg = getattr(getattr(pred, "args", None), "imgsz", None) if pred is not None else None
    if isinstance(arg, (list, tuple)) and arg:
        return int(max(int(v) for v in arg))
    if arg is not None:
        return int(arg)
    return int(passed)


def _boxes_from_result(result, keep_extra: list[str] | None = None) -> tuple[list[dict[str, Any]], int]:
    names = result.names
    keep = set(KEEP_CLASSES)
    if keep_extra:
        keep.update(name for name in keep_extra if isinstance(name, str) and name.strip())
    detections: list[dict[str, Any]] = []
    raw_count = 0
    if result.boxes is not None:
        raw_count = len(result.boxes)
        for box in result.boxes:
            name = names.get(int(box.cls[0]), "")
            if name not in keep:
                continue
            detections.append(
                {
                    "className": name,
                    "confidence": round(float(box.conf[0]), 3),
                    "bbox": [round(float(v), 4) for v in box.xyxyn[0].tolist()],
                }
            )
    return detections, raw_count


def _inference_payload(
    *,
    camera_id: str,
    requested_imgsz: int,
    effective_imgsz: int | None,
    detections: list[dict[str, Any]],
    orig_shape: list[int] | None = None,
    decoded_shape: list[int] | None = None,
    experiment_invalid: bool = False,
    reason: str | None = None,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "cameraId": camera_id,
        "timestamp": time.time(),
        "detections": detections,
        "worker_build": WORKER_BUILD,
        "supported_inference_options": {"imgsz": list(SUPPORTED_IMGSZ), "detect_tiles": True},
        "default_imgsz": DEFAULT_IMGSZ,
        "requested_imgsz": requested_imgsz,
        "effective_imgsz": effective_imgsz,
        "orig_shape": orig_shape,
        "decoded_shape": decoded_shape,
        "device": os.environ.get("LIVE_INFERENCE_MODE", "cpu"),
        "precision": "fp32",
        "inference_ok": (not experiment_invalid) and effective_imgsz is not None and effective_imgsz == requested_imgsz,
        "experiment_invalid": experiment_invalid,
        "reason": reason,
    }
    if extra:
        payload.update(extra)
    return payload


def _invalid_imgsz(camera_id: str, requested: int, reason: str):
    return JSONResponse(
        _inference_payload(
            camera_id=camera_id,
            requested_imgsz=requested,
            effective_imgsz=None,
            detections=[],
            experiment_invalid=True,
            reason=reason,
        ),
        status_code=422,
    )


def _load_frame_bgr(image_b64: str | None, video_path: str | None, at_second: float | None, camera_id: str):
    import cv2

    if image_b64:
        frame = _decode_bgr(image_b64)
        if frame is None:
            return None, "invalid_image"
        return frame, None
    if video_path and at_second is not None:
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            return None, "video_unreadable"
        cap.set(cv2.CAP_PROP_POS_MSEC, max(0.0, at_second) * 1000.0)
        ok, frame = cap.read()
        cap.release()
        if not ok:
            return None, "frame_seek_failed"
        return frame, None
    if video_path:
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            return None, "video_unreadable"
        ok, frame = cap.read()
        cap.release()
        if not ok:
            return None, "frame_read_failed"
        return frame, None
    return None, "no_frame"


def _tile_windows(height: int, width: int, cols: int, rows: int, overlap: float) -> list[dict[str, Any]]:
    cols = max(1, min(int(cols), 8))
    rows = max(1, min(int(rows), 8))
    overlap = max(0.0, min(float(overlap), 0.45))
    tile_w = min(1.0, 1 / cols + overlap / max(cols, 1))
    tile_h = min(1.0, 1 / rows + overlap / max(rows, 1))
    windows: list[dict[str, Any]] = []
    for row in range(rows):
        for col in range(cols):
            x = 0.0 if cols <= 1 else (col / (cols - 1)) * (1 - tile_w)
            y = 0.0 if rows <= 1 else (row / (rows - 1)) * (1 - tile_h)
            x0 = max(0, int(round(x * width)))
            y0 = max(0, int(round(y * height)))
            x1 = min(width, int(round((x + tile_w) * width)))
            y1 = min(height, int(round((y + tile_h) * height)))
            if x1 <= x0 or y1 <= y0:
                continue
            windows.append(
                {
                    "tile_id": f"t{col}x{row}",
                    "x": x,
                    "y": y,
                    "w": tile_w,
                    "h": tile_h,
                    "x0": x0,
                    "y0": y0,
                    "x1": x1,
                    "y1": y1,
                    "overlap": overlap,
                }
            )
    return windows


def _map_tile_box(local: list[float], window: dict[str, Any], frame_w: int, frame_h: int) -> list[float]:
    tw = max(1, window["x1"] - window["x0"])
    th = max(1, window["y1"] - window["y0"])
    return [
        round((window["x0"] + local[0] * tw) / frame_w, 4),
        round((window["y0"] + local[1] * th) / frame_h, 4),
        round((window["x0"] + local[2] * tw) / frame_w, 4),
        round((window["y0"] + local[3] * th) / frame_h, 4),
    ]


def _dedupe_mapped_boxes(rows: list[dict[str, Any]], threshold: float = 0.35) -> list[dict[str, Any]]:
    """Suppress same-class duplicates created where overlapping tiles see one object."""
    kept: list[dict[str, Any]] = []
    for row in sorted(rows, key=lambda item: float(item.get("confidence", 0.0)), reverse=True):
        box = row.get("bbox")
        if not isinstance(box, list) or len(box) != 4:
            continue
        x1, y1, x2, y2 = [float(value) for value in box]
        area = max(0.0, x2 - x1) * max(0.0, y2 - y1)
        duplicate = False
        for prior in kept:
            if prior.get("className") != row.get("className"):
                continue
            other = prior["bbox"]
            ix1, iy1 = max(x1, other[0]), max(y1, other[1])
            ix2, iy2 = min(x2, other[2]), min(y2, other[3])
            intersection = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
            other_area = max(0.0, other[2] - other[0]) * max(0.0, other[3] - other[1])
            union = area + other_area - intersection
            if union > 0 and intersection / union >= threshold:
                duplicate = True
                break
        if not duplicate:
            kept.append(row)
    return kept


@app.get("/health")
def health():
    from . import watcher

    return {
        "ok": True,
        "gpu": False,
        "watching": watcher.watching(),
        "cascade": ["motion", "detect", "track", "pose", "action"],
        "capabilities": WORKER_CAPABILITIES,
        "build": WORKER_BUILD,
        "version": WORKER_BUILD,
        "tracker": "bytetrack",
        "analysis_version": ANALYSIS_VERSION,
        "mode": os.environ.get("LIVE_INFERENCE_MODE", "cpu"),
        "track_interval": True,
        "supported_inference_options": {
            "imgsz": list(SUPPORTED_IMGSZ),
            "detect_tiles": True,
            "overlap": [0.0, 0.1, 0.2, 0.25],
        },
        "default_imgsz": DEFAULT_IMGSZ,
    }


@app.post("/motion")
def motion(body: MotionRequest):
    if not body.previous or not body.current:
        return {"cameraId": body.cameraId, "triggered": False, "changedAreaRatio": 0, "magnitude": 0}
    length = min(len(body.previous), len(body.current))
    changed = 0
    total = 0.0
    for i in range(length):
        delta = abs(body.current[i] - body.previous[i])
        total += delta
        if delta > 8:
            changed += 1
    ratio = changed / max(length, 1)
    return {
        "cameraId": body.cameraId,
        "timestamp": time.time(),
        "changedAreaRatio": round(ratio, 4),
        "magnitude": round(total / max(length, 1), 2),
        "triggered": ratio >= 0.012,
    }


@app.post("/detect")
def detect(body: DetectRequest):
    requested = int(body.imgsz) if body.imgsz is not None else DEFAULT_IMGSZ
    resolved, reason = _resolve_imgsz(requested)
    if resolved is None:
        return _invalid_imgsz(body.cameraId, requested, reason)
    if not body.image_b64 and not body.video_path:
        return _inference_payload(
            camera_id=body.cameraId,
            requested_imgsz=requested,
            effective_imgsz=None,
            detections=[],
            experiment_invalid=True,
            reason="no_frame",
        )
    frame, load_reason = _load_frame_bgr(body.image_b64, body.video_path, body.at_second, body.cameraId)
    if frame is None:
        return JSONResponse(
            _inference_payload(
                camera_id=body.cameraId,
                requested_imgsz=requested,
                effective_imgsz=None,
                detections=[],
                experiment_invalid=True,
                reason=load_reason or "invalid_image",
            ),
            status_code=422,
        )
    model = _yolo()
    conf = max(0.03, min(float(body.conf), 0.9))
    max_det = max(1, min(int(body.max_det), 50))
    result = _predict(model, source=frame, verbose=False, conf=conf, imgsz=resolved, max_det=max_det)
    effective = _effective_imgsz(model, resolved)
    detections, raw_count = _boxes_from_result(result, body.keep_extra)
    orig = list(result.orig_shape) if getattr(result, "orig_shape", None) is not None else [int(frame.shape[0]), int(frame.shape[1])]
    decoded = [int(frame.shape[0]), int(frame.shape[1]), int(frame.shape[2])]
    invalid = effective != requested
    payload = _inference_payload(
        camera_id=body.cameraId,
        requested_imgsz=requested,
        effective_imgsz=effective,
        detections=[] if invalid else detections,
        orig_shape=orig,
        decoded_shape=decoded,
        experiment_invalid=invalid,
        reason="requested_imgsz_ne_effective_imgsz" if invalid else None,
        extra={"raw_detection_count": raw_count, "post_threshold_count": 0 if invalid else len(detections)},
    )
    if invalid:
        return JSONResponse(payload, status_code=422)
    return payload


@app.post("/detect-batch")
def detect_batch(body: DetectBatchRequest):
    requested = int(body.imgsz) if body.imgsz is not None else DEFAULT_IMGSZ
    resolved, reason = _resolve_imgsz(requested)
    if resolved is None:
        return _invalid_imgsz(body.cameraId, requested, reason)
    images = body.images[:8]
    if not images:
        return {"cameraId": body.cameraId, "frames": []}
    loaded: list[Any] = []
    for item in images:
        frame, load_reason = _load_frame_bgr(item.image_b64, None, None, body.cameraId)
        loaded.append((frame, load_reason))
    model = _yolo()
    conf = max(0.03, min(float(body.conf), 0.9))
    max_det = max(1, min(int(body.max_det), 50))
    valid = [index for index, (frame, _) in enumerate(loaded) if frame is not None]
    predicted: dict[int, Any] = {}
    if valid:
        results = _predict_many(
            model,
            [loaded[index][0] for index in valid],
            verbose=False,
            conf=conf,
            imgsz=resolved,
            max_det=max_det,
        )
        for index, result in zip(valid, results):
            predicted[index] = result
    frames_out = []
    for index, (frame, load_reason) in enumerate(loaded):
        if frame is None or index not in predicted:
            frames_out.append(
                _inference_payload(
                    camera_id=body.cameraId,
                    requested_imgsz=requested,
                    effective_imgsz=None,
                    detections=[],
                    experiment_invalid=True,
                    reason=load_reason or "no_frame",
                )
            )
            continue
        result = predicted[index]
        effective = _effective_imgsz(model, resolved)
        detections, raw_count = _boxes_from_result(result, body.keep_extra)
        orig = list(result.orig_shape) if getattr(result, "orig_shape", None) is not None else [int(frame.shape[0]), int(frame.shape[1])]
        decoded = [int(frame.shape[0]), int(frame.shape[1]), int(frame.shape[2])]
        invalid = effective != requested
        frames_out.append(
            _inference_payload(
                camera_id=body.cameraId,
                requested_imgsz=requested,
                effective_imgsz=effective,
                detections=[] if invalid else detections,
                orig_shape=orig,
                decoded_shape=decoded,
                experiment_invalid=invalid,
                reason="requested_imgsz_ne_effective_imgsz" if invalid else None,
                extra={"raw_detection_count": raw_count, "post_threshold_count": 0 if invalid else len(detections)},
            )
        )
    return {"cameraId": body.cameraId, "frames": frames_out}


@app.post("/detect-tiles")
def detect_tiles(body: DetectTilesRequest):
    requested = int(body.imgsz) if body.imgsz is not None else DEFAULT_IMGSZ
    resolved, reason = _resolve_imgsz(requested)
    if resolved is None:
        return _invalid_imgsz(body.cameraId, requested, reason)
    frame, load_reason = _load_frame_bgr(body.image_b64, body.video_path, body.at_second, body.cameraId)
    if frame is None:
        return JSONResponse(
            _inference_payload(
                camera_id=body.cameraId,
                requested_imgsz=requested,
                effective_imgsz=None,
                detections=[],
                experiment_invalid=True,
                reason=load_reason or "invalid_image",
            ),
            status_code=422,
        )
    height, width = int(frame.shape[0]), int(frame.shape[1])
    windows = _tile_windows(height, width, body.cols, body.rows, body.overlap)
    model = _yolo()
    conf = max(0.03, min(float(body.conf), 0.9))
    max_det = max(1, min(int(body.max_det), 50))
    tiles: list[dict[str, Any]] = []
    mapped: list[dict[str, Any]] = []
    effective_values: list[int] = []
    for window in windows:
        crop = frame[window["y0"] : window["y1"], window["x0"] : window["x1"]]
        result = _predict(model, source=crop, verbose=False, conf=conf, imgsz=resolved, max_det=max_det)
        effective = _effective_imgsz(model, resolved)
        effective_values.append(effective)
        local, raw_count = _boxes_from_result(result, body.keep_extra)
        global_boxes = []
        for det in local:
            mapped_box = {
                **det,
                "bbox": _map_tile_box(det["bbox"], window, width, height),
                "tile_id": window["tile_id"],
            }
            global_boxes.append(mapped_box)
            mapped.append(mapped_box)
        tiles.append(
            {
                "tile_id": window["tile_id"],
                "x": window["x"],
                "y": window["y"],
                "w": window["w"],
                "h": window["h"],
                "overlap": window["overlap"],
                "origin_px": [window["x0"], window["y0"]],
                "encoded_dimensions": [int(crop.shape[1]), int(crop.shape[0])],
                "worker_response_status": "ok",
                "raw_detection_count": raw_count,
                "post_threshold_count": len(local),
                "mapped_detection_count": len(global_boxes),
                "effective_imgsz": effective,
            }
        )
    mapped = _dedupe_mapped_boxes(mapped)
    effective = effective_values[0] if effective_values else resolved
    invalid = any(value != requested for value in effective_values)
    payload = _inference_payload(
        camera_id=body.cameraId,
        requested_imgsz=requested,
        effective_imgsz=effective,
        detections=[] if invalid else mapped,
        orig_shape=[height, width],
        decoded_shape=[height, width, int(frame.shape[2])],
        experiment_invalid=invalid,
        reason="requested_imgsz_ne_effective_imgsz" if invalid else None,
        extra={
            "tiles": tiles,
            "tile_count": len(tiles),
            "overlap": body.overlap,
            "cols": body.cols,
            "rows": body.rows,
            "raw_detection_count": sum(item["raw_detection_count"] for item in tiles),
            "post_threshold_count": 0 if invalid else len(mapped),
        },
    )
    if invalid:
        return JSONResponse(payload, status_code=422)
    return payload


def _frame_at(video_path: str, at_second: float, camera_id: str) -> str | None:
    import cv2
    from pathlib import Path

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return None
    cap.set(cv2.CAP_PROP_POS_MSEC, max(0.0, at_second) * 1000.0)
    ok, frame = cap.read()
    cap.release()
    if not ok:
        return None
    path = Path("/tmp") / f"{camera_id}-seek.jpg"
    cv2.imwrite(str(path), frame)
    return str(path)


@app.get("/preview/{camera_id}")
def preview(camera_id: str):
    from fastapi.responses import StreamingResponse

    from . import watcher

    return StreamingResponse(watcher.mjpeg(camera_id), media_type="multipart/x-mixed-replace; boundary=frame")


@app.on_event("startup")
async def _startup():
    from . import watcher

    watcher.start()


_KEEP = {
    "person",
    "car",
    "truck",
    "bus",
    "motorcycle",
    "bicycle",
    "backpack",
    "handbag",
    "suitcase",
    "dog",
    "cat",
    "horse",
    "bird",
}


def _track_keep(extra: list[str] | None = None) -> set[str]:
    keep = set(_KEEP)
    if extra:
        keep.update(name for name in extra if isinstance(name, str) and name.strip())
    return keep


@app.post("/track")
def track(body: TrackRequest):
    """Real ByteTrack IDs across consecutive frames. Not biometric identity."""
    from .tracker import ANALYSIS_VERSION, live_tracker, serialize_tracks, update_tracks

    model = _yolo()
    source = None
    frame_img = None
    width = 1.0
    height = 1.0
    if body.image_b64:
        import base64
        import uuid
        from pathlib import Path

        path = Path("/tmp") / f"vigil-track-{body.cameraId or uuid.uuid4().hex}.jpg"
        path.write_bytes(base64.b64decode(body.image_b64))
        source = str(path)
    elif body.video_path:
        if body.at_second is not None:
            source = _frame_at(body.video_path, body.at_second, body.cameraId)
        else:
            source = body.video_path
    if not source and not body.detections:
        return {
            "cameraId": body.cameraId,
            "tracks": [],
            "detections": [],
            "analysis_version": ANALYSIS_VERSION,
            "note": "Local camera track IDs only. Not biometric identity.",
        }

    conf = max(0.03, min(float(body.conf), 0.9))
    xyxy = None
    scores = None
    clses = None
    names = {}
    if source:
        result = _predict(model, source=source, verbose=False, conf=conf, imgsz=640, max_det=50)
        names = result.names or {}
        if result.orig_shape is not None:
            height, width = float(result.orig_shape[0]), float(result.orig_shape[1])
        frame_img = getattr(result, "orig_img", None)
        if result.boxes is not None and len(result.boxes):
            xyxy = result.boxes.xyxy.cpu().numpy()
            scores = result.boxes.conf.cpu().numpy()
            clses = result.boxes.cls.cpu().numpy()
    elif body.detections:
        import numpy as np

        width, height = 1000.0, 1000.0
        boxes = []
        scores_l = []
        cls_l = []
        names = {i: str(row.get("className") or row.get("class") or "object") for i, row in enumerate(body.detections)}
        for i, row in enumerate(body.detections):
            bbox = row.get("bbox") or row.get("bbox_normalized") or [0, 0, 0, 0]
            x1, y1, x2, y2 = [float(v) for v in bbox[:4]]
            if max(x1, y1, x2, y2) <= 1.5:
                x1, x2, y1, y2 = x1 * width, x2 * width, y1 * height, y2 * height
            boxes.append([x1, y1, x2, y2])
            scores_l.append(float(row.get("confidence") or 0.5))
            cls_l.append(i)
        xyxy = np.asarray(boxes, dtype=np.float32)
        scores = np.asarray(scores_l, dtype=np.float32)
        clses = np.asarray(cls_l, dtype=np.float32)

    prefix = body.persist_id or body.cameraId or "trk"
    tracker = live_tracker(prefix, frame_rate=body.fps or 12)
    outputs = update_tracks(
        tracker,
        xyxy if xyxy is not None else __import__("numpy").zeros((0, 4)),
        scores if scores is not None else __import__("numpy").zeros((0,)),
        clses if clses is not None else __import__("numpy").zeros((0,)),
        frame_img,
    )
    rows = serialize_tracks(
        outputs,
        names,
        width,
        height,
        camera_id=body.cameraId,
        frame_index=0,
        media_time=float(body.at_second or 0),
        keep=_track_keep(),
        prefix=prefix,
    )
    return {
        "cameraId": body.cameraId,
        "tracks": rows,
        "detections": rows,
        "analysis_version": ANALYSIS_VERSION,
        "note": "Local camera track IDs only. Not biometric identity.",
    }


@app.post("/track-interval")
def track_interval(body: TrackRequest):
    """Dense ByteTrack over an analyzed interval. Coverage is the interval, not the full tape."""
    import os
    import cv2
    import time
    from .interval_read import assign_pts_to_planned, planned_sample_times
    from .tracker import ANALYSIS_VERSION, serialize_tracks, update_tracks, _byte_tracker

    if not body.video_path:
        return {
            "cameraId": body.cameraId,
            "detections": [],
            "coverage": None,
            "note": "video_path required",
        }
    cap = cv2.VideoCapture(body.video_path)
    if not cap.isOpened():
        return {"cameraId": body.cameraId, "detections": [], "coverage": None, "note": "unreadable video"}
    src_fps = float(cap.get(cv2.CAP_PROP_FPS) or 0) or 30.0
    frame_count_src = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    tape = frame_count_src / src_fps if src_fps else 0.0
    start = max(0.0, float(body.start_seconds or 0.0))
    end = float(body.end_seconds) if body.end_seconds is not None else tape
    if end <= start:
        end = start + 1.0 / src_fps
    target_fps = float(body.fps) if body.fps else min(12.0, src_fps)
    target_fps = max(4.0, min(target_fps, src_fps))
    step = 1.0 / target_fps
    width = float(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 1)
    height = float(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 1)
    model = _yolo()
    names = getattr(model, "names", {}) or {}
    tracker = _byte_tracker(target_fps)
    keep = _track_keep()
    prefix = body.persist_id or body.cameraId or "trk"
    conf = max(0.03, min(float(body.conf), 0.9))
    detections: list[dict] = []
    planned = planned_sample_times(start, end, step)
    t = start
    frame_index = 0
    analyzed = 0
    seek_read_ms = 0.0
    predict_ms = 0.0
    tracker_update_ms = 0.0
    serialize_ms = 0.0
    read_mode = (os.environ.get("TRACK_INTERVAL_READ_MODE") or "sequential").strip().lower()
    wall0 = time.perf_counter()
    try:
        if read_mode != "seek" and planned:
            t_seek = time.perf_counter()
            cap.set(cv2.CAP_PROP_POS_MSEC, start * 1000.0)
            seek_read_ms += (time.perf_counter() - t_seek) * 1000.0
        plan_i = 0
        sequential_skips = 0
        while plan_i < len(planned):
            t = planned[plan_i]
            t_seek = time.perf_counter()
            if read_mode == "seek":
                cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000.0)
                ok, frame = cap.read()
                seek_read_ms += (time.perf_counter() - t_seek) * 1000.0
            else:
                ok, frame = cap.read()
                if ok:
                    pts = float(cap.get(cv2.CAP_PROP_POS_MSEC) or 0.0) / 1000.0
                    assigned = assign_pts_to_planned(pts, planned, plan_i)
                    seek_read_ms += (time.perf_counter() - t_seek) * 1000.0
                    if assigned is None:
                        sequential_skips += 1
                        if sequential_skips >= 15 and start > 1.0:
                            read_mode = "seek"
                        continue
                    sequential_skips = 0
                    t = planned[assigned]
                    plan_i = assigned
                else:
                    seek_read_ms += (time.perf_counter() - t_seek) * 1000.0
            if not ok:
                break
            t_pred = time.perf_counter()
            result = _predict(model, source=frame, verbose=False, conf=conf, imgsz=640, max_det=50)
            predict_ms += (time.perf_counter() - t_pred) * 1000.0
            xyxy = result.boxes.xyxy.cpu().numpy() if result.boxes is not None and len(result.boxes) else None
            scores = result.boxes.conf.cpu().numpy() if result.boxes is not None and len(result.boxes) else None
            clses = result.boxes.cls.cpu().numpy() if result.boxes is not None and len(result.boxes) else None
            if result.names:
                names = result.names
            h, w = frame.shape[:2]
            width, height = float(w), float(h)
            import numpy as np

            t_trk = time.perf_counter()
            outputs = update_tracks(
                tracker,
                xyxy if xyxy is not None else np.zeros((0, 4), np.float32),
                scores if scores is not None else np.zeros((0,), np.float32),
                clses if clses is not None else np.zeros((0,), np.float32),
                frame,
            )
            tracker_update_ms += (time.perf_counter() - t_trk) * 1000.0
            t_ser = time.perf_counter()
            detections.extend(
                serialize_tracks(
                    outputs,
                    names,
                    width,
                    height,
                    camera_id=body.cameraId,
                    frame_index=frame_index,
                    media_time=t,
                    keep=keep,
                    prefix=prefix,
                )
            )
            serialize_ms += (time.perf_counter() - t_ser) * 1000.0
            frame_index += 1
            analyzed += 1
            plan_i += 1
    finally:
        cap.release()
    sampled = abs(target_fps - src_fps) > 0.05 or start > 0.05 or (tape and end < tape - 0.15)
    return {
        "cameraId": body.cameraId,
        "detections": detections,
        "tracks": detections,
        "analysis_version": ANALYSIS_VERSION,
        "coverage": {
            "start_seconds": round(start, 4),
            "end_seconds": round(min(end, t if analyzed else end), 4),
            "fps": round(target_fps, 4),
            "frame_count": analyzed,
            "tape_duration_seconds": round(tape, 4),
            "sampled": sampled,
            "analysis_version": ANALYSIS_VERSION,
            "seek_read_ms": round(seek_read_ms, 1),
            "predict_ms": round(predict_ms, 1),
            "tracker_update_ms": round(tracker_update_ms, 1),
            "serialize_ms": round(serialize_ms, 1),
            "wall_ms": round((time.perf_counter() - wall0) * 1000.0, 1),
            "read_mode": read_mode,
        },
        "note": "Local interval track IDs only. Not biometric identity. Coverage is the analyzed interval, not the full tape."
        if sampled
        else "Local interval track IDs only. Not biometric identity.",
    }


@app.post("/pose")
def pose(body: PoseRequest):
    if not should_run_pose(True):
        return None
    return {"cameraId": body.cameraId, "trackId": body.trackId, "keypoints": [], "signals": {}, "note": "pose gated; not always-on"}


class PoseFrameRequest(BaseModel):
    cameraId: str
    image_b64: str | None = None
    video_path: str | None = None
    at_second: float | None = None


_pose_model = None
_pose_failed = False
_pose_lock = threading.Lock()

_embed_model = None
_embed_provider = None
_embed_failed = False
_embed_lock = threading.Lock()

_REID_REGIONS = frozenset({"whole_body", "upper_body", "lower_body", "shoes"})
_MIN_CROP_SIDE = 32
_MIN_CROP_AREA = 48 * 32
_MIN_LAPLACIAN_VAR = 20.0

_COCO_TO_VIGIL = {
    0: "head",
    5: "shoulder_l",
    6: "shoulder_r",
    7: "elbow_l",
    8: "elbow_r",
    9: "wrist_l",
    10: "wrist_r",
    11: "hip_l",
    12: "hip_r",
    13: "knee_l",
    14: "knee_r",
    15: "ankle_l",
    16: "ankle_r",
}


def _yolo_pose():
    global _pose_model, _pose_failed
    if _pose_model is not None or _pose_failed:
        return _pose_model
    with _pose_lock:
        if _pose_model is not None or _pose_failed:
            return _pose_model
        from ultralytics import YOLO

        name = os.environ.get("VIGIL_POSE_WEIGHTS", "yolo11n-pose.pt")
        try:
            _pose_model = YOLO(name)
        except Exception:
            _pose_failed = True
            return None
        return _pose_model


@app.post("/pose-frame")
def pose_frame(body: PoseFrameRequest):
    """FIND still verification only. Does not turn live pose always-on."""
    import uuid
    from pathlib import Path

    model = _yolo_pose()
    if model is None:
        return {"available": False, "people": [], "note": "pose weights unavailable"}
    if not body.image_b64 and not body.video_path:
        return {"available": True, "people": []}

    source = body.video_path
    temp: Path | None = None
    if body.image_b64:
        import base64

        temp = Path("/tmp") / f"vigil-pose-{uuid.uuid4().hex}.jpg"
        temp.write_bytes(base64.b64decode(body.image_b64))
        source = str(temp)
    elif body.video_path and body.at_second is not None:
        frame_path = _frame_at(body.video_path, body.at_second, f"pose-{uuid.uuid4().hex}")
        if not frame_path:
            return {"available": True, "people": []}
        source = frame_path
        temp = Path(frame_path)
    try:
        result = _predict(model, source=source, verbose=False, conf=0.25, imgsz=640, max_det=10)
        people: list[dict[str, Any]] = []
        boxes = result.boxes
        keypoints = result.keypoints
        if boxes is None or keypoints is None:
            return {"available": True, "people": []}
        xyxyn = boxes.xyxyn.tolist() if boxes.xyxyn is not None else []
        confs = boxes.conf.tolist() if boxes.conf is not None else []
        kpts_xy = keypoints.xyn.tolist() if keypoints.xyn is not None else []
        kpts_conf = keypoints.conf.tolist() if keypoints.conf is not None else []
        for index, bbox in enumerate(xyxyn):
            raw = kpts_xy[index] if index < len(kpts_xy) else []
            scores = kpts_conf[index] if index < len(kpts_conf) else []
            points = []
            for ki, name in _COCO_TO_VIGIL.items():
                if ki >= len(raw):
                    continue
                score = float(scores[ki]) if ki < len(scores) else 0.0
                points.append({"name": name, "x": round(float(raw[ki][0]), 4), "y": round(float(raw[ki][1]), 4), "score": round(score, 3)})
            people.append(
                {
                    "bbox": [round(float(v), 4) for v in bbox],
                    "confidence": round(float(confs[index]), 3) if index < len(confs) else 0.0,
                    "keypoints": points,
                }
            )
        return {"available": True, "people": people}
    except Exception:
        return {"available": False, "people": [], "note": "pose inference failed"}
    finally:
        if temp is not None:
            try:
                temp.unlink(missing_ok=True)
            except Exception:
                pass


def _embedder():
    """Learned visual descriptor. Never a color histogram. Never identity."""
    global _embed_model, _embed_provider, _embed_failed
    if _embed_failed:
        return None, "UNAVAILABLE"
    if _embed_model is not None:
        return _embed_model, _embed_provider
    with _embed_lock:
        if _embed_failed:
            return None, "UNAVAILABLE"
        if _embed_model is not None:
            return _embed_model, _embed_provider
        from pathlib import Path

        from ultralytics import YOLO

        for candidate, require_disk in _reid_weight_candidates():
            if not candidate:
                continue
            path = Path(candidate)
            if require_disk and not path.is_file():
                continue
            try:
                _embed_model = YOLO(candidate)
                name = path.name.lower()
                _embed_provider = "osnet" if "osnet" in name else "yolo_embed"
                return _embed_model, _embed_provider
            except Exception:
                _embed_model = None
                _embed_provider = None
        try:
            _embed_model = _yolo()
            _embed_provider = "yolo_embed"
            return _embed_model, _embed_provider
        except Exception:
            _embed_failed = True
            _embed_model = None
            _embed_provider = None
            return None, "UNAVAILABLE"


def _reid_weight_candidates() -> list[tuple[str, bool]]:
    """Disk-only implicit weights. Do not auto-download ReID checkpoints."""
    explicit = os.environ.get("VIGIL_REID_WEIGHTS", "").strip()
    return [
        (explicit, False),
        ("yolo26n-reid.onnx", True),
        ("osnet_x1_0.pt", True),
        ("osnet_ain_x1_0.pt", True),
    ]


def _decode_crop(image_b64: str):
    import base64

    import cv2
    import numpy as np

    try:
        raw = base64.b64decode(image_b64, validate=False)
    except Exception:
        return None
    if not raw:
        return None
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    return img


def _crop_quality(img) -> tuple[str, str | None]:
    import cv2

    height, width = img.shape[:2]
    if width < _MIN_CROP_SIDE or height < _MIN_CROP_SIDE or width * height < _MIN_CROP_AREA:
        return "poor", "crop_too_small"
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    variance = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    if variance < _MIN_LAPLACIAN_VAR:
        return "poor", "crop_blurry"
    return "usable", None


def _as_l2_vector(feat) -> list[float] | None:
    import numpy as np

    if feat is None:
        return None
    if hasattr(feat, "detach"):
        tensor = feat.detach().float().cpu()
        while tensor.ndim > 1 and int(tensor.shape[-1]) == 1:
            tensor = tensor.squeeze(-1)
        if tensor.ndim == 2:
            tensor = tensor[0] if int(tensor.shape[0]) == 1 else tensor.mean(0)
        elif tensor.ndim > 2:
            while tensor.ndim > 1:
                tensor = tensor.mean(-1)
        arr = tensor.numpy()
    else:
        arr = np.asarray(feat, dtype=np.float32)
        if arr.ndim == 2 and arr.shape[0] == 1:
            arr = arr[0]
    arr = np.asarray(arr, dtype=np.float32).reshape(-1)
    if arr.size == 0 or arr.size > 4096 or not np.isfinite(arr).all():
        return None
    norm = float(np.linalg.norm(arr))
    if norm < 1e-8:
        return None
    return [round(float(value), 6) for value in (arr / norm).tolist()]


@app.post("/embed")
def embed(body: EmbedRequest):
    """Learned regional embedding. Visual similarity only — not identity."""
    region = body.region if body.region in _REID_REGIONS else "whole_body"
    img = _decode_crop(body.image_b64 or "")
    if img is None:
        return {"ok": False, "provider": "UNAVAILABLE", "reason": "invalid_image", "region": region}
    quality, reason = _crop_quality(img)
    model, provider = _embedder()
    if quality == "poor":
        return {
            "ok": False,
            "provider": provider if provider != "UNAVAILABLE" else "yolo_embed",
            "reason": reason,
            "quality": "poor",
            "region": region,
        }
    if model is None or provider == "UNAVAILABLE":
        return {"ok": False, "provider": "UNAVAILABLE", "reason": "model_unavailable", "region": region}
    try:
        feats = model.embed(source=img, verbose=False)
        feat = feats[0] if isinstance(feats, (list, tuple)) else feats
        vector = _as_l2_vector(feat)
        if not vector:
            return {"ok": False, "provider": "UNAVAILABLE", "reason": "empty_embedding", "region": region}
        return {
            "ok": True,
            "provider": provider,
            "dim": len(vector),
            "vector": vector,
            "quality": "usable",
            "region": region,
        }
    except Exception:
        return {"ok": False, "provider": "UNAVAILABLE", "reason": "embed_failed", "region": region}


@app.post("/action")
def action(body: ActionRequest):
    if not should_run_action(body.proximity, body.velocitySpike, body.zonePriority):
        return {"skipped": True, "reason": "cascade-gated"}
    return {
        "model": body.model,
        "scores": {},
        "note": "Local GPU is not required. Configure REMOTE_ACTION_ENDPOINT for X3D/SlowFast.",
    }
