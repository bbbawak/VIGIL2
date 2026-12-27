"""Find players and the ball in one video frame with D-FINE (Apache-2.0). Private stdin/stdout process, no network.

Speaks the same line protocol as cv-bridge.py, so the app can use either. It loads nothing from Ultralytics.
VIGIL2_DETECTOR_DIR holds players/ and, when installed, ball/.
"""
import base64, io, json, os, sys
from pathlib import Path

MAX_LINE = 25 * 1024 * 1024
SMALL = 1000        # a picture this small has no extra detail to zoom into
PLAYER_MIN = 0.5    # score a player box needs; see docs/DETECTOR-BENCHMARK.md
EDGE = 3            # pixels


def tiles(w, h, overlap=0.15):
    """Six overlapping close-ups, three along the longer side."""
    cols, rows = (3, 2) if w >= h else (2, 3)
    tw, th = w / (cols - (cols - 1) * overlap), h / (rows - (rows - 1) * overlap)
    return [(round(c * tw * (1 - overlap)), round(r * th * (1 - overlap)), min(w, round(c * tw * (1 - overlap) + tw)), min(h, round(r * th * (1 - overlap) + th))) for r in range(rows) for c in range(cols)]


def area(b): return max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])
def shared(a, b): return area((max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])))


def cut_off(box, view, w, h):
    """True when a close-up ended in the middle of this box."""
    return ((view[0] > 0 and box[0] - view[0] < EDGE) or (view[1] > 0 and box[1] - view[1] < EDGE) or
            (view[2] < w and view[2] - box[2] < EDGE) or (view[3] < h and view[3] - box[3] < EDGE))


def merge(rows, w, h, same=0.6):
    """rows: (box, score, view). One box per person: whole boxes win over the halves seen at the edge of a close-up."""
    kept = []
    for box, score, view in sorted(rows, key=lambda r: (cut_off(r[0], r[2], w, h), -r[1])):
        half = cut_off(box, view, w, h)
        if any(shared(box, k) / (area(box) + area(k) - shared(box, k)) > same or (half and shared(box, k) > 0.6 * area(box)) for k, _ in kept): continue
        kept.append((box, score))
    return sorted(kept, key=lambda r: -r[1])


class Detector:
    def __init__(self, folder, device="cpu"):
        import torch
        from transformers import AutoImageProcessor, AutoModelForObjectDetection
        self.torch, self.device, folder = torch, device, Path(folder)
        self.processor = AutoImageProcessor.from_pretrained(folder / "players", local_files_only=True)
        load = lambda name: AutoModelForObjectDetection.from_pretrained(folder / name, local_files_only=True).to(device).eval()
        self.players, self.ball = load("players"), load("ball") if (folder / "ball" / "config.json").is_file() else None
        self.ball_min = json.loads((folder / "ball" / "threshold.json").read_text())["score"] if self.ball else 1.0
        names = {k: v.lower() for k, v in self.players.config.id2label.items()}
        self.person = next(int(k) for k, v in names.items() if v == "person")

    def views(self, image):
        w, h = image.size
        whole = [(0, 0, w, h)]
        return whole if max(w, h) <= SMALL else whole + tiles(w, h)

    def __call__(self, image, player_min=PLAYER_MIN, ball_min=None):
        w, h = image.size; views = self.views(image)
        crops = [image.crop(v) for v in views]
        with self.torch.inference_mode():
            pixels = self.processor(images=crops, return_tensors="pt")["pixel_values"].to(self.device)
            sizes = [(c.height, c.width) for c in crops]

            def read(model, label, least):
                rows = []
                for view, found in zip(views, self.processor.post_process_object_detection(model(pixel_values=pixels), threshold=least, target_sizes=sizes)):
                    for box, score, kind in zip(found["boxes"].tolist(), found["scores"].tolist(), found["labels"].tolist()):
                        if kind == label: rows.append(((max(0, box[0] + view[0]), max(0, box[1] + view[1]), min(w, box[2] + view[0]), min(h, box[3] + view[1])), score, view))
                return [r for r in merge(rows, w, h) if area(r[0]) > 0]
            return read(self.players, self.person, player_min), read(self.ball, 0, self.ball_min if ball_min is None else ball_min) if self.ball else []


def answer(detector, body):
    from PIL import Image
    image = Image.open(io.BytesIO(base64.b64decode(body["image_b64"].split(",")[-1]))).convert("RGB")
    players, balls = detector(image); w, h = image.size
    row = lambda name, box, score: {"className": name, "confidence": round(score, 3), "bbox": [round(box[0] / w, 5), round(box[1] / h, 5), round(box[2] / w, 5), round(box[3] / h, 5)]}
    most = max(1, min(int(body.get("max_det", 50)), 100))
    found = [row("sports ball", *b) for b in balls[:5]] + [row("person", *p) for p in players[:most]]
    return {"detections": [d for d in found if d["bbox"][0] < d["bbox"][2] and d["bbox"][1] < d["bbox"][3]], "inference_ok": True, "experiment_invalid": False, "effective_imgsz": body.get("imgsz", 640), "detector": "dfine-s", "looks": len(detector.views(image))}


def main():
    wire = sys.stdout; sys.stdout = sys.stderr  # library messages must not mix with answers
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
    import importlib.util
    import torch
    spec = importlib.util.spec_from_file_location("vigil2_device", Path(__file__).with_name("inference-device.py")); chosen = importlib.util.module_from_spec(spec); spec.loader.exec_module(chosen)
    detector = Detector(Path(os.environ["VIGIL2_DETECTOR_DIR"]).resolve(strict=True), chosen.resolve_device(os.environ.get("VIGIL2_DETECTOR_DEVICE") or os.environ.get("VIGIL2_INFERENCE_DEVICE", "cpu"), torch))
    reid = None
    while line := sys.stdin.buffer.readline(MAX_LINE + 1):
        if len(line) > MAX_LINE or not line.endswith(b"\n"): raise RuntimeError("Request too large or cut short")
        try:
            message = json.loads(line); body = message["body"]
            if not isinstance(body, dict) or "video_path" in body: raise ValueError("Only pictures in the message are accepted")
            if message["endpoint"] == "/detect": reply = {"status": 200, "body": answer(detector, body)}
            elif message["endpoint"] == "/sport-reid":
                if len(body.get("images_b64", [])) > 64: raise ValueError("Too many crops")
                # These weights came from pictures shared for research only, so the app runs without them.
                if os.environ.get("VIGIL2_RESEARCH_REID") != "enabled":
                    wire.write(json.dumps({"status": 200, "body": {"ok": False, "provider": "UNAVAILABLE", "reason": "off_research_licence", "items": []}}) + "\n"); wire.flush(); continue
                if reid is None:
                    sys.path.insert(0, os.environ["SPORT_VIGIL_WORKER_DIR"]); from vigil_worker import sport_reid as reid
                reply = {"status": 200, "body": reid.sport_reid(reid.SportReidRequest(images_b64=body.get("images_b64", [])))}
            else: raise ValueError("Unsupported request")
        except Exception:
            reply = {"status": 500, "body": {"error": "Local inference failed"}}
        wire.write(json.dumps(reply, separators=(",", ":"), allow_nan=False) + "\n"); wire.flush()


if __name__ == "__main__": main()
