import unittest
from watch_backoff import next_cooldown_seconds, rtsp_tcp_endpoint, rtsp_tcp_reachable, should_retry


class WatchBackoff(unittest.TestCase):
    def test_dead_stream_backs_off_instead_of_immediate_reopen(self):
        self.assertEqual(next_cooldown_seconds(0), 0.0)
        self.assertEqual(next_cooldown_seconds(1), 2.0)
        self.assertEqual(next_cooldown_seconds(2), 4.0)
        self.assertEqual(next_cooldown_seconds(5), 30.0)
        self.assertFalse(should_retry(100.0, 1, 101.0))
        self.assertTrue(should_retry(100.0, 1, 102.0))
        self.assertTrue(should_retry(None, 3, 0.0))

    def test_rtsp_preflight_parses_host_and_refuses_closed_ports(self):
        self.assertEqual(rtsp_tcp_endpoint("rtsp://user:pass@192.168.1.50:554/stream1"), ("192.168.1.50", 554))
        self.assertFalse(rtsp_tcp_reachable("rtsp://127.0.0.1:1/none", timeout=0.2))


if __name__ == "__main__":
    unittest.main()
