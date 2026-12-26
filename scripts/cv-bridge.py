"""Private stdin/stdout transport for the existing FastAPI CV worker; no listening socket."""
import contextlib
import json
import os
import sys
from pathlib import Path

MAX_LINE = 25 * 1024 * 1024
wire = sys.stdout
# All library logs go away from the JSON protocol. No payloads written to disk.
sys.stdout = sys.stderr
root = Path(os.environ["SPORT_VIGIL_WORKER_DIR"]).resolve(strict=True)
weights = Path(os.environ["VIGIL_DETECTOR_WEIGHTS"]).resolve(strict=True)
if not weights.is_file() or not (root / "vigil_worker" / "app.py").is_file():
    raise RuntimeError("Configured worker and local detector weights required")
sys.path.insert(0, str(root))
from fastapi.testclient import TestClient
from vigil_worker import app as worker
from ultralytics import YOLO
import importlib.util
import torch
module_spec = importlib.util.spec_from_file_location("vigil2_device", Path(__file__).with_name("inference-device.py"))
device_module = importlib.util.module_from_spec(module_spec)
module_spec.loader.exec_module(device_module)
device = device_module.resolve_device(os.environ.get("VIGIL2_INFERENCE_DEVICE","cpu"), torch)
# Configure explicit detector device only; leave ReID CPU unless separately validated.
original_predict = worker._predict
original_predict_many = worker._predict_many
worker._predict = lambda model, **kwargs: original_predict(model, **{**kwargs,"device":device})
worker._predict_many = lambda model, source, **kwargs: original_predict_many(model, source, **{**kwargs,"device":device})
# Explicit local weights, no fallback to a network download.
worker._model = YOLO(str(weights))
token = os.environ.get("VIGIL_WORKER_TOKEN", "").strip()
if len(token) < 32:
    raise RuntimeError("Strong local worker token required")
with TestClient(worker.app, raise_server_exceptions=False) as client:
    while True:
        line = sys.stdin.buffer.readline(MAX_LINE+1)
        if not line:
            break
        if len(line) > MAX_LINE or not line.endswith(b"\n"):
            raise RuntimeError("IPC request too large or truncated")
        try:
            msg = json.loads(line)
            endpoint = msg.get("endpoint")
            if endpoint not in ("/detect", "/detect-tiles", "/sport-reid"):
                raise ValueError("Unsupported route")
            body = msg.get("body")
            if not isinstance(body, dict) or "video_path" in body:
                raise ValueError("Only in-memory frame input permitted")
            if endpoint == "/sport-reid" and len(body.get("images_b64", [])) > 64:
                raise ValueError("Too many crops")
            response = client.post(endpoint, json=body, headers={"x-vigil-worker-token": token})
            result = {"status": response.status_code, "body": response.json()}
        except Exception:
            result = {"status": 500, "body": {"error": "Local inference failed"}}
        wire.write(json.dumps(result, separators=(",", ":"), allow_nan=False)+"\n")
        wire.flush()
