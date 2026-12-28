"""Turn the player gallery on or off. It lets a parent pick their player from pictures after a match is analysed.

python3 scripts/setup-player-gallery.py FOLDER   install the model from a downloaded copy of facebook/dinov2-small (Apache-2.0)
python3 scripts/setup-player-gallery.py --off    turn it off; the model and everything already confirmed stay
Downloads nothing. Restart VIGIL2 afterwards.
"""
import argparse, hashlib, os, shlex, shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONFIG, TARGET = ROOT / ".env.pilot", ROOT / "data/models/looks"
KEY, MODEL_SHA = "VIGIL2_LOOKS_DIR", "ae1e99fcefd534ed978cdeb8326f08030c96e28b7a81ffcbc98a857c84d14be1"


def configure(value):
    lines = [l for l in CONFIG.read_text().splitlines() if not l.startswith(f"export {KEY}=")]; new = CONFIG.with_name(".env.pilot.new")
    with os.fdopen(os.open(new, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600), "w") as f: f.write("\n".join(lines + ([f"export {KEY}={shlex.quote(value)}"] if value else [])) + "\n")
    os.replace(new, CONFIG)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); ap.add_argument("folder", nargs="?", type=Path); ap.add_argument("--off", action="store_true"); a = ap.parse_args()
    if not CONFIG.is_file(): raise SystemExit("Run python3 scripts/setup-local.py first.")
    if a.off: configure(None); raise SystemExit("Player gallery is off. Restart VIGIL2.")
    if a.folder:
        if hashlib.sha256((a.folder / "model.safetensors").read_bytes()).hexdigest() != MODEL_SHA: raise SystemExit("Unexpected model file.")
        TARGET.mkdir(parents=True, exist_ok=True, mode=0o700)
        for name in ("config.json", "model.safetensors"): shutil.copyfile(a.folder / name, TARGET / name)
    if not (TARGET / "model.safetensors").is_file(): ap.error("FOLDER is required the first time")
    configure(str(TARGET)); print("Player gallery is on. Restart VIGIL2.")
