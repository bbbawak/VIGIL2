import importlib.util, json, sys, tempfile, unittest
from pathlib import Path
import numpy as np
def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), Path(__file__).with_name(name+".py")); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m
deep, setup = load("deep-review"), load("setup-deep-review")
BOX = [.5, .5, .53, .6]
class Copies(unittest.TestCase):
    def test_gpu_copies_always_wait(self):
        calls = []
        class Tensor:
            def to(self, *a, **k): calls.append((a, k)); return self
        class torch: pass
        torch.Tensor = Tensor
        deep.wait_for_copies(torch); deep.wait_for_copies(torch)
        Tensor().to("cpu", non_blocking=True, copy=True)
        self.assertEqual(calls, [(("cpu",), {"copy": True})])
class GateTest(unittest.TestCase):
    def states(self, boxes):
        g = deep.Gate(); return [g.add(i*.25, b)["state"] for i, b in enumerate(boxes)], g.stopped
    def test_normal_movement_is_kept(self):
        self.assertEqual(self.states([BOX, [.52, .5, .55, .6], [.55, .51, .58, .61]]), (["FOUND"]*3, None))
    def test_lost_player_is_never_resumed_automatically(self):
        self.assertEqual(self.states([BOX, None, BOX, BOX]), (["FOUND", "NOT_FOUND", "UNCONFIRMED", "UNCONFIRMED"], .25))
    def test_jump_or_size_change_stops(self):
        self.assertEqual(self.states([BOX, [.1, .5, .13, .6]])[0], ["FOUND", "UNCONFIRMED"])
        self.assertEqual(self.states([BOX, [.4, .3, .7, .8]])[0], ["FOUND", "UNCONFIRMED"])
class Request(unittest.TestCase):
    def test_limits(self):
        ok = dict(video="/x.mp4", startSec=1, durationSec=600, box=BOX)
        self.assertEqual(deep.request(json.dumps(ok))[2], 600)
        for bad in (dict(durationSec=601), dict(startSec=-1), dict(box=[.5, .5, .4, .6]), dict(box=[0, 0, 2, 1]), dict(durationSec=float("nan"))):
            with self.assertRaises(ValueError): deep.request(json.dumps({**ok, **bad}))
class ReaderTest(unittest.TestCase):
    def test_reads_only_a_little_ahead_and_ends_cleanly(self):
        with tempfile.TemporaryDirectory() as d:
            r = deep.Reader("/x.mp4", 10, 600, Path(d)); seen = []
            def fake(i):
                seen.append(i)
                if i >= 30: return None
                p = Path(d)/f"{i:05}.jpg"; p.write_bytes(b"x"); return p
            r._read = fake
            self.assertEqual((len(r.times), r.times[0], r.times[4]), (2400, 10, 11))
            for i in range(30): self.assertTrue(r.frame(i).exists())
            with self.assertRaises(deep.EndOfVideo): r.frame(30)
            r.close(); self.assertLess(max(seen), 60); self.assertLess(len(list(Path(d).glob("*.jpg"))), 5)
class NewShot(unittest.TestCase):
    """Only a person may say who the player is after the camera cuts."""
    def setUp(self):
        r = np.random.default_rng(3); self.wide = np.kron(r.integers(0, 200, (12, 40, 3)), np.ones((6, 6, 1))).astype(np.float32)
        self.a = self.wide[10:46, 60:124]; self.other = np.kron(r.integers(0, 255, (6, 11, 3)), np.ones((6, 6, 1)))[:, :64].astype(np.float32)
    def jumps(self, b, before=2.0, after=2.0):
        d = float(np.abs(self.a-b).mean()); return deep.jump([before]*4+[d]+[after]*4, 4, self.a, b)
    def test_a_cut_is_noticed(self): self.assertTrue(self.jumps(self.other))
    def test_a_pan_a_light_change_and_steady_shaking_are_not_cuts(self):
        self.assertFalse(self.jumps(self.wide[12:48, 72:136])); self.assertFalse(self.jumps(self.a*1.3)); self.assertFalse(self.jumps(self.other, before=200))
    def test_a_slow_fade_is_noticed(self):
        self.assertTrue(deep.faded(self.a, self.a*.1+self.other*.9)); self.assertFalse(deep.faded(self.a, self.wide[12:48, 72:136]))
    def test_a_cut_in_a_real_video_is_reported_once_at_its_moment(self):
        import subprocess
        with tempfile.TemporaryDirectory() as d:
            v = Path(d)/"cut.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=s=320x180:r=30:d=2", "-f", "lavfi", "-i", "mandelbrot=s=320x180:r=30", "-filter_complex", "[1]trim=duration=2,setpts=PTS-STARTPTS[b];[0][b]concat=n=2:v=1", "-pix_fmt", "yuv420p", str(v)], check=True)
            shots = deep.Shots(v, 0.5, 3)
            try: self.assertEqual([t for t in np.arange(.5, 3.5, .25) if shots.changed(float(t))], [2.0])
            finally: shots.close()

class Setup(unittest.TestCase):
    def test_enable_keeps_existing_settings(self):
        with tempfile.TemporaryDirectory() as d:
            c = Path(d)/"env"; c.write_text("export A=1")
            self.assertTrue(setup.enable(c, Path("/m"), "mps")); once = c.read_text()
            self.assertFalse(setup.enable(c, Path("/other"), "cpu")); self.assertEqual(c.read_text(), once)
            self.assertTrue(once.startswith("export A=1\nexport VIGIL2_DEEP_REVIEW=enabled\n")); self.assertEqual(c.stat().st_mode & 0o777, 0o600)
class MaskBox(unittest.TestCase):
    def mask(self, *rows): return np.array([[c == "#" for c in r] for r in rows])
    def test_the_biggest_patch_wins(self):
        self.assertEqual(deep.mask_box(self.mask("#.........", "...####...", "...####...", "..........")), [.3, .25, .7, .75])
    def test_corners_and_forks_count_as_touching(self):
        self.assertEqual(deep.mask_box(self.mask("#...#", ".#.#.", "..#..")), [0, 0, 1, 1])
    def test_empty_tiny_or_scattered_masks_give_no_box(self):
        for m in (self.mask("....", "...."), self.mask("##..", "...."), self.mask("##...##", "##...##")): self.assertIsNone(deep.mask_box(m))

class LicenceGuard(unittest.TestCase):
    def test_refuses_an_environment_that_offers_the_old_detector(self):
        guard = load("licence_guard")
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "ultralytics").mkdir(); Path(folder, "ultralytics", "__init__.py").touch()
            sys.path.insert(0, folder); importlib.invalidate_caches()
            try:
                with self.assertRaisesRegex(SystemExit, "ultralytics"): guard.refuse()
            finally: sys.path.remove(folder)

if __name__ == "__main__": unittest.main()
