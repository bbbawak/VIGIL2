"""Watch attached camera sources and ingest detections into Vigil."""

from __future__ import annotations

import json
import os
import threading
import time
import urllib.error
import urllib.request
from typing import Any

_watching = False
_last_jpeg: dict[str, bytes] = {}
_caps: dict[str, Any] = {}
_prev_gray: dict[str, Any] = {}
_fail_at: dict[str, float] = {}
_fail_count: dict[str, int] = {}


def watching() -> bool:
    return _watching


def start() -> None:
    thread = threading.Thread(target=_loop, name="vigil-watch", daemon=True)
    thread.start()


def mjpeg(camera_id: str):
    while True:
        frame = _last_jpeg.get(camera_id)
        if frame:
            yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + frame + b"\r\n"
        time.sleep(0.2)


def _app_url() -> str:
    return os.environ.get("VIGIL_APP_URL", "http://127.0.0.1:3000").rstrip("/")


def _headers() -> dict[str, str]:
    token = os.environ.get("VIGIL_WORKER_TOKEN", "").strip()
    headers = {"Content-Type": "application/json"}
    if token:
        headers["x-vigil-worker-token"] = token
    return headers


def _get(url: str) -> Any:
    req = urllib.request.Request(url, headers=_headers())
    with urllib.request.urlopen(req, timeout=4) as res:
        return json.loads(res.read().decode())


def _post(url: str, payload: dict[str, Any]) -> None:
    data = json.dumps(payload).encode()
    req = urllib.request.Request(url, data=data, headers=_headers(), method="POST")
    with urllib.request.urlopen(req, timeout=8) as res:
        res.read()


def _loop() -> None:
    global _watching
    time.sleep(1.5)
    while True:
        try:
            cameras = _get(f"{_app_url()}/api/live/watch").get("cameras", [])
            _watching = True
            for camera in cameras:
                _tick(camera)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, ConnectionError, OSError):
            _watching = False
        time.sleep(1.0)


def _redact(path: str) -> str:
    if "://" in path and "@" in path:
        return path.split("://", 1)[0] + "://***@" + path.split("@", 1)[-1]
    return path


def _mark_fail(camera_id: str) -> None:
    _fail_count[camera_id] = _fail_count.get(camera_id, 0) + 1
    _fail_at[camera_id] = time.time()


def _clear_fail(camera_id: str) -> None:
    _fail_count.pop(camera_id, None)
    _fail_at.pop(camera_id, None)


def _open_cap(kind: str | None, path: str):
    import cv2
    from .watch_backoff import rtsp_tcp_reachable

    if kind == "device" and str(path).isdigit():
        return cv2.VideoCapture(int(path))
    if kind == "rtsp" or str(path).lower().startswith("rtsp://"):
        if not rtsp_tcp_reachable(str(path), timeout=1.0):
            return None
        os.environ.setdefault(
            "OPENCV_FFMPEG_CAPTURE_OPTIONS",
            "rtsp_transport;tcp|stimeout;2000000|rw_timeout;2000000|fflags;nobuffer|max_delay;500000",
        )
        cap = cv2.VideoCapture()
        open_ms = getattr(cv2, "CAP_PROP_OPEN_TIMEOUT_MSEC", None)
        read_ms = getattr(cv2, "CAP_PROP_READ_TIMEOUT_MSEC", None)
        if open_ms is not None:
            cap.set(open_ms, 2000)
        if read_ms is not None:
            cap.set(read_ms, 2000)
        if not cap.open(path, cv2.CAP_FFMPEG):
            return None
        try:
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        except Exception:
            pass
        return cap
    return cv2.VideoCapture(path)


def _tick(camera: dict[str, Any]) -> None:
    import cv2

    from .app import _predict, _yolo

    camera_id = camera["id"]
    source = camera.get("source") or {}
    path = source.get("path")
    kind = source.get("kind")
    if not path:
        return
    from .watch_backoff import should_retry

    if not should_retry(_fail_at.get(camera_id), _fail_count.get(camera_id, 0), time.time()):
        return
    cap = _caps.get(camera_id)
    if cap is None or not getattr(cap, "isOpened", lambda: False)():
        cap = _open_cap(kind, path)
        if cap is None:
            _mark_fail(camera_id)
            if kind == "rtsp":
                print(f"[vigil-watch] stream unreachable for {_redact(str(path))}. Backing off.", flush=True)
            return
        _caps[camera_id] = cap
    ok, frame = cap.read()
    if not ok:
        cap.release()
        _caps.pop(camera_id, None)
        _mark_fail(camera_id)
        if kind == "rtsp":
            print(f"[vigil-watch] stream dropped for {_redact(str(path))}. Backing off.", flush=True)
        return
    _clear_fail(camera_id)
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    prev = _prev_gray.get(camera_id)
    _prev_gray[camera_id] = gray
    triggered = True
    ratio = 0.05
    if prev is not None and prev.shape == gray.shape:
        delta = cv2.absdiff(prev, gray)
        ratio = float((delta > 12).mean())
        triggered = ratio >= float(os.environ.get("VIGIL_MOTION_RATIO", "0.012"))
    ok, jpeg = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 70])
    if ok:
        _last_jpeg[camera_id] = jpeg.tobytes()
    detections: list[dict[str, Any]] = []
    if triggered:
        model = _yolo()
        result = _predict(model, source=frame, verbose=False, conf=0.25, imgsz=640, max_det=20)
        names = result.names
        keep = {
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
        if result.boxes is not None:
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
    try:
        _post(
            f"{_app_url()}/api/live/ingest",
            {
                "cameraId": camera_id,
                "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime()),
                "motion": {
                    "cameraId": camera_id,
                    "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime()),
                    "changedAreaRatio": round(ratio, 4),
                    "magnitude": 16 if triggered else 1,
                    "triggered": triggered,
                },
                "detections": detections,
            },
        )
    except (urllib.error.URLError, TimeoutError):
        return
