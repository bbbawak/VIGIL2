"""Watches every person between two samples of a video and says how far their own pixels moved.

usage: pixel-follower.py VIDEO STEP_SECONDS FIRST_SAMPLE
One line of boxes in for every sample, in order: [[x0,y0,x1,y1], ...] as shares of the picture.
One line out for each: {"to": movement of the sample before into this one, "from": the reverse, of this sample's boxes}.
Movements are [dx, dy] as shares of the picture, or null for somebody who could not be followed.
"""
import json, re, subprocess, sys, threading
from pathlib import Path

PARTS = 6  # pictures looked at for each sample: 12 a second at two samples a second
WIDTH = 1280


class Reader:
    """Grey pictures every step/PARTS seconds. Picks frames exactly as the detector's reader does, so every sixth is a sample."""
    def __init__(self, source, step, first):
        self.gap, self.count = step / PARTS, 0
        start = first * step
        size = json.loads(subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation", "-of", "json", source], capture_output=True, check=True, timeout=30).stdout)["streams"][0]
        turned = any(abs(int(d.get("rotation", 0))) % 180 == 90 for d in size.get("side_data_list", []))
        w, h = (size["height"], size["width"]) if turned else (size["width"], size["height"])
        self.w = min(WIDTH, w) // 2 * 2; self.h = max(2, round(h * self.w / w / 2) * 2)
        pick = f"select='gte(t,selected_n*{self.gap:.9f}-0.00001)',showinfo=checksum=0,scale={self.w}:{self.h}:flags=area,format=gray"
        self.child = subprocess.Popen(["ffmpeg", "-hide_banner", "-nostats", "-v", "info", "-ss", f"{start:.2f}", "-i", source, "-an", "-sn", "-dn", "-vf", pick, "-fps_mode", "passthrough", "-f", "rawvideo", "pipe:1"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.times, self.more = [], threading.Condition()
        threading.Thread(target=self.listen, daemon=True).start()

    def listen(self):
        for line in self.child.stderr:
            at = re.search(rb"showinfo.* pts_time:\s*(-?[\d.]+)", line)
            if at:
                with self.more: self.times.append(float(at[1])); self.more.notify()
        with self.more: self.times.append(None); self.more.notify()

    def next(self):
        """The next picture, or None at the end or when its time is not the expected one."""
        data = self.child.stdout.read(self.w * self.h)
        if len(data) < self.w * self.h: return None
        with self.more:
            if not self.more.wait_for(lambda: self.times, 20): return None
            at = self.times.pop(0)
        late = -1 if at is None else at - self.count * self.gap; self.count += 1
        return data if -0.001 <= late < self.gap else None


def main():
    wire = sys.stdout; sys.stdout = sys.stderr
    sys.path.insert(0, str(Path(__file__).parent))
    import torch, numpy
    import follow_pixels
    torch.set_num_threads(3)
    source, step, first = sys.argv[1], float(sys.argv[2]), int(sys.argv[3])
    reader, before, last, lost = Reader(source, step, first), None, None, False
    with torch.inference_mode():
        for number, line in enumerate(sys.stdin):
            boxes = [[b[0] * reader.w, b[1] * reader.h, b[2] * reader.w, b[3] * reader.h] for b in json.loads(line)]
            pictures = [] if last is None else [last]
            for _ in range(1 if number == 0 else PARTS):
                data = None if lost else reader.next()
                if data is None: lost = True; break
                pictures.append(follow_pixels.pyramid(torch.from_numpy(numpy.frombuffer(data, numpy.uint8).reshape(reader.h, reader.w).copy()).float()))
            share = lambda rows: [m and [round(m[0] / reader.w, 5), round(m[1] / reader.h, 5)] for m in rows]
            whole = not lost and before is not None and len(pictures) == PARTS + 1
            answer = {"to": share(follow_pixels.follow(pictures, before)) if whole else [None] * len(before or []), "from": share(follow_pixels.follow(pictures[::-1], boxes)) if whole else [None] * len(boxes)}
            before, last = boxes, None if lost else pictures[-1]
            wire.write(json.dumps(answer, separators=(",", ":"), allow_nan=False) + "\n"); wire.flush()
    reader.child.kill()


if __name__ == "__main__": main()
