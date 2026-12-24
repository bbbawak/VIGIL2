"""Interval frame scheduling for /track-interval.

Planned times stay the evidence clock. Sequential read uses the first
decoded frame whose pts is at-or-after each planned T — the same rule as
seek-to-T then read. Do not keyframe-snap planned times.
"""


def planned_sample_times(start: float, end: float, step: float) -> list[float]:
    if step <= 0:
        return [float(start)]
    times: list[float] = []
    t = float(start)
    end = float(end)
    while t <= end + 1e-9:
        times.append(round(t, 6))
        t += step
    return times


def assign_pts_to_planned(pts: float, planned: list[float], index: int) -> int | None:
    """Return planned index this pts should serve, or None if still early."""
    if index >= len(planned):
        return None
    if pts + 1e-3 < planned[index]:
        return None
    return index
