"""ByteTrack persistence for live frames and FIND intervals.

Track IDs are local to the analyzed interval / camera. Not biometric identity.
"""

from __future__ import annotations

import threading
from types import SimpleNamespace
from typing import Any

import numpy as np

ANALYSIS_VERSION = "yolo26n/bytetrack"

BYTE_ARGS = SimpleNamespace(
    track_high_thresh=0.25,
    track_low_thresh=0.1,
    new_track_thresh=0.25,
    track_buffer=30,
    match_thresh=0.8,
    fuse_score=True,
)

_lock = threading.Lock()
_live: dict[str, Any] = {}


class _Det:
    """Ultralytics BYTETracker expects a Results-like object with xywh + boolean indexing."""

    def __init__(self, xyxy: np.ndarray, conf: np.ndarray, cls: np.ndarray):
        self.xyxy = np.asarray(xyxy, dtype=np.float32).reshape(-1, 4)
        self.conf = np.asarray(conf, dtype=np.float32).reshape(-1)
        self.cls = np.asarray(cls, dtype=np.float32).reshape(-1)
        if len(self.xyxy) == 0:
            self.xywh = np.zeros((0, 4), np.float32)
            return
        x1, y1, x2, y2 = self.xyxy[:, 0], self.xyxy[:, 1], self.xyxy[:, 2], self.xyxy[:, 3]
        self.xywh = np.stack([(x1 + x2) / 2.0, (y1 + y2) / 2.0, np.maximum(0.0, x2 - x1), np.maximum(0.0, y2 - y1)], axis=1)

    def __len__(self) -> int:
        return int(self.conf.shape[0])

    def __getitem__(self, idx: Any) -> "_Det":
        return _Det(self.xyxy[idx], self.conf[idx], self.cls[idx])


def _byte_tracker(frame_rate: float):
    from ultralytics.trackers.basetrack import BaseTrack
    from ultralytics.trackers.byte_tracker import BYTETracker

    fps = max(1, int(round(frame_rate)))
    args = SimpleNamespace(
        track_high_thresh=BYTE_ARGS.track_high_thresh,
        track_low_thresh=BYTE_ARGS.track_low_thresh,
        new_track_thresh=BYTE_ARGS.new_track_thresh,
        # This ultralytics BYTETracker treats track_buffer as frames lost, not seconds.
        track_buffer=max(fps, 8),
        match_thresh=BYTE_ARGS.match_thresh,
        fuse_score=BYTE_ARGS.fuse_score,
    )
    saved = BaseTrack._count
    tracker = BYTETracker(args)
    BaseTrack._count = saved
    return tracker


def live_tracker(camera_id: str, frame_rate: float = 12):
    with _lock:
        item = _live.get(camera_id)
        if item is None:
            item = _byte_tracker(frame_rate)
            _live[camera_id] = item
        return item


def update_tracks(
    tracker: Any,
    xyxy: np.ndarray,
    conf: np.ndarray,
    cls: np.ndarray,
    image: Any | None = None,
) -> np.ndarray:
    if xyxy is None or len(xyxy) == 0:
        empty = _Det(np.zeros((0, 4), np.float32), np.zeros((0,), np.float32), np.zeros((0,), np.float32))
        try:
            out = tracker.update(empty, image)
        except Exception:
            return np.zeros((0, 8), np.float32)
        return out if out is not None and len(out) else np.zeros((0, 8), np.float32)
    with _lock:
        out = tracker.update(_Det(xyxy, conf, cls), image)
    return out if out is not None and len(out) else np.zeros((0, 8), np.float32)


def serialize_tracks(
    outputs: np.ndarray,
    names: dict,
    width: float,
    height: float,
    *,
    camera_id: str,
    frame_index: int,
    media_time: float,
    keep: set[str],
    prefix: str,
) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    if outputs is None or len(outputs) == 0:
        return rows
    w = max(float(width), 1.0)
    h = max(float(height), 1.0)
    for i, row in enumerate(np.asarray(outputs, dtype=np.float32)):
        x1, y1, x2, y2 = (float(row[0]), float(row[1]), float(row[2]), float(row[3]))
        track_id = int(row[4]) if len(row) > 4 else i + 1
        score = float(row[5]) if len(row) > 5 else 0.0
        cls_i = int(row[6]) if len(row) > 6 else 0
        name = names.get(cls_i, "") if isinstance(names, dict) else str(cls_i)
        if keep and name not in keep:
            continue
        bbox = [
            round(max(0.0, min(1.0, x1 / w)), 4),
            round(max(0.0, min(1.0, y1 / h)), 4),
            round(max(0.0, min(1.0, x2 / w)), 4),
            round(max(0.0, min(1.0, y2 / h)), 4),
        ]
        det_id = f"{prefix}:f{frame_index}:d{i}"
        tid = f"{prefix}-{track_id}"
        rows.append(
            {
                "detection_id": det_id,
                "track_id": tid,
                "frame_index": frame_index,
                "media_time_seconds": round(float(media_time), 4),
                "bbox_normalized": bbox,
                "class": name,
                "className": name,
                "confidence": round(score, 3),
                "analysis_version": ANALYSIS_VERSION,
                "bbox": bbox,
            }
        )
    return rows
