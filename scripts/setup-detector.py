"""Build the app's own Python environment, install the D-FINE player and ball detector, and point the app at them.

python3 scripts/setup-detector.py PLAYERS [--ball FOLDER --ball-score N] [--ball-average N] [--device mps|cuda|cpu]
python3 scripts/setup-detector.py          keep the installed models; refresh the environment and settings
PLAYERS: a downloaded copy of ustc-community/dfine-small-obj2coco (Apache-2.0). --ball: made by train-ball-detector.py.
Models go to data/models/dfine and Python packages to data/runtime-venv; git ignores both. The packages, at the exact
versions in requirements-runtime.txt, are downloaded the first time. The environment borrows nothing from other projects.
"""
import argparse, json, os, shlex, shutil, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TARGET, VENV, CONFIG = ROOT / "data/models/dfine", ROOT / "data/runtime-venv", ROOT / ".env.pilot"
FILES = ("config.json", "preprocessor_config.json", "model.safetensors")
KEYS = ("SPORT_VIGIL_PYTHON", "VIGIL2_DETECTOR_DIR", "VIGIL2_DETECTOR_DEVICE")
# Settings of the detector removed on December 27, 2026.
RETIRED = ("VIGIL2_DETECTOR", "VIGIL2_DETECTOR_PYTHON", "VIGIL2_RESEARCH_REID", "SPORT_VIGIL_DETECTOR_TRANSPORT", "SPORT_VIGIL_WORKER_DIR", "SPORT_VIGIL_ALLOW_REMOTE_WORKER",
           "SPORT_REID_WEIGHTS", "VIGIL_DETECTOR_WEIGHTS", "VIGIL_WORKER_TOKEN", "VIGIL_CV_WORKER_URL", "YOLO_CONFIG_DIR", "YOLO_AUTOINSTALL")


def copy(source, target):
    missing = [f for f in FILES if not (source / f).is_file()]
    if missing: raise SystemExit(f"Missing in {source}: {', '.join(missing)}")
    target.mkdir(parents=True, exist_ok=True, mode=0o700)
    for f in FILES: shutil.copyfile(source / f, target / f)  # copyfile follows the links of a download cache


def setting(name):
    for line in CONFIG.read_text().splitlines():
        if line.startswith(f"export {name}="): return shlex.split(line.split("=", 1)[1])[0]


def configure(values):
    lines = [l for l in CONFIG.read_text().splitlines() if not any(l.startswith(f"export {k}=") for k in KEYS + RETIRED)]
    new = CONFIG.with_name(".env.pilot.new")
    fd = os.open(new, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w") as f: f.write("\n".join(lines + [f"export {k}={shlex.quote(v)}" for k, v in values.items()]) + "\n")
    os.replace(new, CONFIG)


def environment():
    python = VENV / "bin/python"
    if not python.exists():
        if sys.version_info < (3, 11): raise SystemExit("Python 3.11 or newer is needed.")
        subprocess.run([sys.executable, "-m", "venv", str(VENV)], check=True)
    if "include-system-site-packages = true" in (VENV / "pyvenv.cfg").read_text(): raise SystemExit(f"{VENV} borrows packages from another Python. Remove it and run this again.")
    subprocess.run([str(python), "-m", "pip", "install", "-q", "--disable-pip-version-check", "--only-binary", ":all:", "-r", str(ROOT / "requirements-runtime.txt")], check=True)
    subprocess.run([str(python), "-c", "import licence_guard; licence_guard.refuse()"], check=True, cwd=ROOT / "scripts")
    return python


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("players", nargs="?", type=Path); ap.add_argument("--ball", type=Path); ap.add_argument("--ball-score", type=float)
    ap.add_argument("--ball-average", type=float, help="lowest average score over two levels of close-up; 0 goes back to one level")
    ap.add_argument("--device", choices=["mps", "cuda", "cpu"]); a = ap.parse_args()
    if not CONFIG.is_file(): raise SystemExit("Run python3 scripts/setup-local.py first.")
    if not a.players and not (TARGET / "players/config.json").is_file(): ap.error("PLAYERS is required the first time")
    if a.ball and not (a.ball_score and 0 < a.ball_score < 1): ap.error("--ball needs --ball-score, the lowest score to trust")
    if a.players: copy(a.players.resolve(strict=True), TARGET / "players")
    if a.ball:
        copy(a.ball.resolve(strict=True), TARGET / "ball"); (TARGET / "ball/threshold.json").write_text(json.dumps({"score": a.ball_score}))
    if not all((TARGET / "ball" / f).is_file() for f in (*FILES, "threshold.json")):
        ap.error("The original trained ball model and calibrated threshold are required; provide --ball and --ball-score on first installation.")
    if a.ball_average is not None:
        file = TARGET / "ball/threshold.json"
        if not 0 <= a.ball_average < 1 or not file.is_file(): ap.error("--ball-average is from 0 to 1 and needs an installed ball model")
        file.write_text(json.dumps({"score": json.loads(file.read_text())["score"], **({"average": a.ball_average} if a.ball_average else {})}))
    configure({"SPORT_VIGIL_PYTHON": str(environment()), "VIGIL2_DETECTOR_DIR": str(TARGET), "VIGIL2_DETECTOR_DEVICE": a.device or setting("VIGIL2_DETECTOR_DEVICE") or "cpu"})
    print("Detector files and runtime configured. Run: source .env.pilot && npm run verify:detector. Restart VIGIL2 only after verification passes.")
