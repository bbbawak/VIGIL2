"""Install the optional SAM 2.1 player review from files already on this computer. Downloads nothing.

python3 scripts/setup-deep-review.py SOURCE [--enable]
SOURCE holds tiny.pt (SAM 2.1 Tiny), meta/ (facebookresearch/sam2) and deps/ (hydra-core, iopath).
Files go to data/models/sam2, which git ignores and the private-data purge leaves alone.
"""
import argparse, hashlib, os, shlex, shutil
from pathlib import Path

MODEL_SHA = "7402e0d864fa82708a20fbd15bc84245c2f26dff0eb43a4b5b93452deb34be69"
ROOT = Path(__file__).resolve().parents[1]

def install(source: Path, target: Path):
    weights = source/"tiny.pt"
    for p in (weights, source/"meta/sam2/build_sam.py", source/"meta/LICENSE", source/"deps/hydra", source/"deps/iopath"):
        if not p.exists(): raise SystemExit(f"Missing: {p}")
    if hashlib.sha256(weights.read_bytes()).hexdigest() != MODEL_SHA: raise SystemExit("Unexpected model file.")
    hydra = [tuple(int(n) for n in p.name.split("-")[1].removesuffix(".dist").split(".")[:3]) for p in (source/"deps").glob("hydra_core-*.dist-info")]
    if not hydra or min(hydra) < (1, 3, 6): raise SystemExit("hydra-core 1.3.6 or newer is required (older versions have a published security advisory).")
    target.mkdir(parents=True, exist_ok=True, mode=0o700)
    skip = shutil.ignore_patterns("__pycache__", "*.pyc", ".git")
    shutil.copytree(source/"meta/sam2", target/"code/sam2", dirs_exist_ok=True, ignore=skip)
    shutil.copy2(source/"meta/LICENSE", target/"code/LICENSE")
    if (target/"deps").exists(): shutil.rmtree(target/"deps")  # never mix old and new versions
    shutil.copytree(source/"deps", target/"deps", ignore=skip)
    shutil.copy2(weights, target/"sam2.1_hiera_tiny.pt")

def enable(config: Path, target: Path, device: str):
    text = config.read_text()
    if "VIGIL2_DEEP_REVIEW" in text: return False
    lines = {"VIGIL2_DEEP_REVIEW": "enabled", "VIGIL2_SAM_DIR": str(target), "VIGIL2_DEEP_REVIEW_DEVICE": device}
    with config.open("a") as f:
        if text and not text.endswith("\n"): f.write("\n")
        for k, v in lines.items(): f.write(f"export {k}={shlex.quote(v)}\n")
    os.chmod(config, 0o600)
    return True

if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__); ap.add_argument("source", type=Path); ap.add_argument("--enable", action="store_true"); ap.add_argument("--device", default="mps", choices=["mps", "cuda", "cpu"])
    a = ap.parse_args(); target = ROOT/"data/models/sam2"
    install(a.source.resolve(strict=True), target); print("Installed in", target)
    if a.enable: print("Deep review enabled." if enable(ROOT/".env.pilot", target, a.device) else "Existing Deep review settings kept.")
