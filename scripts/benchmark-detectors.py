"""Compare player and ball detectors on the same labelled pictures. Offline; data and weights stay in data/bench.

  data/bench/venv/bin/python scripts/benchmark-detectors.py run NAME [--players N] [--balls N]
  data/bench/venv/bin/python scripts/benchmark-detectors.py score

Players: 1080p broadcast frames, 15 clips (boxes for players, goalkeepers and referees).
Ball: the 396 held-out frames of an amateur match filmed on a phone; no model here was trained on it.
"""
import glob, json, os, sys, time
from pathlib import Path
import numpy as np
from PIL import Image

BENCH = Path(os.environ.get("VIGIL2_BENCH_DIR", Path(__file__).resolve().parent.parent / "data" / "bench"))
OUT = BENCH / "detections"
os.environ.update(HF_HOME=str(BENCH / "hf"), HF_HUB_OFFLINE="1", YOLO_AUTOINSTALL="false", HF_HUB_DISABLE_TELEMETRY="1")
DFS, DFM = "ustc-community/dfine-small-obj2coco", "ustc-community/dfine-medium-obj2coco"
RFS, RFM = "Roboflow/rf-detr-small", "Roboflow/rf-detr-medium"
# name: (kind, weights, (height, width) of the network input or None for the model's own, tile grid as columns x rows)
CANDIDATES = {
    "yolo11n-640 (current)": ("yolo", os.environ.get("VIGIL_DETECTOR_WEIGHTS", ""), 640, None),
    "yolo11n-1280": ("yolo", os.environ.get("VIGIL_DETECTOR_WEIGHTS", ""), 1280, None),
    "dfine-s-640": ("detr", DFS, (640, 640), None),
    "dfine-s-1280": ("detr", DFS, (736, 1280), None),
    "dfine-m-640": ("detr", DFM, (640, 640), None),
    "dfine-m-1280": ("detr", DFM, (736, 1280), None),
    "rfdetr-s-own": ("detr", RFS, None, None),
    "rfdetr-m-own": ("detr", RFM, None, None),
    "rfdetr-m-tiles": ("detr", RFM, None, (3, 2)),
    "dfine-s-tiles": ("detr", DFS, (640, 640), (3, 2)),
    # Exactly what the app runs: whole picture plus six close-ups, and the trained ball model.
    "app": ("app", str(BENCH.parent / "models" / "dfine"), None, None),
}
FLOOR = 0.01


def frames(kind, limit):
    if kind == "players":
        files = sorted(glob.glob(str(BENCH / "players/data/*/images/*.jpg")))
    else:
        files = sorted(glob.glob(str(BENCH / "ball/images/test/*.jpg")))
    step = max(1, len(files) // limit) if limit else 1
    return files[::step]


def truth(file, kind):
    w, h = Image.open(file).size
    rows = []
    label = Path(file.replace("/images/", "/labels/")).with_suffix(".txt")
    for line in label.read_text().split("\n"):
        v = line.split()
        if len(v) != 5 or (kind == "players" and v[0] == "0"):
            continue
        cx, cy, bw, bh = (float(n) for n in v[1:])
        rows.append([(cx - bw / 2) * w, (cy - bh / 2) * h, (cx + bw / 2) * w, (cy + bh / 2) * h])
    return np.array(rows).reshape(-1, 4)


def tiles(w, h, grid, overlap=0.15):
    cols, rows = grid
    tw, th = w / (cols - (cols - 1) * overlap), h / (rows - (rows - 1) * overlap)
    return [(round(c * tw * (1 - overlap)), round(r * th * (1 - overlap)), min(w, round(c * tw * (1 - overlap) + tw)), min(h, round(r * th * (1 - overlap) + th))) for r in range(rows) for c in range(cols)]


def make(name):
    import torch
    kind, weights, size, grid = CANDIDATES[name]
    if kind == "app":
        import importlib.util
        spec = importlib.util.spec_from_file_location("bridge", Path(__file__).with_name("detector-bridge.py")); bridge = importlib.util.module_from_spec(spec); spec.loader.exec_module(bridge)
        app = bridge.Detector(weights, "mps")

        def both(image):
            players, balls = app(image, FLOOR, FLOOR); rows = [(*r, 0) for r in players] + [(*r, 1) for r in balls]
            return np.array([r[0] for r in rows]).reshape(-1, 4), np.array([r[1] for r in rows]), np.array([r[2] for r in rows])
        return both
    if kind == "yolo":
        from ultralytics import YOLO
        model = YOLO(weights)

        def yolo(image):
            r = model.predict(image, imgsz=size, conf=FLOOR, max_det=300, device="mps", verbose=False, classes=[0, 32])[0].boxes
            return r.xyxy.cpu().numpy(), r.conf.cpu().numpy(), (r.cls.cpu().numpy() == 32).astype(int)
        return yolo
    from transformers import AutoImageProcessor, AutoModelForObjectDetection
    from torchvision.ops import batched_nms
    processor = AutoImageProcessor.from_pretrained(weights)
    model = AutoModelForObjectDetection.from_pretrained(weights).to("mps").eval()
    labels = {k: v.lower() for k, v in model.config.id2label.items()}
    person = next(k for k, v in labels.items() if v == "person")
    ball = next(k for k, v in labels.items() if v == "sports ball")
    extra = {"size": {"height": size[0], "width": size[1]}} if size else {}

    @torch.inference_mode()
    def detr(image):
        w, h = image.size
        boxes = tiles(w, h, grid) if grid else [(0, 0, w, h)]
        crops = [image.crop(b) for b in boxes]
        inputs = processor(images=crops, return_tensors="pt", **extra).to("mps")
        found = processor.post_process_object_detection(model(**inputs), threshold=FLOOR, target_sizes=[(c.height, c.width) for c in crops])
        b = torch.cat([f["boxes"].cpu() + torch.tensor([o[0], o[1], o[0], o[1]]) for f, o in zip(found, boxes)])
        s = torch.cat([f["scores"].cpu() for f in found]); l = torch.cat([f["labels"].cpu() for f in found])
        keep = (l == person) | (l == ball)
        b, s, l = b[keep], s[keep], l[keep]
        if grid:
            k = batched_nms(b, s, l, 0.6); b, s, l = b[k], s[k], l[k]
        return b.numpy(), s.numpy(), (l == ball).int().numpy()
    return detr


def run(name, limits):
    import torch
    predict = make(name); result = {"name": name}
    for kind in ("players", "balls"):
        files = frames(kind, limits[kind]); rows = []; times = []
        for i, f in enumerate(files):
            image = Image.open(f).convert("RGB"); image.load()
            t = time.perf_counter(); b, s, c = predict(image); times.append(time.perf_counter() - t)
            keep = c == (1 if kind == "balls" else 0)
            rows.append({"file": os.path.relpath(f, BENCH), "boxes": np.round(b[keep], 1).tolist(), "scores": np.round(s[keep], 4).tolist()})
        result[kind] = rows; result[kind + "_ms"] = round(1000 * float(np.median(times[3:])), 1)
    result["gpu_mb"] = round(torch.mps.driver_allocated_memory() / 1e6)
    OUT.mkdir(exist_ok=True)
    (OUT / (name.split(" ")[0] + ".json")).write_text(json.dumps(result))
    print(name, result["players_ms"], "ms", result["gpu_mb"], "MB", flush=True)


def overlap(a, b):
    if not len(a) or not len(b): return np.zeros((len(a), len(b)))
    lt = np.maximum(a[:, None, :2], b[None, :, :2]); rb = np.minimum(a[:, None, 2:], b[None, :, 2:])
    inter = np.prod(np.clip(rb - lt, 0, None), 2)
    area = lambda q: (q[:, 2] - q[:, 0]) * (q[:, 3] - q[:, 1])
    return inter / (area(a)[:, None] + area(b)[None] - inter)


def on_pitch(boxes, gt):
    """Crowd and bench are unlabelled, so only judge boxes whose feet are inside the area the labelled people cover."""
    import cv2
    if len(gt) < 3 or not len(boxes): return np.zeros(len(boxes), bool)
    hull = cv2.convexHull(np.stack([(gt[:, 0] + gt[:, 2]) / 2, gt[:, 3]], 1).astype(np.float32))
    return np.array([cv2.pointPolygonTest(hull, (float((b[0] + b[2]) / 2), float(b[3])), True) > -15 for b in boxes])


def near(gt, boxes):
    """A ball is found when the centre is within one ball width (at least 8 pixels): a 1-pixel slip ruins overlap on a tiny ball."""
    if not len(gt) or not len(boxes): return np.zeros((len(gt), len(boxes)))
    c = lambda q: (q[:, :2] + q[:, 2:]) / 2
    dist = np.linalg.norm(c(gt)[:, None] - c(boxes)[None], axis=2)
    limit = np.maximum(8, (gt[:, 2:] - gt[:, :2]).max(1))[:, None]
    return np.where(dist <= limit, 1 - dist / (limit * 1.001), 0)


def match(rows, kind, how, threshold):
    """Greedy, highest score first. Returns score-sorted (score, correct, image) plus the best score that found each labelled box."""
    hits = []; found = []; sizes = []
    for image, row in enumerate(rows):
        gt = truth(str(BENCH / row["file"]), kind)
        b, s = np.array(row["boxes"]).reshape(-1, 4), np.array(row["scores"])
        o = how(gt, b); used = np.zeros(len(gt), bool); best = np.zeros(len(gt)); keep = np.ones(len(b), bool)
        inside = on_pitch(b, gt) if kind == "players" else keep
        for j in np.argsort(-s):
            i = int(np.argmax(np.where(used, -1, o[:, j]))) if len(gt) else -1
            good = i >= 0 and not used[i] and o[i, j] >= threshold
            if good: used[i] = True; best[i] = s[j]
            elif not inside[j]: continue
            hits.append((s[j], good, image))
        found += best.tolist(); sizes += (gt[:, 3] - gt[:, 1]).tolist()
    hits.sort(key=lambda x: -x[0])
    return np.array([(h[0], h[1], h[2]) for h in hits]).reshape(-1, 3), np.array(found), np.array(sizes)


def average_precision(hits, total):
    tp = np.cumsum(hits[:, 1]); precision = tp / np.arange(1, len(hits) + 1); recall = tp / total
    envelope = np.maximum.accumulate(precision[::-1])[::-1]
    return float(np.mean([envelope[recall >= r].max() if (recall >= r).any() else 0 for r in np.linspace(0, 1, 101)]))


def score():
    table = []
    for f in sorted(OUT.glob("*.json")):
        d = json.loads(f.read_text()); r = {"name": d["name"], "ms": d["players_ms"], "gpu_mb": d["gpu_mb"], "player_images": len(d["players"]), "ball_images": len(d["balls"])}
        aps = []
        for t in np.arange(0.5, 1, 0.05):
            hits, found, sizes = match(d["players"], "players", overlap, t)
            aps.append(average_precision(hits, len(found)))
            if len(aps) == 1:
                tp = np.cumsum(hits[:, 1]); n = np.arange(1, len(hits) + 1); f1 = 2 * tp / (n + len(found)); k = int(np.argmax(f1)); cut = hits[k, 0]
                small = sizes < 50
                r.update(players=len(found), threshold=round(float(cut), 3), precision=tp[k] / n[k], recall=tp[k] / len(found), recall_small=float((found[small] >= cut).mean()), small=int(small.sum()))
        r.update(ap50=aps[0], ap=float(np.mean(aps)))
        hits, found, sizes = match(d["balls"], "balls", near, 1e-9)
        r["balls"] = len(found); r["ball_ap"] = average_precision(hits, len(found)) if len(hits) else 0
        wrong = np.cumsum(1 - hits[:, 1]); per = 0.1 * len(d["balls"])
        allowed = hits[wrong <= per]
        r["ball_recall_at_1_wrong_in_10"] = float(allowed[:, 1].sum() / len(found)) if len(allowed) else 0
        r["ball_recall_any_score"] = float((found > 0).mean())
        table.append({k: round(v, 3) if isinstance(v, float) else v for k, v in ((k, float(v) if isinstance(v, np.floating) else v) for k, v in r.items())})
    table.sort(key=lambda r: -r["ap"])
    (BENCH / "detector-scores.json").write_text(json.dumps(table, indent=1))
    keys = ["name", "ap", "ap50", "precision", "recall", "recall_small", "threshold", "ball_ap", "ball_recall_at_1_wrong_in_10", "ball_recall_any_score", "ms", "gpu_mb"]
    print(" | ".join(keys))
    for r in table: print(" | ".join(str(r[k]) for k in keys))
    print({k: table[0][k] for k in ("player_images", "players", "small", "ball_images", "balls")})


if __name__ == "__main__":
    if sys.argv[1] == "run":
        arg = lambda k, d: int(sys.argv[sys.argv.index(k) + 1]) if k in sys.argv else d
        for n in (CANDIDATES if sys.argv[2] == "all" else [sys.argv[2]]):
            try: run(n, {"players": arg("--players", 124), "balls": arg("--balls", 0)})
            except Exception as e: print("FAILED", n, type(e).__name__, str(e)[:200], flush=True)
    else: score()
