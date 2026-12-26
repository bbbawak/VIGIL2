import unittest

from app import _dedupe_mapped_boxes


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


if __name__ == "__main__":
    unittest.main()
