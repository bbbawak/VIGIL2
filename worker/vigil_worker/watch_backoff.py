"""Per-camera reconnect schedule. A dead RTSP must not stall FIND or other cameras."""

from __future__ import annotations

import socket
from urllib.parse import urlparse


def next_cooldown_seconds(failures: int, base: float = 2.0, cap: float = 30.0) -> float:
    if failures <= 0:
        return 0.0
    return min(cap, base * (2 ** max(0, failures - 1)))


def should_retry(last_fail_at: float | None, failures: int, now: float) -> bool:
    if not last_fail_at or failures <= 0:
        return True
    return now >= last_fail_at + next_cooldown_seconds(failures)


def rtsp_tcp_endpoint(path: str) -> tuple[str, int] | None:
    parsed = urlparse(path)
    host = parsed.hostname
    if not host:
        return None
    return host, parsed.port or 554


def rtsp_tcp_reachable(path: str, timeout: float = 1.0) -> bool:
    endpoint = rtsp_tcp_endpoint(path)
    if not endpoint:
        return False
    host, port = endpoint
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False
