"""Rules of the player gallery's sorting. Made-up numbers, no video. data/runtime-venv/bin/python scripts/test-player-groups.py"""
import sys, unittest
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).parent))
from player_groups import Groups, Joiner, adapt, join, kits, next_tap, places, surely


def scene(people=6, samples=60, breaks=(20, 40), slide=0.0, cut=None):
    """People standing apart, each with their own look. Every track breaks at `breaks`."""
    r = np.random.default_rng(1); looks = np.eye(64)[:people]; rows = []
    for f in range(samples):
        for p in range(people):
            if f in breaks: continue
            x = .1 + .13 * p + slide * f + (.3 if cut and f >= cut else 0); rows.append((f, x, .4, x + .03, .52, p * 10 + sum(f > b for b in breaks), p))
    a = np.array(rows); piece = np.unique(a[:, 5], return_inverse=True)[1]; who = a[:, 6].astype(int); frame = a[:, 0].astype(int)
    kit = (who % 2).astype(float); kit_of = np.zeros(piece.max() + 1); kit_of[piece] = kit; ground, team, shot = places(frame, a[:, 1:5], piece, kit_of, 16 / 9)
    look = looks[who] + r.normal(0, .02, (len(a), 64)); look /= np.linalg.norm(look, axis=1, keepdims=True)
    return Groups(frame, ground, team, shot, look, np.ones(len(a)), kit, piece), who


class Rules(unittest.TestCase):
    def test_same_picture_is_never_same_person(self):
        g, who = scene(); join(g, lambda x: np.full(len(x), 9.), margin=-99.)  # a joiner that wants to join everybody
        for i in np.unique(g.group): self.assertEqual(len(np.unique(g.frame[g.group == i])), (g.group == i).sum())

    def test_unsure_joins_nothing(self):
        g, _ = scene(); before = g.group.copy(); join(g, lambda x: np.full(len(x), -.1)); self.assertTrue((g.group == before).all())

    def test_a_join_must_beat_everybody_else_in_the_picture(self):
        # Everybody looks equally likely to be everybody: high scores, but nobody stands out.
        g, _ = scene(); before = g.group.copy(); join(g, lambda x: np.full(len(x), 5.)); self.assertTrue((g.group == before).all())
        g, who = scene(); mine = int(g.group[(who == 0) & (g.frame < 20)][0]); self.assertEqual(surely(g, lambda x: np.full(len(x), 5.), [mine], []), [])

    def test_trained_joiner_reconnects_people_who_stand_still(self):
        g, who = scene(); join(g, Joiner())
        for i in np.unique(g.group): self.assertEqual(len(np.unique(who[g.group == i])), 1)
        self.assertLess(len(np.unique(g.group)), 18)

    def test_question_skips_no_mine_busy_and_same_time(self):
        g, who = scene(); mine = int(g.group[(who == 0) & (g.frame < 20)][0]); J = Joiner()
        at, first = next_tap(g, J, [mine], []); self.assertGreater(at, 20); self.assertEqual(who[g.group == first[0][0]][0], 0); self.assertEqual(len(first), 6); self.assertTrue(all(((g.group == i) & (g.frame == at)).any() for i, _ in first))
        g, _ = scene(); _, again = next_tap(g, J, [mine], [first[0][0]]); self.assertFalse({first[0][0], mine} & {i for i, _ in again})
        g, _ = scene(); self.assertEqual(len(next_tap(g, J, [mine], [], show=2)[1]), 2)
        g, _ = scene(); self.assertEqual(next_tap(g, J, [mine], [], busy=np.arange(20, 60)), (None, []))
        g, _ = scene(); self.assertEqual(next_tap(g, J, [mine], [], quiet=np.unique(g.group)), (None, []))

    def test_sure_additions_are_the_same_person_and_respect_no(self):
        g, who = scene(); mine = int(g.group[(who == 0) & (g.frame < 20)][0]); J = Joiner(); truth = {int(i): int(who[g.group == i][0]) for i in np.unique(g.group)}
        sure = surely(g, J, [mine], []); self.assertTrue(sure); self.assertEqual({truth[i] for i in sure}, {0})
        g, _ = scene(); self.assertNotIn(sure[0], surely(g, J, [mine], [sure[0]])); g, _ = scene(); self.assertEqual(surely(g, J, [mine], [], busy=np.arange(20, 60)), []); g, _ = scene(); self.assertLessEqual(len(surely(g, J, [mine], [], most=1)), 1)

    def test_no_player_no_question(self): self.assertEqual(next_tap(scene()[0], Joiner(), [], []), (None, []))

    def test_moving_camera_keeps_the_ground_still(self):
        g, who = scene(breaks=(), slide=.002)
        for p in range(6): self.assertLess(np.ptp(g.ground[who == p][:, 0]), .3)

    def test_cut_ends_the_shot_and_place_stops_counting(self):
        g, who = scene(breaks=(30,), cut=31); self.assertEqual(g.shot.max(), 0)  # an empty picture is not a cut by itself
        f = np.repeat(np.arange(4), 5); box = np.tile([[.1 * i, .4, .1 * i + .03, .5] for i in range(5)], (4, 1)); piece = np.where(f < 2, 0, 5) + np.tile(np.arange(5), 4)
        ground, team, shot = places(f, box, piece, np.zeros(10), 1.); self.assertEqual(shot.tolist(), [0] * 10 + [1] * 10)
        x, _ = Groups(f, ground, team, shot, np.zeros((20, 64)), np.zeros(20), np.zeros(20), piece).compare(0, np.array([5])); self.assertGreaterEqual(x[0, 4], 240); self.assertTrue(np.isnan(x[0, 0]))

    def test_adapt_and_kits(self):
        r = np.random.default_rng(0); who = np.repeat(np.arange(12), 20); base, colour = r.normal(size=(12, 40)), np.abs(r.normal(size=(2, 30))); piece = who
        x = adapt((base[who] + r.normal(0, .3, (240, 40)), colour[who % 2] + r.normal(0, .05, (240, 30))), piece); s = x @ x.T; same = who[:, None] == who[None]; self.assertGreater(s[same].mean(), s[~same].mean() + .5)
        k = kits(colour[who % 2] + r.normal(0, .02, (240, 30)), piece, 12) > .5; self.assertTrue((k == k[0]).sum() == 6 and all(k[::2] == k[0]))


if __name__ == "__main__": unittest.main()
