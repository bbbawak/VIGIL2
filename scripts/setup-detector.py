"""Install the D-FINE player and ball detector next to the existing one, and switch the app to it.

python3 scripts/setup-detector.py PLAYERS [--ball FOLDER --ball-score N] [--enable]
python3 scripts/setup-detector.py --disable        go back to the previous detector
PLAYERS: a downloaded copy of ustc-community/dfine-small-obj2coco (Apache-2.0). --ball: made by train-ball-detector.py.
Models go to data/models/dfine, which git ignores. Only the Python package `transformers` is downloaded.
"""
import argparse, json, os, shlex, shutil, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TARGET, VENV, CONFIG = ROOT / "data/models/dfine", ROOT / "data/detector-venv", ROOT / ".env.pilot"
FILES = ("config.json", "preprocessor_config.json", "model.safetensors")
KEYS = ("VIGIL2_DETECTOR", "VIGIL2_DETECTOR_DIR", "VIGIL2_DETECTOR_PYTHON", "VIGIL2_DETECTOR_DEVICE")


def copy(source, target):
    missing = [f for f in FILES if not (source / f).is_file()]
    if missing: raise SystemExit(f"Missing in {source}: {', '.join(missing)}")
    target.mkdir(parents=True, exist_ok=True, mode=0o700)
    for f in FILES: shutil.copyfile(source / f, target / f)  # copyfile follows the links of a download cache


def setting(name):
    for line in CONFIG.read_text().splitlines():
        if line.startswith(f"export {name}="): return shlex.split(line.split("=", 1)[1])[0]


def configure(values):
    lines = [l for l in CONFIG.read_text().splitlines() if not any(l.startswith(f"export {k}=") for k in KEYS)]
    new = CONFIG.with_name(".env.pilot.new")
    fd = os.open(new, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w") as f: f.write("\n".join(lines + [f"export {k}={shlex.quote(v)}" for k, v in values.items()]) + "\n")
    os.replace(new, CONFIG)


def environment():
    base = setting("SPORT_VIGIL_PYTHON"); python = VENV / "bin/python"
    if not python.exists(): subprocess.run([base, "-m", "venv", str(VENV)], check=True)
    # Reuse the PyTorch that is already installed instead of downloading it again.
    packages = subprocess.run([base, "-c", "import site;print(site.getsitepackages()[0])"], check=True, capture_output=True, text=True).stdout.strip()
    own = subprocess.run([str(python), "-c", "import site;print(site.getsitepackages()[0])"], check=True, capture_output=True, text=True).stdout.strip()
    (Path(own) / "existing-packages.pth").write_text(packages + "\n")
    subprocess.run([str(python), "-m", "pip", "install", "-q", "--disable-pip-version-check", "transformers==5.27.1"], check=True)
    return python


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("players", nargs="?", type=Path); ap.add_argument("--ball", type=Path); ap.add_argument("--ball-score", type=float)
    ap.add_argument("--device", default="mps", choices=["mps", "cuda", "cpu"]); ap.add_argument("--enable", action="store_true"); ap.add_argument("--disable", action="store_true"); a = ap.parse_args()
    if a.disable: configure({}); print("Back to the previous detector. Restart VIGIL2."); sys.exit()
    if not a.players: ap.error("PLAYERS is required")
    if a.ball and not (a.ball_score and 0 < a.ball_score < 1): ap.error("--ball needs --ball-score, the lowest score to trust")
    copy(a.players.resolve(strict=True), TARGET / "players")
    if a.ball:
        copy(a.ball.resolve(strict=True), TARGET / "ball"); (TARGET / "ball/threshold.json").write_text(json.dumps({"score": a.ball_score}))
    python = environment(); print("Installed in", TARGET)
    if a.enable: configure({"VIGIL2_DETECTOR": "dfine", "VIGIL2_DETECTOR_DIR": str(TARGET), "VIGIL2_DETECTOR_PYTHON": str(python), "VIGIL2_DETECTOR_DEVICE": a.device}); print("Switched to D-FINE. Restart VIGIL2.")
