"""Sport Vigil person re-identification. Separate from VIGIL /embed so the security path is unchanged.

OSNet trained on MSMT17 (person ReID). A similar embedding is appearance evidence, never a player identity.
Weights are disk-only: SPORT_REID_WEIGHTS or data/models/osnet_x1_0_msmt17.pth. Nothing is downloaded here.
"""

from __future__ import annotations

import importlib.util
import os
import threading
from pathlib import Path

from fastapi import APIRouter
from pydantic import BaseModel

router = APIRouter()

MODEL_NAME = "osnet_x1_0_msmt17"
INPUT_H = 256
INPUT_W = 128
# A person crop shorter than this is upsampled more than 4x into the 256px input. Treated as poor.
MIN_CROP_H = 64
MIN_CROP_W = 24
MIN_LAPLACIAN_VAR = 15.0
MAX_BATCH = 64

_lock = threading.Lock()
_model = None
_failed_reason: str | None = None


class SportReidRequest(BaseModel):
    images_b64: list[str] = []


def _weights_path() -> Path | None:
    explicit = os.environ.get("SPORT_REID_WEIGHTS", "").strip()
    candidates = [Path(explicit)] if explicit else []
    root = Path(__file__).resolve().parents[2]
    candidates.append(root / "data" / "models" / "osnet_x1_0_msmt17.pth")
    for path in candidates:
        if path.is_file():
            return path
    return None


def _osnet_module():
    """Load torchreid's osnet.py directly. Importing the torchreid package pulls in training-only deps."""
    spec = importlib.util.find_spec("torchreid")
    if spec is None or not spec.submodule_search_locations:
        raise RuntimeError("torchreid_not_installed")
    path = Path(list(spec.submodule_search_locations)[0]) / "reid" / "models" / "osnet.py"
    if not path.is_file():
        raise RuntimeError("osnet_source_missing")
    module_spec = importlib.util.spec_from_file_location("sport_vigil_osnet", path)
    module = importlib.util.module_from_spec(module_spec)
    assert module_spec.loader is not None
    module_spec.loader.exec_module(module)
    return module


def _load():
    global _model, _failed_reason
    if _model is not None or _failed_reason:
        return _model
    with _lock:
        if _model is not None or _failed_reason:
            return _model
        try:
            import torch

            weights = _weights_path()
            if weights is None:
                _failed_reason = "weights_missing"
                return None
            osnet = _osnet_module()
            model = osnet.osnet_x1_0(num_classes=1, pretrained=False, loss="softmax")
            state = torch.load(str(weights), map_location="cpu", weights_only=False)
            if isinstance(state, dict) and "state_dict" in state:
                state = state["state_dict"]
            cleaned = {}
            for key, value in state.items():
                name = key[7:] if key.startswith("module.") else key
                if name.startswith("classifier."):
                    continue
                cleaned[name] = value
            missing, _unexpected = model.load_state_dict(cleaned, strict=False)
            missing = [name for name in missing if not name.startswith("classifier.")]
            if missing:
                _failed_reason = f"weights_incomplete:{len(missing)}"
                return None
            model.eval()
            _model = model
            return _model
        except Exception as error:  # noqa: BLE001
            _failed_reason = f"load_failed:{type(error).__name__}"
            return None


def _decode(image_b64: str):
    import base64

    import cv2
    import numpy as np

    raw = image_b64.split(",", 1)[1] if image_b64.startswith("data:") else image_b64
    try:
        data = base64.b64decode(raw, validate=False)
    except Exception:  # noqa: BLE001
        return None
    if not data:
        return None
    return cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)


def _quality(img) -> tuple[str, str | None]:
    import cv2

    height, width = img.shape[:2]
    if height < MIN_CROP_H or width < MIN_CROP_W:
        return "poor", "crop_too_small"
    variance = float(cv2.Laplacian(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())
    if variance < MIN_LAPLACIAN_VAR:
        return "poor", "crop_blurry"
    return "usable", None


def _tensor(img):
    import cv2
    import numpy as np
    import torch

    rgb = cv2.cvtColor(cv2.resize(img, (INPUT_W, INPUT_H), interpolation=cv2.INTER_LINEAR), cv2.COLOR_BGR2RGB)
    arr = rgb.astype(np.float32) / 255.0
    arr = (arr - np.array([0.485, 0.456, 0.406], dtype=np.float32)) / np.array([0.229, 0.224, 0.225], dtype=np.float32)
    return torch.from_numpy(arr.transpose(2, 0, 1))


@router.post("/sport-reid")
def sport_reid(body: SportReidRequest):
    """Embed person crops. Every crop is returned with its own quality, including small ones."""
    model = _load()
    if model is None:
        return {"ok": False, "provider": "UNAVAILABLE", "reason": _failed_reason or "model_unavailable", "items": []}
    import torch

    items: list[dict] = []
    batch = []
    batch_index: list[int] = []
    for index, image_b64 in enumerate(body.images_b64[:MAX_BATCH]):
        img = _decode(image_b64)
        if img is None:
            items.append({"ok": False, "reason": "invalid_image"})
            continue
        quality, reason = _quality(img)
        height, width = img.shape[:2]
        items.append({"ok": True, "quality": quality, "reason": reason, "width": int(width), "height": int(height)})
        batch.append(_tensor(img))
        batch_index.append(index)
    if batch:
        with torch.no_grad():
            features = model(torch.stack(batch))
            features = torch.nn.functional.normalize(features, dim=1)
        for row, index in enumerate(batch_index):
            items[index]["vector"] = [round(float(value), 6) for value in features[row].tolist()]
    return {"ok": True, "provider": "osnet", "model": MODEL_NAME, "items": items}
