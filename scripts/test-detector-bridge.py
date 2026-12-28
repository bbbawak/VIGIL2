import importlib.util, sys, unittest
from pathlib import Path
spec = importlib.util.spec_from_file_location("bridge", Path(__file__).with_name("detector-bridge.py")); b = importlib.util.module_from_spec(spec); spec.loader.exec_module(b)
sys.path.insert(0, str(Path(__file__).parent))
import numpy as np
from PIL import Image
W, H = 1920, 1080
WHOLE = (0, 0, W, H)

class Tiles(unittest.TestCase):
    def test_close_ups_cover_the_whole_picture(self):
        for w, h in ((1920, 1080), (1080, 1920), (1281, 719)):
            views = b.tiles(w, h); self.assertEqual(len(views), 6)
            for x in range(0, w, 37):
                for y in range(0, h, 37): self.assertTrue(any(v[0] <= x < v[2] and v[1] <= y < v[3] for v in views), (x, y))

    def test_closer_close_ups_cover_the_whole_picture_too(self):
        views = b.tiles(1920, 1080, grid=(4, 3)); self.assertEqual(len(views), 12); self.assertEqual(len(b.tiles(1080, 1920, grid=(4, 3))), 12)
        self.assertTrue(all(any(v[0] <= x < v[2] and v[1] <= y < v[3] for v in views) for x in range(0, 1920, 37) for y in range(0, 1080, 37)))

class Merge(unittest.TestCase):
    def test_the_same_person_seen_twice_is_one_box(self):
        self.assertEqual(len(b.merge([((100, 100, 140, 200), .9, WHOLE), ((101, 101, 141, 199), .8, (0, 0, 711, 584))], W, H)), 1)
    def test_half_a_body_at_the_edge_gives_way_to_the_whole_body(self):
        view = (0, 0, 711, 584)
        out = b.merge([((300, 500, 340, 584), .95, view), ((300, 500, 340, 640), .6, WHOLE)], W, H)
        self.assertEqual([r[0] for r in out], [(300, 500, 340, 640)])
    def test_two_players_side_by_side_both_stay(self):
        self.assertEqual(len(b.merge([((100, 100, 140, 200), .9, WHOLE), ((130, 100, 170, 200), .8, WHOLE)], W, H)), 2)
    def test_a_player_at_the_real_edge_of_the_picture_is_not_a_half(self):
        self.assertFalse(b.cut_off((0, 100, 30, 200), (0, 0, 711, 584), W, H))
    def test_a_half_with_nothing_better_is_kept(self):
        self.assertEqual(len(b.merge([((300, 500, 340, 584), .9, (0, 0, 711, 584))], W, H)), 1)

def ground(colour, top=300):
    a = np.full((H, W, 3), (120, 40, 60), np.uint8); a[top:] = colour; return Image.fromarray(a)

class OnPitch(unittest.TestCase):
    player, far, guard, fan = ((900, 500, 940, 600), .9), ((900, 240, 920, 310), .9), ((900, 180, 920, 230), .9), ((100, 100, 140, 180), .8)
    def test_people_beside_a_green_pitch_are_left_out_and_players_stay(self):
        self.assertEqual(b.on_pitch(ground((70, 110, 45)), [self.player, self.far, self.guard, self.fan]), [self.player, self.far])
    def test_everyone_stays_when_the_pitch_is_unclear(self):
        people = [self.player, self.guard, self.fan]
        for picture in (ground((112, 114, 70)), ground((70, 110, 45), 900), ground((40, 60, 150))):  # olive turf, a sliver, a blue floor
            self.assertEqual(b.on_pitch(picture, people), people)
    def test_a_player_in_front_of_others_leaves_no_hole(self):
        a = np.array(ground((70, 110, 45))); a[500:900, 700:1100] = (200, 20, 20)
        self.assertEqual(b.on_pitch(Image.fromarray(a), [((880, 600, 920, 700), .9)]), [((880, 600, 920, 700), .9)])

class Balls(unittest.TestCase):
    def test_a_ball_both_levels_see_beats_one_only_a_single_level_sees(self):
        ball, again, sock = (900, 500, 915, 515), (901, 501, 916, 516), (300, 700, 312, 712)
        out = b.agree([[(ball, .8), (sock, .9)], [(again, .7)]])
        self.assertEqual([r[0] for r in out], [ball, sock]); self.assertAlmostEqual(out[0][1], .75); self.assertAlmostEqual(out[1][1], .45)
    def test_two_balls_apart_stay_two_and_nothing_stays_nothing(self):
        self.assertEqual(len(b.agree([[((100, 100, 112, 112), .8)], [((130, 100, 142, 112), .8)]])), 2); self.assertEqual(b.agree([[], []]), [])
    def test_a_head_is_not_a_ball(self):
        import base64, io
        out = io.BytesIO(); ground((70, 110, 45)).save(out, "PNG")
        class Fake:
            def __call__(self, image): return [], [((0, 0, 500, 700), .9), ((900, 500, 915, 515), .8)]
            def views(self, image): return [0]
        found = b.answer(Fake(), {"image_b64": base64.b64encode(out.getvalue()).decode()})["detections"]
        self.assertEqual([d["confidence"] for d in found], [.8])

if __name__ == "__main__": unittest.main()
