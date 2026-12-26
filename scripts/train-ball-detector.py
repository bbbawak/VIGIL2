"""Teach D-FINE small (Apache-2.0) to find a soccer ball in amateur phone footage. Offline, on this computer.

  data/bench/venv/bin/python scripts/train-ball-detector.py [--steps 1500] [--out data/bench/ball-model]

Trains only on the `train` split of the CC BY 4.0 box2boxcam set, leaving out labels no person reviewed.
The best checkpoint is picked on `val`. The held-out `test` match is never opened here.
"""
import csv, json, os, random, sys, time
from pathlib import Path
import numpy as np
from PIL import Image, ImageEnhance

BENCH = Path(__file__).resolve().parent.parent / "data" / "bench"
os.environ.update(HF_HOME=str(BENCH / "hf"), HF_HUB_OFFLINE="1", TOKENIZERS_PARALLELISM="false")
import torch
from torch.utils.data import DataLoader, Dataset

BASE = "ustc-community/dfine-small-obj2coco"
SIZE = 640
arg = lambda k, d: type(d)(sys.argv[sys.argv.index(k) + 1]) if k in sys.argv else d


def labels(file, w, h):
    rows = [[float(n) for n in line.split()[1:]] for line in Path(str(file).replace("/images/", "/labels/")).with_suffix(".txt").read_text().split("\n") if line.strip()]
    return np.array([[(c[0] - c[2] / 2) * w, (c[1] - c[3] / 2) * h, (c[0] + c[2] / 2) * w, (c[1] + c[3] / 2) * h] for c in rows]).reshape(-1, 4)


class Crops(Dataset):
    """Cut the same kind of close-up the app looks at: about a third of the width and half the height of the picture."""
    def __init__(self, files, length): self.files, self.length = files, length
    def __len__(self): return self.length
    def __getitem__(self, index):
        rng = random.Random(index * 7919 + 13)
        file = rng.choice(self.files)
        image = Image.open(file).convert("RGB"); w, h = image.size
        gt = labels(file, w, h)
        scale = rng.uniform(0.6, 1.25)
        cw, ch = min(w, round(711 * scale)), min(h, round(584 * scale))
        if len(gt) and rng.random() < 0.75:  # the rest are mostly empty grass, players and other false friends
            b = gt[rng.randrange(len(gt))]; cx, cy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
            x = cx - rng.uniform(0.05, 0.95) * cw; y = cy - rng.uniform(0.05, 0.95) * ch
        else:
            x, y = rng.uniform(0, w - cw), rng.uniform(0, h - ch)
        x, y = int(np.clip(x, 0, w - cw)), int(np.clip(y, 0, h - ch))
        image = image.crop((x, y, x + cw, y + ch)).resize((SIZE, SIZE), Image.BILINEAR)
        boxes = []
        for b in gt:
            c = [max(b[0], x), max(b[1], y), min(b[2], x + cw), min(b[3], y + ch)]
            if c[2] - c[0] < 0.4 * (b[2] - b[0]) or c[3] - c[1] < 0.4 * (b[3] - b[1]): continue
            boxes.append([((c[0] + c[2]) / 2 - x) / cw, ((c[1] + c[3]) / 2 - y) / ch, (c[2] - c[0]) / cw, (c[3] - c[1]) / ch])
        if rng.random() < 0.5:
            image = image.transpose(Image.FLIP_LEFT_RIGHT); boxes = [[1 - b[0], *b[1:]] for b in boxes]
        for kind in (ImageEnhance.Brightness, ImageEnhance.Contrast, ImageEnhance.Color):
            image = kind(image).enhance(rng.uniform(0.7, 1.3))
        return torch.from_numpy(np.asarray(image, np.float32).transpose(2, 0, 1) / 255), {"class_labels": torch.zeros(len(boxes), dtype=torch.long), "boxes": torch.tensor(boxes, dtype=torch.float32).reshape(-1, 4)}


def collate(rows): return torch.stack([r[0] for r in rows]), [r[1] for r in rows]


def main():
    import importlib.util
    from transformers import AutoImageProcessor, AutoModelForObjectDetection
    spec = importlib.util.spec_from_file_location("bench", Path(__file__).with_name("benchmark-detectors.py")); bench = importlib.util.module_from_spec(spec); spec.loader.exec_module(bench)
    import transformers.models.d_fine.modeling_d_fine as dfine
    # Same weighted sum as the original, written so the Mac's graphics chip can learn through it.
    dfine.DFineIntegral.forward = lambda self, x, project: (torch.softmax(x.reshape(-1, self.max_num_bins + 1), 1) * project.to(x.device).reshape(1, -1)).sum(1).reshape(x.shape[0], x.shape[1], -1)
    steps, batch, out = arg("--steps", 1500), arg("--batch", 4), Path(arg("--out", str(BENCH / "ball-model")))
    meta = {r["file_name"]: r for r in csv.DictReader(open(BENCH / "ball/metadata.csv"))}
    train = [str(BENCH / "ball" / n) for n, r in meta.items() if r["split"] == "train" and r["label_method"] != "auto_judge_unreviewed"]
    val = [str(BENCH / "ball" / n) for n, r in meta.items() if r["split"] == "val"][::3]
    assert not any("/test/" in f for f in train + val)
    print(len(train), "training pictures;", len(val), "pictures to pick the best checkpoint", flush=True)
    torch.manual_seed(0)
    processor = AutoImageProcessor.from_pretrained(BASE)
    model = AutoModelForObjectDetection.from_pretrained(BASE, num_labels=1, id2label={0: "sports ball"}, label2id={"sports ball": 0}, ignore_mismatched_sizes=True)
    # Start from what the original model already knows about a "sports ball" instead of from nothing.
    source = AutoModelForObjectDetection.from_pretrained(BASE); ball = next(int(k) for k, v in source.config.id2label.items() if v.lower() == "sports ball")
    old, new = source.state_dict(), model.state_dict(); copied = 0
    for k, v in new.items():
        if k in old and old[k].shape != v.shape:
            if old[k].dim() and old[k].shape[0] >= 80 and v.shape[0] <= 2: v.copy_(old[k][ball:ball + 1].expand_as(v)); copied += 1
    del source; print("class weights carried over:", copied, flush=True)
    model.to("mps").train()
    for m in model.modules():
        if isinstance(m, torch.nn.BatchNorm2d): m.eval()  # small batches would spoil the stored averages
    slow = [p for n, p in model.named_parameters() if p.requires_grad and "backbone" in n]; fast = [p for n, p in model.named_parameters() if p.requires_grad and "backbone" not in n]
    top = [2e-5, 1e-4]
    opt = torch.optim.AdamW([{"params": slow, "lr": top[0]}, {"params": fast, "lr": top[1]}], weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=top, total_steps=steps, pct_start=0.08)
    loader = DataLoader(Crops(train, steps * batch), batch_size=batch, num_workers=4, collate_fn=collate, persistent_workers=False)

    @torch.inference_mode()
    def check():
        model.eval(); rows = []
        for f in val:
            image = Image.open(f).convert("RGB"); w, h = image.size; grid = (3, 2) if w > h else (2, 3)
            places = bench.tiles(w, h, grid); crops = [image.crop(p) for p in places]
            found = processor.post_process_object_detection(model(**processor(images=crops, return_tensors="pt").to("mps")), threshold=0.01, target_sizes=[(c.height, c.width) for c in crops])
            b = torch.cat([r["boxes"].cpu() + torch.tensor([p[0], p[1], p[0], p[1]]) for r, p in zip(found, places)]); s = torch.cat([r["scores"].cpu() for r in found])
            from torchvision.ops import nms
            k = nms(b, s, 0.5); rows.append({"file": os.path.relpath(f, BENCH), "boxes": b[k].tolist(), "scores": s[k].tolist()})
        hits, found, _ = bench.match(rows, "balls", bench.near, 1e-9)
        model.train(); torch.mps.empty_cache()
        for m in model.modules():
            if isinstance(m, torch.nn.BatchNorm2d): m.eval()
        return bench.average_precision(hits, len(found))

    best = check(); print("before training, val AP", round(best, 3), flush=True); history = [[0, best]]
    start = time.time(); total = 0.0
    for step, (pixels, targets) in enumerate(loader, 1):
        loss = model(pixel_values=pixels.to("mps"), labels=[{k: v.to("mps") for k, v in t.items()} for t in targets]).loss
        if not torch.isfinite(loss): opt.zero_grad(); sched.step(); print("skipped a bad step", step, flush=True); continue
        loss.backward(); torch.nn.utils.clip_grad_norm_(model.parameters(), 0.1); opt.step(); opt.zero_grad(); sched.step(); total += loss.item()
        if step % 10 == 0:
            torch.mps.empty_cache()  # the chip shares the Mac's memory; give back what this step no longer needs
            if torch.mps.driver_allocated_memory() > 9e9: raise SystemExit("Stopped: training needs too much memory on this computer.")
        if step % 50 == 0: print(f"step {step}/{steps} loss {total / 50:.2f} {(time.time() - start) / step:.2f}s each", flush=True); total = 0.0
        if step % arg("--check", 300) == 0 or step == steps:
            ap = check(); history.append([step, ap]); print("val AP", round(ap, 3), flush=True)
            if ap > best: best = ap; model.save_pretrained(out); processor.save_pretrained(out)
    out.mkdir(parents=True, exist_ok=True); (out / "training.json").write_text(json.dumps({"base": BASE, "base_license": "Apache-2.0", "data": "Totorotibo84/box2boxcam-football-ball-detection-dataset (CC BY 4.0, Thibault Gillard)", "pictures": len(train), "steps": steps, "batch": batch, "val_ap": history}, indent=1))
    print("best val AP", round(best, 3), "saved to", out)


if __name__ == "__main__": main()
