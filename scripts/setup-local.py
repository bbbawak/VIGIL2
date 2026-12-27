"""Create VIGIL2's private settings file and folders on this computer. Downloads nothing.

python3 scripts/setup-local.py, then python3 scripts/setup-detector.py PLAYERS ... to install the detector.
"""
import os, secrets, shlex, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNTIME, CONFIG = ROOT / "data/private-pilot", ROOT / ".env.pilot"

for p in [RUNTIME, RUNTIME / "jobs", RUNTIME / "uploads", RUNTIME / "frames"]:
    p.mkdir(parents=True, exist_ok=True, mode=0o700); p.chmod(0o700)
if CONFIG.exists(): print("Existing private configuration preserved."); sys.exit(0)
env = {
    "SPORT_VIGIL_PRIVATE_PILOT": "enabled", "VIGIL_OPERATOR_TOKEN": secrets.token_hex(32),
    "SPORT_VIGIL_DATA_FILE": str(RUNTIME / "state.json"), "SPORT_VIGIL_UPLOAD_DIR": str(RUNTIME / "uploads"),
    "SPORT_VIGIL_JOB_DIR": str(RUNTIME / "jobs"), "SPORT_VIGIL_FRAME_DIR": str(RUNTIME / "frames"),
    "PYTHONDONTWRITEBYTECODE": "1", "SPORT_VIGIL_EXTERNAL_ANALYSIS": "disabled", "VIGIL2_INFERENCE_DEVICE": "cpu",
}
fd = os.open(CONFIG, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
with os.fdopen(fd, "w") as f:
    for key, value in env.items(): f.write(f"export {key}={shlex.quote(value)}\n")
print("Private settings saved in .env.pilot (mode 600). Next: python3 scripts/setup-detector.py --help")
