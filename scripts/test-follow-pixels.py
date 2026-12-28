import json, subprocess, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import torch
import torch.nn.functional as F
import follow_pixels as fp

def cloth(seed, h, w, size=5):
    g = torch.Generator().manual_seed(seed); return F.interpolate(torch.rand(1, 1, h // size + 2, w // size + 2, generator=g) * 200 + 30, size=(h, w), mode="bicubic", align_corners=False)[0, 0].clamp(0, 255)
GRASS = cloth(1, 400, 700)
def scene(people, camera=(0, 0)):
    out = torch.roll(GRASS, (round(camera[1]), round(camera[0])), (0, 1)).clone()
    for seed, x, y in people: out[y:y + 50, x:x + 22] = cloth(seed, 50, 22, 11)
    return fp.pyramid(out)
box = lambda x, y: [x, y, x + 22, y + 50]

class Follow(unittest.TestCase):
    def near(self, got, want, within=.7):
        self.assertIsNotNone(got); self.assertLess(abs(got[0] - want[0]) + abs(got[1] - want[1]), within, (got, want))
    def test_two_people_moving_different_ways(self):
        shots = [scene([(5, 100 + 7 * k, 100 + 2 * k), (6, 400 - 7 * k, 200)]) for k in range(6)]
        a, b = fp.follow(shots, [box(100, 100), box(400, 200)]); self.near(a, (35, 10)); self.near(b, (-35, 0))
    def test_a_fast_camera_pan(self):
        shots = [scene([(5, 100 + 30 * k, 100)], (30 * k, 0)) for k in range(5)]; self.near(fp.follow(shots, [box(100, 100)])[0], (120, 0))
    def test_backwards_is_the_opposite(self):
        shots = [scene([(5, 100 + 7 * k, 100)]) for k in range(4)]; self.near(fp.follow(shots[::-1], [box(121, 100)])[0], (-21, 0))
    def test_somebody_who_vanishes_is_not_followed(self):
        shots = [scene([(5, 100, 100)]), scene([(5, 109, 100)]), fp.pyramid(cloth(9, 400, 700))]; self.assertEqual(fp.follow(shots, [box(100, 100)]), [None])
    def test_plain_cloth_is_not_followed(self):
        self.assertEqual(fp.follow([fp.pyramid(torch.full((400, 700), 90.)) for _ in range(3)], [box(100, 100)]), [None])
    def test_people_at_the_edge_and_nobody(self):
        shots = [scene([(5, 0, 0)]) for _ in range(3)]; fp.follow(shots, [[-5, -5, 17, 45], [690, 380, 712, 430]]); self.assertEqual(fp.follow(shots, []), [])

class Program(unittest.TestCase):
    """The whole program on a small video made here: a box sliding over a pattern."""
    def run_on(self, rate, seconds, people, first=0):
        with tempfile.TemporaryDirectory() as d:
            v = d + "/v.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", f"testsrc2=s=640x360:r={rate}:d={seconds}", "-f", "lavfi", "-i", f"mandelbrot=s=40x90:r={rate}:end_scale=0.3", "-filter_complex", "[0]hue=s=0,boxblur=6[a];[1]trim=end_frame=1,loop=-1:1,setpts=N/FRAME_RATE/TB[b];[a][b]overlay=x='100+60*t':y=120:shortest=0", "-t", str(seconds), "-c:v", "mpeg4", "-q:v", "2", "-y", v], check=True)
            r = subprocess.run([sys.executable, str(Path(__file__).with_name("pixel-follower.py")), v, "0.5", str(first)], input="".join(json.dumps(p) + "\n" for p in people), capture_output=True, text=True, timeout=60)
            return [json.loads(l) for l in r.stdout.splitlines()]
    def test_movement_is_found_and_the_end_is_not_invented(self):
        at = lambda k: [[(100 + 30 * k) / 640, 120 / 360, (140 + 30 * k) / 640, 210 / 360]]
        for rate in (25, 59.94):
            out = self.run_on(rate, 2, [at(k) for k in range(6)])
            self.assertEqual(len(out), 6); self.assertEqual(out[0], {"to": [], "from": [None]})
            for k in (1, 2, 3):
                self.assertIsNotNone(out[k]["to"][0], (rate, k)); self.assertAlmostEqual(out[k]["to"][0][0], 30 / 640, delta=.006); self.assertAlmostEqual(out[k]["from"][0][0], -30 / 640, delta=.006)
            self.assertEqual(out[5], {"to": [None], "from": [None]})
        out = self.run_on(25, 2, [at(2), at(3)], first=2); self.assertAlmostEqual(out[1]["to"][0][0], 30 / 640, delta=.006)

if __name__ == "__main__": unittest.main()
