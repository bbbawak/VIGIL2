"""Sorts everybody in an analysed recording into people to choose from. Runs on this computer and names nobody.

between VIDEO OUT   {"step": seconds between samples, "count": n, "most": n} on stdin. Finds people halfway between every two samples, which keeps
                    people apart where two samples are too far apart. Adds a line per picture to OUT, carries on where OUT ends, stops after "most"
prepare VIDEO OUT   people on stdin: {"step": seconds between samples, "aspect": width/height, "people": [[sample, x0, y0, x1, y1, short track, long track], ...]}
                    writes OUT (numbers only) and prints progress, then {"groups": group of every person, in order}
ask OUT             {"mine": [groups], "no": [groups], "quiet": [groups], "busy": [samples], "show": n} on stdin
                    prints {"at": the sample most worth asking about, "next": [[group, chance], ...] seen in it}
                    with "pick": group, prints {"sure": [groups that clearly are the same person as mine and the pick]}
"""
import json, os, re, subprocess, sys
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
import licence_guard
from player_groups import Groups, Joiner, adapt, join, kits, next_tap, places, surely

WIDTH, SHORTEST = 1280, 20


def colours(crop):
    """Counts of coarse colours in four bands from head to feet, leaving out grass."""
    h, w, _ = crop.shape; crop = crop[:, int(w * .25):max(int(w * .75), int(w * .25) + 1)]; out = []
    for low, high in ((.02, .2), (.2, .5), (.5, .7), (.7, 1)):
        b = crop[int(h * low):max(int(h * high), int(h * low) + 1)].reshape(-1, 3).astype(int); grass = (b[:, 1] > b[:, 0] + 8) & (b[:, 1] > b[:, 2] + 8)
        if (~grass).sum() > 4: b = b[~grass]
        v = np.bincount((b[:, 0] // 43) * 36 + (b[:, 1] // 43) * 6 + b[:, 2] // 43, minlength=216).astype(np.float32); out.append(np.sqrt(v / v.sum()))
    return np.concatenate(out)


class Looks:
    def __init__(self, folder, device):
        import torch
        from transformers import AutoModel
        self.torch, self.device = torch, device; torch.set_num_threads(3)
        self.model = AutoModel.from_pretrained(folder, local_files_only=True, use_safetensors=True).eval().to(device)
        self.mean, self.sd = (torch.tensor(v).view(3, 1, 1) for v in ((.485, .456, .406), (.229, .224, .225)))

    def __call__(self, crops):
        from PIL import Image
        t = self.torch; x = t.stack([(t.from_numpy(np.asarray(Image.fromarray(c).resize((112, 224), Image.BICUBIC)).copy()).permute(2, 0, 1) / 255 - self.mean) / self.sd for c in crops])
        with t.inference_mode():
            h = self.model(pixel_values=x.to(self.device)).last_hidden_state; g = h[:, 1:].reshape(len(crops), 16, 8, -1)[:, :, 1:7]
            return t.cat([h[:, 0]] + [g[:, a:b].mean((1, 2)) for a, b in ((0, 4), (4, 9), (9, 16))], 1).cpu().numpy().astype(np.float16)


def pictures(source, gap):
    """One colour picture every `gap` seconds, with its number. Picks frames the way the detector's reader does."""
    s = json.loads(subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation", "-of", "json", source], capture_output=True, check=True, timeout=30).stdout)["streams"][0]
    turned = any(abs(int(d.get("rotation", 0))) % 180 == 90 for d in s.get("side_data_list", [])); w0, h0 = (s["height"], s["width"]) if turned else (s["width"], s["height"])
    w = min(WIDTH, w0) // 2 * 2; h = max(2, round(h0 * w / w0 / 2) * 2)
    child = subprocess.Popen(["ffmpeg", "-nostdin", "-v", "error", "-i", source, "-an", "-sn", "-dn", "-vf", f"select='gte(t,selected_n*{gap:.9f}-0.00001)',scale={w}:{h}:flags=area,format=rgb24", "-fps_mode", "passthrough", "-f", "rawvideo", "pipe:1"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    try:
        n = 0
        while len(data := child.stdout.read(w * h * 3)) == w * h * 3: yield n, np.frombuffer(data, np.uint8).reshape(h, w, 3); n += 1
    finally: child.kill(); child.wait()


def between(source, out, say):
    import importlib.util
    from PIL import Image
    licence_guard.refuse(); job = json.load(sys.stdin); step, count, out = job["step"], job["count"], Path(out)
    text = out.read_bytes() if out.exists() else b""; text = text[:text.rfind(b"\n") + 1]; out.write_bytes(text); first = text.count(b"\n"); last = min(count, first + job["most"])
    if first < last:
        spec = importlib.util.spec_from_file_location("bridge", Path(__file__).with_name("detector-bridge.py")); bridge = importlib.util.module_from_spec(spec); spec.loader.exec_module(bridge)
        detector = bridge.Detector(Path(os.environ["VIGIL2_DETECTOR_DIR"]), os.environ.get("VIGIL2_DETECTOR_DEVICE", "cpu")); n = first
        # A steady rate, so a gap in the video repeats a picture and never shifts the ones after it.
        child = subprocess.Popen(["ffmpeg", "-nostdin", "-v", "error", "-ss", f"{(first + .5) * step:.3f}", "-i", source, "-an", "-sn", "-dn", "-vf", f"fps=1/{step}:round=up", "-frames:v", str(last - first), "-f", "image2pipe", "-c:v", "ppm", "pipe:1"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        with out.open("a") as file:
            try:
                while n < last and (head := child.stdout.readline()):
                    w, h = map(int, child.stdout.readline().split()); child.stdout.readline(); image = Image.frombytes("RGB", (w, h), child.stdout.read(w * h * 3))
                    file.write(json.dumps([[round(v, 5) for v in (b[0] / w, b[1] / h, b[2] / w, b[3] / h)] + [round(s, 3)] for b, s in bridge.on_pitch(image, detector(image, ball=False)[0])[:100]], separators=(",", ":")) + "\n"); file.flush(); n += 1
                    if n % 5 == 0: say({"done": n, "total": count})
            finally: child.kill(); child.wait()
            if n == first: file.write("[]\n" * (count - first)); last = count  # the video ends here
            elif n < last: last = n
    say({"done": last, "total": count, "ready": last >= count})


def prepare(source, out, say):
    licence_guard.refuse(); job = json.load(sys.stdin); rows = np.array(job["people"], float); frame = rows[:, 0].astype(int); box = rows[:, 1:5]; piece, chain = (np.unique(rows[:, k], return_inverse=True)[1] for k in (5, 6))
    every = max(1, round(1 / job["step"])); model = Looks(os.environ["VIGIL2_LOOKS_DIR"], os.environ.get("VIGIL2_DETECTOR_DEVICE", "cpu")); last = int(frame.max())
    order = np.argsort(frame, kind="stable"); at = np.split(order, np.searchsorted(frame[order], np.arange(1, last + 1))); who, deep, colour = [], [], []
    for n, picture in pictures(source, every * job["step"]):
        f = n * every
        if f > last: break
        h, w, _ = picture.shape; crops = []
        for i in at[f]:
            x0, y0, x1, y1 = box[i] * [w, h, w, h]
            if y1 - y0 < SHORTEST or x1 - x0 < 4: continue
            hidden = max((max(0, min(x1, b[2] * w) - max(x0, b[0] * w)) * max(0, min(y1, b[3] * h) - max(y0, b[1] * h)) for b in box[at[f]][at[f] != i]), default=0) / ((x1 - x0) * (y1 - y0))
            if hidden < .3: crop = picture[max(0, int(y0)):int(y1) + 1, max(0, int(x0)):int(x1) + 1]; crops.append(crop); who.append(i); colour.append(colours(crop).astype(np.float16))
        if crops: deep.append(model(crops))
        if n % 10 == 0: say({"done": f, "total": last + 1})
    if len(who) < 20: raise SystemExit("Too few clear pictures of people.")
    who = np.array(who); colour = np.stack(colour); look = np.zeros((len(frame), 64)); look[who] = adapt((np.concatenate(deep), colour), piece[who]); has = np.zeros(len(frame)); has[who] = 1
    kit = kits(colour.astype(np.float32), piece[who], piece.max() + 1); ground, team, shot = places(frame, box, piece, kit, job["aspect"], chain)
    groups = join(Groups(frame, ground, team, shot, look, has, kit[piece], piece), Joiner())
    np.savez(out, frame=frame, ground=ground.astype(np.float32), team=team.astype(np.float32), shot=shot, look=look.astype(np.float32), has=has, kit=kit[piece], group=groups.group)
    say({"groups": groups.group.tolist()})


def ask(state):
    want = json.load(sys.stdin); z = np.load(state, allow_pickle=False); groups = Groups(*(z[k] for k in ("frame", "ground", "team", "shot", "look", "has", "kit", "group")))
    if want.get("pick") is not None: return {"sure": surely(groups, Joiner(), [want["pick"], *want["mine"]], want["no"], want.get("busy", []))}
    at, people = next_tap(groups, Joiner(), want["mine"], want["no"], want.get("quiet", []), want.get("busy", []), want.get("show", 9)); return {"at": at, "next": people}


if __name__ == "__main__":
    wire = sys.stdout; sys.stdout = sys.stderr
    def say(row): wire.write(json.dumps(row, separators=(",", ":"), allow_nan=False) + "\n"); wire.flush()
    if sys.argv[1] == "between": between(sys.argv[2], sys.argv[3], say)
    elif sys.argv[1] == "prepare": prepare(sys.argv[2], sys.argv[3], say)
    else: say(ask(sys.argv[2]))
