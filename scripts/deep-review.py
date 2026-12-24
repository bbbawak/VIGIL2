"""Follow one person-marked player through at most 30 seconds with SAM 2.1.

Reads one JSON request on stdin; writes JSON lines on stdout. Local only: no network, no identity,
no face data. A returned box is a visual match to the marked player, never proof of who it is.
"""
import json, os, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

MODEL_SHA = "7402e0d864fa82708a20fbd15bc84245c2f26dff0eb43a4b5b93452deb34be69"
STEP, MAX_SEC = .25, 30
sys.path.insert(0, str(Path(__file__).resolve().parent))

def wait_for_copies(torch):
    """SAM 2 copies memory off the GPU with non_blocking=True. On Apple GPUs the CPU can read it
    before it arrives, which silently loses the player. Always wait for the copy."""
    original = torch.Tensor.to
    if getattr(original, "_waits", False): return
    def to(self, *args, **kwargs):
        kwargs.pop("non_blocking", None)
        return original(self, *args, **kwargs)
    to._waits = True
    torch.Tensor.to = to

def mask_box(mask):
    import cv2, numpy as np
    h, w = mask.shape
    n, _, stats, _ = cv2.connectedComponentsWithStats(mask.astype(np.uint8))
    if n < 2: return None
    x, y, bw, bh, area = map(int, max(stats[1:], key=lambda s: s[4]))
    if area < 4 or area < .65*int(mask.sum()): return None
    return [x/w, y/h, (x+bw)/w, (y+bh)/h]

class Gate:
    """FOUND until the player disappears or the box jumps. After that nothing is accepted
    again until a person re-marks the player."""
    def __init__(self): self.last = None; self.stopped = None
    def add(self, t, box):
        if self.stopped is not None: return {"t": t, "state": "UNCONFIRMED" if box else "NOT_FOUND", "box": box}
        if box and self.last:
            a, b = self.last, box; aw, ah, bw, bh = a[2]-a[0], a[3]-a[1], b[2]-b[0], b[3]-b[1]
            dx, dy = abs(a[0]+a[2]-b[0]-b[2])/2, abs(a[1]+a[3]-b[1]-b[3])/2
            ratio = (bw*bh)/max(1e-9, aw*ah)
            if dx > 4*max(aw, bw) or dy > 2*max(ah, bh) or not .2 <= ratio <= 5:
                self.stopped = t; return {"t": t, "state": "UNCONFIRMED", "box": box}
        if not box: self.stopped = t; return {"t": t, "state": "NOT_FOUND", "box": None}
        self.last = box
        return {"t": t, "state": "FOUND", "box": box}

def request(raw):
    r = json.loads(raw); box = [float(v) for v in r["box"]]; start, sec = float(r["startSec"]), float(r["durationSec"])
    if len(box) != 4 or not all(0 <= v <= 1 for v in box) or box[0] >= box[2] or box[1] >= box[3]: raise ValueError("Invalid player box.")
    if not (start >= 0 and STEP*2 <= sec <= MAX_SEC): raise ValueError("Deep review covers up to 30 seconds.")
    return Path(r["video"]), start, sec, box

def extract(video, start, sec, out):
    """Same accurate seek as the app's other samples; the phone's rotation is applied."""
    times = [round(start+i*STEP, 3) for i in range(int(sec/STEP+1e-6))]
    def one(i):
        p = out/f"{i:05}.jpg"
        subprocess.run(["ffmpeg", "-v", "error", "-ss", str(times[i]), "-i", str(video), "-frames:v", "1", "-vf", "scale='min(1280,iw)':-2", "-q:v", "2", str(p)], check=False, timeout=30, stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return p.exists() and p.stat().st_size > 0
    with ThreadPoolExecutor(3) as pool: ok = list(pool.map(one, range(len(times))))
    good = ok.index(False) if False in ok else len(ok)
    for i in range(good, len(ok)): (out/f"{i:05}.jpg").unlink(missing_ok=True)
    if good < 2: raise ValueError("Could not read enough video after the marked moment.")
    return times[:good]

def emit(**row): print(json.dumps(row), flush=True)

def main():
    import hashlib
    video, start, sec, box = request(sys.stdin.read())
    home = Path(os.environ["VIGIL2_SAM_DIR"]); weights = home/"sam2.1_hiera_tiny.pt"
    if hashlib.sha256(weights.read_bytes()).hexdigest() != MODEL_SHA: raise ValueError("Unexpected Deep review model file.")
    sys.path.insert(0, str(home/"code")); sys.path.append(str(home/"deps"))
    from unittest.mock import patch
    import cv2, numpy as np, torch
    from PIL import Image
    import importlib
    device = importlib.import_module("inference-device").resolve_device(os.environ.get("VIGIL2_DEEP_REVIEW_DEVICE", "mps"), torch)
    wait_for_copies(torch); cv2.setNumThreads(1)
    from sam2.build_sam import build_sam2_video_predictor
    from sam2.utils.misc import _load_img_as_tensor
    def lazy(video_path, image_size, **_):
        files = sorted(Path(video_path).glob("*.jpg"))
        with Image.open(files[0]) as im: w, h = im.size
        mean, std = (torch.tensor(v)[:, None, None] for v in ([.485, .456, .406], [.229, .224, .225]))
        class Frames:
            def __len__(self): return len(files)
            def __getitem__(self, i): return _load_img_as_tensor(files[i], image_size)[0].float().sub_(mean).div_(std)
        return Frames(), h, w
    began = time.monotonic(); rows = []; gate = Gate()
    with tempfile.TemporaryDirectory(prefix="vigil2-deep-") as d, torch.inference_mode():
        times = extract(video, start, sec, Path(d)); emit(type="progress", done=0, total=len(times))
        model = build_sam2_video_predictor("configs/sam2.1/sam2.1_hiera_t.yaml", str(weights), device=device, apply_postprocessing=False)
        with patch("sam2.sam2_video_predictor.load_video_frames", lazy):
            state = model.init_state(d, offload_video_to_cpu=True, offload_state_to_cpu=True)
        w, h = state["video_width"], state["video_height"]
        model.add_new_points_or_box(state, frame_idx=0, obj_id=1, box=np.array(box, dtype=np.float32)*np.array([w, h, w, h], dtype=np.float32))
        keep = max(model.max_obj_ptrs_in_encoder, model.num_maskmem*model.memory_temporal_stride_for_eval)+2
        for i, _, scores in model.propagate_in_video(state, start_frame_idx=0):
            rows.append(gate.add(times[i], mask_box((scores[0, 0] > 0).cpu().numpy())))
            for per in state["output_dict_per_obj"].values():
                cache = per["non_cond_frame_outputs"]
                for k in [k for k in cache if k < i-keep]: del cache[k]
            emit(type="progress", done=i+1, total=len(times))
    emit(type="result", observations=rows, stoppedAtSec=gate.stopped, device=device, elapsedSec=round(time.monotonic()-began, 1))

if __name__ == "__main__":
    try: main()
    except (ValueError, KeyError, FileNotFoundError) as e:
        emit(type="error", message=str(e) if isinstance(e, ValueError) else "Deep review is not installed correctly."); sys.exit(1)
