import importlib.util, unittest
from pathlib import Path
spec = importlib.util.spec_from_file_location("bridge", Path(__file__).with_name("detector-bridge.py")); b = importlib.util.module_from_spec(spec); spec.loader.exec_module(b)
W, H = 1920, 1080
WHOLE = (0, 0, W, H)

class Tiles(unittest.TestCase):
    def test_close_ups_cover_the_whole_picture(self):
        for w, h in ((1920, 1080), (1080, 1920), (1281, 719)):
            views = b.tiles(w, h); self.assertEqual(len(views), 6)
            for x in range(0, w, 37):
                for y in range(0, h, 37): self.assertTrue(any(v[0] <= x < v[2] and v[1] <= y < v[3] for v in views), (x, y))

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

if __name__ == "__main__": unittest.main()
