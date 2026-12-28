"""Follow one person-marked player with SAM 2.1 until they are lost, for at most ten minutes a mark.

Reads one JSON request on stdin; writes JSON lines on stdout. Local only: no network, no identity,
no face data. A returned box is a visual match to the marked player, never proof of who it is.
"""
import json, os, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

MODEL_SHA = "7402e0d864fa82708a20fbd15bc84245c2f26dff0eb43a4b5b93452deb34be69"
STEP, MAX_SEC = .25, 600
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
    """The box around the biggest connected patch, or None when the mask is tiny or scattered.
    Written out here because the OpenCV package brings GPL video libraries with it."""
    import numpy as np
    m = np.asarray(mask).astype(bool); h, w = m.shape
    edge = np.diff(np.pad(m, ((0, 0), (1, 1))).astype(np.int8), axis=1)
    rows, starts = (v.tolist() for v in np.nonzero(edge == 1)); ends = np.nonzero(edge == -1)[1].tolist()
    parent = list(range(len(rows)))  # one entry per horizontal run of pixels
    def root(i):
        while parent[i] != i: parent[i] = parent[parent[i]]; i = parent[i]
        return i
    above = 0
    for i, y in enumerate(rows):  # join runs that touch in neighbouring rows, corners included
        while rows[above] < y-1 or (rows[above] == y-1 and ends[above] < starts[i]): above += 1
        k = above
        while rows[k] == y-1 and starts[k] <= ends[i]:
            a, b = root(i), root(k); parent[max(a, b)] = min(a, b); k += 1
    patches = {}
    for i, (y, x0, x1) in enumerate(zip(rows, starts, ends)):
        p = patches.setdefault(root(i), [0, w, h, 0, 0])
        p[:] = p[0]+x1-x0, min(p[1], x0), min(p[2], y), max(p[3], x1), max(p[4], y+1)
    if not patches: return None
    area, x0, y0, x1, y1 = max(patches.values(), key=lambda p: p[0])
    if area < 4 or area < .65*int(m.sum()): return None
    return [round(v, 5) for v in (x0/w, y0/h, x1/w, y1/h)]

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

def small(image):
    """A 96x54 copy, enough to tell one camera shot from another."""
    import numpy as np
    return np.asarray(image.convert("RGB").resize((96, 54), 4), dtype=np.float32)  # 4 = average each block

def new_shot(a, b, fade=False):
    """True when picture b comes from another camera shot than a: the colours differ AND no sliding of
    one over the other makes them agree. A pan slides; a small head or a light change keeps the rest.
    Someone filling a fifth of the view can also count as a cut: the follow then stops and asks, which is the safe mistake.
    `fade` is the stricter limit for pictures half a second apart, which catches slow fades."""
    import numpy as np
    count = lambda v: np.bincount(((v//43).astype(int)*(36, 6, 1)).sum(2).ravel(), minlength=216)/(v.shape[0]*v.shape[1])
    colour = np.abs(count(a)-count(b)).sum()/2
    if colour < (.3 if fade else .15): return False
    limit, (h, w) = (.4 if fade else .6 if colour >= .28 else .45), a.shape[:2]; x, y = a.mean(2), b.mean(2)
    for dy in range(-12, 13, 2):
        for dx in range(-48, 49, 2):
            p = x[max(0, dy):h+min(0, dy), max(0, dx):w+min(0, dx)]; q = y[max(0, -dy):h+min(0, -dy), max(0, -dx):w+min(0, -dx)]
            p, q = p-p.mean(), q-q.mean()
            if (p*q).sum() >= limit*(np.sqrt((p*p).sum()*(q*q).sum())+1e-6): return False
    return True

def request(raw):
    r = json.loads(raw); box = [float(v) for v in r["box"]]; start, sec = float(r["startSec"]), float(r["durationSec"])
    if len(box) != 4 or not all(0 <= v <= 1 for v in box) or box[0] >= box[2] or box[1] >= box[3]: raise ValueError("Invalid player box.")
    if not (start >= 0 and STEP*2 <= sec <= MAX_SEC): raise ValueError("One mark covers up to ten minutes.")
    return Path(r["video"]), start, sec, box

class EndOfVideo(Exception): pass

class Reader:
    """Reads frames a few seconds ahead of the model, so a long follow never unpacks video it will not
    use. Same accurate seek as the app's other samples; the phone's rotation is applied."""
    AHEAD = 24
    def __init__(self, video, start, sec, out):
        self.video, self.out = video, out
        self.times = [round(start+i*STEP, 3) for i in range(int(sec/STEP+1e-6))]
        self.pool, self.jobs = ThreadPoolExecutor(3), {}
    def _read(self, i):
        p = self.out/f"{i:05}.jpg"
        subprocess.run(["ffmpeg", "-v", "error", "-ss", str(self.times[i]), "-i", str(self.video), "-frames:v", "1", "-vf", "scale='min(1280,iw)':-2", "-q:v", "2", str(p)], check=False, timeout=30, stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return p if p.exists() and p.stat().st_size > 0 else None
    def frame(self, i):
        for k in range(i, min(len(self.times), i+self.AHEAD)):
            if k not in self.jobs: self.jobs[k] = self.pool.submit(self._read, k)
        p = self.jobs[i].result()
        if p is None: raise EndOfVideo()
        if i > 1 and i-1 in self.jobs: (self.out/f"{i-1:05}.jpg").unlink(missing_ok=True)
        return p
    def close(self): self.pool.shutdown(wait=True, cancel_futures=True)

def emit(**row): print(json.dumps(row), flush=True)

def main():
    import hashlib
    import licence_guard; licence_guard.refuse()
    video, start, sec, box = request(sys.stdin.read())
    home = Path(os.environ["VIGIL2_SAM_DIR"]); weights = home/"sam2.1_hiera_tiny.pt"
    if hashlib.sha256(weights.read_bytes()).hexdigest() != MODEL_SHA: raise ValueError("Unexpected Deep review model file.")
    sys.path.insert(0, str(home/"code")); sys.path.append(str(home/"deps"))
    from unittest.mock import patch
    import numpy as np, torch
    from PIL import Image
    import importlib
    device = importlib.import_module("inference-device").resolve_device(os.environ.get("VIGIL2_DEEP_REVIEW_DEVICE", "mps"), torch)
    wait_for_copies(torch)
    from sam2.build_sam import build_sam2_video_predictor
    from sam2.utils.misc import _load_img_as_tensor
    def lazy(video_path, image_size, **_):
        with Image.open(reader.frame(0)) as im: w, h = im.size
        mean, std = (torch.tensor(v)[:, None, None] for v in ([.485, .456, .406], [.229, .224, .225]))
        class Frames:
            def __len__(self): return len(reader.times)
            def __getitem__(self, i): return _load_img_as_tensor(reader.frame(i), image_size)[0].float().sub_(mean).div_(std)
        return Frames(), h, w
    began = time.monotonic(); rows = []; gate = Gate(); shots = []
    with tempfile.TemporaryDirectory(prefix="vigil2-deep-") as d, torch.inference_mode():
        reader = Reader(video, start, sec, Path(d)); times = reader.times; emit(type="progress", done=0, total=len(times))
        model = build_sam2_video_predictor("configs/sam2.1/sam2.1_hiera_t.yaml", str(weights), device=device, apply_postprocessing=False)
        try:
            with patch("sam2.sam2_video_predictor.load_video_frames", lazy):
                state = model.init_state(d, offload_video_to_cpu=True, offload_state_to_cpu=True)
        except EndOfVideo: raise ValueError("Could not read the video at the marked moment.")
        w, h = state["video_width"], state["video_height"]
        model.add_new_points_or_box(state, frame_idx=0, obj_id=1, box=np.array(box, dtype=np.float32)*np.array([w, h, w, h], dtype=np.float32))
        keep = max(model.max_obj_ptrs_in_encoder, model.num_maskmem*model.memory_temporal_stride_for_eval)+2
        try:
            for i, _, scores in model.propagate_in_video(state, start_frame_idx=0):
                with Image.open(reader.frame(i)) as im: shots = [*shots[-2:], small(im)]
                # After a camera cut the model may settle on a different player in the same place, so a person has to look.
                cut = len(shots) > 1 and new_shot(shots[-2], shots[-1]) or len(shots) > 2 and new_shot(shots[-3], shots[-1], fade=True)
                rows.append(gate.add(times[i], None if cut else mask_box((scores[0, 0] > 0).cpu().numpy())))
                for per in state["output_dict_per_obj"].values():
                    cache = per["non_cond_frame_outputs"]
                    for k in [k for k in cache if k < i-keep]: del cache[k]
                emit(type="progress", done=i+1, total=len(times))
                if gate.stopped is not None: break  # only a person can restart it, so stop working
        except EndOfVideo: pass
        finally: reader.close()
    if len(rows) < 2: raise ValueError("The player was lost right after the mark. Pick a clearer moment and draw a closer box.")
    emit(type="result", observations=rows, stoppedAtSec=gate.stopped, device=device, elapsedSec=round(time.monotonic()-began, 1))

if __name__ == "__main__":
    try: main()
    except (ValueError, KeyError, FileNotFoundError) as e:
        emit(type="error", message=str(e) if isinstance(e, ValueError) else "Deep review is not installed correctly."); sys.exit(1)
