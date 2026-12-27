"""Stops VIGIL2's Python programs when a package we may not ship is within reach.

Ultralytics is AGPL-3.0; the torchreid weights were trained on research-only pictures. Neither is imported anywhere,
but an old environment could still offer them, so the programs refuse to run in one.
"""
import importlib.util

NOT_ALLOWED = ("ultralytics", "torchreid")


def refuse():
    found = [name for name in NOT_ALLOWED if importlib.util.find_spec(name)]
    if found: raise SystemExit(f"This Python environment contains {', '.join(found)}, which VIGIL2 must not use. Run scripts/setup-detector.py to build a clean one.")
