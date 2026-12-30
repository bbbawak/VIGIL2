"""Find players and the ball in one video frame with D-FINE (Apache-2.0). Private stdin/stdout process, no network.

One JSON request per line in, one JSON answer per line out. The app has no other detector.
VIGIL2_DETECTOR_DIR holds players/ and, when installed, ball/.
"""
import base64, io, json, os, sys
from pathlib import Path

MAX_LINE = 25 * 1024 * 1024
SMALL = 1000        # a picture this small has no extra detail to zoom into
PLAYER_MIN = 0.5    # score a player box needs; see docs/DETECTOR-BENCHMARK.md
EDGE = 3            # pixels
FAINT = 0.03        # ball candidates kept until both levels of close-up are compared
BALL_MAX = 0.2      # part of the picture; anything bigger is a head or a shirt


def tiles(w, h, overlap=0.15, grid=(3, 2)):
    """Overlapping close-ups: six, three along the longer side, unless told otherwise."""
    cols, rows = grid if w >= h else grid[::-1]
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


def agree(levels):
    """levels: ball boxes from each level of close-up. A ball's score is its average over the levels, so one seen in only one of them loses half."""
    places = []
    for box, score, level in sorted(((box, score, i) for i, rows in enumerate(levels) for box, score in rows), key=lambda r: -r[1]):
        x, y, near = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2, 0.6 * max(box[2] - box[0], box[3] - box[1], 8)
        place = next((p for p in places if abs(p[0] - x) < near and abs(p[1] - y) < near), None)
        if place: place[3].setdefault(level, score)
        else: places.append((x, y, box, {level: score}))
    return sorted(((box, sum(scores.values()) / len(levels)) for _, _, box, scores in places), key=lambda r: -r[1])


class Detector:
    def __init__(self, folder, device="cpu"):
        import torch
        from transformers import AutoImageProcessor, AutoModelForObjectDetection
        self.torch, self.device, folder = torch, device, Path(folder)
        self.processor = AutoImageProcessor.from_pretrained(folder / "players", local_files_only=True)
        load = lambda name: AutoModelForObjectDetection.from_pretrained(folder / name, local_files_only=True).to(device).eval()
        self.players, self.ball = load("players"), load("ball") if (folder / "ball" / "config.json").is_file() else None
        cut = json.loads((folder / "ball" / "threshold.json").read_text()) if self.ball else {"score": 1.0}
        self.ball_min, self.ball_average = cut["score"], cut.get("average")  # without "average", one level of close-ups
        names = {k: v.lower() for k, v in self.players.config.id2label.items()}
        self.person = next(int(k) for k, v in names.items() if v == "person")

    def views(self, image):
        w, h = image.size
        whole = [(0, 0, w, h)]
        return whole if max(w, h) <= SMALL else whole + tiles(w, h)

    def __call__(self, image, player_min=PLAYER_MIN, ball_min=None, ball=True):
        w, h = image.size; views = self.views(image)
        crops = [image.crop(v) for v in views]
        with self.torch.inference_mode():
            pixels = self.processor(images=crops, return_tensors="pt")["pixel_values"].to(self.device)
            sizes = [(c.height, c.width) for c in crops]

            def read(model, label, least, views=views, pixels=pixels, sizes=sizes):
                rows = []
                for view, found in zip(views, self.processor.post_process_object_detection(model(pixel_values=pixels), threshold=least, target_sizes=sizes)):
                    for box, score, kind in zip(found["boxes"].tolist(), found["scores"].tolist(), found["labels"].tolist()):
                        if kind == label: rows.append(((max(0, box[0] + view[0]), max(0, box[1] + view[1]), min(w, box[2] + view[0]), min(h, box[3] + view[1])), score, view))
                return [r for r in merge(rows, w, h) if area(r[0]) > 0]
            players = read(self.players, self.person, player_min)
            if not self.ball or not ball: return players, []
            if not self.ball_average or len(views) == 1: return players, read(self.ball, 0, self.ball_min if ball_min is None else ball_min)
            closer, more = tiles(w, h, grid=(4, 3)), []
            for i in range(0, len(closer), 6):
                part = [image.crop(v) for v in closer[i:i + 6]]
                more += read(self.ball, 0, FAINT, closer[i:i + 6], self.processor(images=part, return_tensors="pt")["pixel_values"].to(self.device), [(c.height, c.width) for c in part])
            return players, [r for r in agree([read(self.ball, 0, FAINT), more]) if r[1] >= (self.ball_average if ball_min is None else ball_min)]


def on_pitch(image, players):
    """Leave out staff and fans beside the pitch. Keeps everyone when the pitch cannot be made out."""
    import pitch
    points = pitch.outline(image)
    return players if points is None else [p for p in players if not pitch.beside(p[0], points, image.size)]


def answer(detector, body):
    from PIL import Image
    image = Image.open(io.BytesIO(base64.b64decode(body["image_b64"].split(",")[-1]))).convert("RGB")
    players, balls = detector(image); w, h = image.size
    players, balls = on_pitch(image, players), [b for b in balls if b[0][2] - b[0][0] <= BALL_MAX * w and b[0][3] - b[0][1] <= BALL_MAX * h]
    row = lambda name, box, score: {"className": name, "confidence": round(score, 3), "bbox": [round(box[0] / w, 5), round(box[1] / h, 5), round(box[2] / w, 5), round(box[3] / h, 5)]}
    most = max(1, min(int(body.get("max_det", 50)), 100))
    found = [row("sports ball", *b) for b in balls[:5]] + [row("person", *p) for p in players[:most]]
    return {"detections": [d for d in found if d["bbox"][0] < d["bbox"][2] and d["bbox"][1] < d["bbox"][3]], "inference_ok": True, "detector": "dfine-s", "looks": len(detector.views(image))}


def main():
    wire = sys.stdout; sys.stdout = sys.stderr  # library messages must not mix with answers
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
    import importlib.util
    import licence_guard; licence_guard.refuse()
    import torch
    spec = importlib.util.spec_from_file_location("vigil2_device", Path(__file__).with_name("inference-device.py")); chosen = importlib.util.module_from_spec(spec); spec.loader.exec_module(chosen)
    folder = Path(os.environ["VIGIL2_DETECTOR_DIR"]).resolve(strict=True)
    # Full application analysis requires both models. Never treat a missing ball
    # detector as a successful observation of an empty pitch.
    for name in ("players", "ball"):
        for filename in ("config.json", "preprocessor_config.json", "model.safetensors"):
            if not (folder / name / filename).is_file():
                raise RuntimeError(f"Missing {name} model files")
    cut = json.loads((folder / "ball" / "threshold.json").read_text())
    if not (isinstance(cut.get("score"), (int, float)) and not isinstance(cut["score"], bool) and 0 < cut["score"] < 1):
        raise RuntimeError("Invalid ball threshold")
    if "average" in cut and not (isinstance(cut["average"], (int, float)) and not isinstance(cut["average"], bool) and 0 <= cut["average"] < 1):
        raise RuntimeError("Invalid ball average threshold")
    detector = Detector(folder, chosen.resolve_device(os.environ.get("VIGIL2_DETECTOR_DEVICE") or os.environ.get("VIGIL2_INFERENCE_DEVICE", "cpu"), torch))
    while line := sys.stdin.buffer.readline(MAX_LINE + 1):
        if len(line) > MAX_LINE or not line.endswith(b"\n"): raise RuntimeError("Request too large or cut short")
        try:
            message = json.loads(line); body = message["body"]
            if not isinstance(body, dict) or "video_path" in body: raise ValueError("Only pictures in the message are accepted")
            if message["endpoint"] != "/detect": raise ValueError("Unsupported request")
            reply = {"status": 200, "body": answer(detector, body)}
        except Exception:
            reply = {"status": 500, "body": {"error": "Local inference failed"}}
        wire.write(json.dumps(reply, separators=(",", ":"), allow_nan=False) + "\n"); wire.flush()


if __name__ == "__main__": main()
