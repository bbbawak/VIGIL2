import unittest

from vigil_worker.app import _dedupe_mapped_boxes, _map_tile_box, _tile_windows


class TiledBallCandidates(unittest.TestCase):
    def test_overlapping_tiles_keep_one_same_ball(self):
        rows = [
            {"className": "sports ball", "confidence": 0.41, "bbox": [0.48, 0.48, 0.51, 0.51], "tile_id": "left"},
            {"className": "sports ball", "confidence": 0.72, "bbox": [0.481, 0.481, 0.511, 0.511], "tile_id": "right"},
        ]
        kept = _dedupe_mapped_boxes(rows)
        self.assertEqual(len(kept), 1)
        self.assertEqual(kept[0]["tile_id"], "right")

    def test_distinct_nearby_balls_are_not_merged_without_overlap(self):
        rows = [
            {"className": "sports ball", "confidence": 0.8, "bbox": [0.1, 0.1, 0.12, 0.12]},
            {"className": "sports ball", "confidence": 0.7, "bbox": [0.2, 0.2, 0.22, 0.22]},
        ]
        self.assertEqual(len(_dedupe_mapped_boxes(rows)), 2)

    def test_different_classes_are_never_cross_suppressed(self):
        rows = [
            {"className": "sports ball", "confidence": 0.8, "bbox": [0.1, 0.1, 0.2, 0.2]},
            {"className": "person", "confidence": 0.7, "bbox": [0.1, 0.1, 0.2, 0.2]},
        ]
        self.assertEqual(len(_dedupe_mapped_boxes(rows)), 2)

    def test_tile_windows_cover_frame_edges(self):
        windows = _tile_windows(720, 1280, 2, 2, 0.2)
        self.assertEqual(len(windows), 4)
        self.assertEqual(min(row["x0"] for row in windows), 0)
        self.assertEqual(min(row["y0"] for row in windows), 0)
        self.assertEqual(max(row["x1"] for row in windows), 1280)
        self.assertEqual(max(row["y1"] for row in windows), 720)

    def test_local_box_maps_to_full_frame_coordinates(self):
        window = {"x0": 320, "y0": 180, "x1": 960, "y1": 540}
        mapped = _map_tile_box([0.25, 0.25, 0.75, 0.75], window, 1280, 720)
        self.assertEqual(mapped, [0.375, 0.375, 0.625, 0.625])


if __name__ == "__main__":
    unittest.main()
