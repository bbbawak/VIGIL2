import unittest
from interval_read import assign_pts_to_planned, planned_sample_times


class PlannedTimes(unittest.TestCase):
    def test_8fps_grid_keeps_requested_clock(self):
        times = planned_sample_times(250.2, 251.2, 0.125)
        self.assertEqual(times[0], 250.2)
        self.assertAlmostEqual(times[1], 250.325)
        self.assertTrue(times[-1] <= 251.2 + 1e-6)
        self.assertGreaterEqual(len(times), 8)

    def test_pts_before_planned_is_skipped(self):
        planned = [250.2, 250.325]
        self.assertIsNone(assign_pts_to_planned(250.0, planned, 0))
        self.assertEqual(assign_pts_to_planned(250.2, planned, 0), 0)
        self.assertEqual(assign_pts_to_planned(250.4, planned, 1), 1)

    def test_30fps_stream_fills_8fps_planned_clock(self):
        planned = planned_sample_times(250.2, 251.2, 0.125)
        assigned: list[float] = []
        index = 0
        pts = 250.2
        while index < len(planned) and pts < 252:
            slot = assign_pts_to_planned(pts, planned, index)
            if slot is not None:
                assigned.append(planned[slot])
                index = slot + 1
            pts = round(pts + 1.0 / 30.0, 6)
        self.assertEqual(assigned, planned)


if __name__ == "__main__":
    unittest.main()
