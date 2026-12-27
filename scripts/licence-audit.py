"""List the licence of everything VIGIL2 installs, and fail on a copyleft or unknown one nobody has reviewed.

data/runtime-venv/bin/python scripts/licence-audit.py [--markdown]
Covers the locked npm packages, the app's Python environment, the packages beside SAM 2.1, and the local FFmpeg.
It reads what each package declares. That is an engineering check, not legal advice.
"""
import importlib.metadata as md, json, re, subprocess, sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NEVER = {"ultralytics", "torchreid"}
FINE = re.compile(r"MIT|BSD|Apache|ISC|PSF|Python Software Foundation|0BSD|Unlicense|CC0|Zlib|HPND|BlueOak|CC-BY-4\.0|CNRI|Python-2\.0", re.I)
COPYLEFT = re.compile(r"\b(A|L)?GPL|Affero|General Public|MPL|Mozilla|EPL|CDDL|SSPL|BUSL|NonCommercial|CC-BY-NC", re.I)
# Reviewed by hand: used unmodified, and the terms are met by keeping the notices.
REVIEWED = {"tqdm": "MPL-2.0 for some files, unmodified"}
REVIEWED_NPM = [(re.compile(r"^@img/sharp-libvips"), "LGPL-3.0 image library, separate file, unmodified"), (re.compile(r"^@img/sharp-(win32|wasm32)"), "same library, for other computers"),
                (re.compile(r"^lightningcss"), "MPL-2.0 build tool, unmodified"), (re.compile(r"^axe-core$"), "MPL-2.0 lint tool, not shipped")]


def python_rows(where, paths):
    for d in md.distributions(path=[str(p) for p in paths]):
        m = d.metadata; text = m.get("License-Expression") or "; ".join(c.split("::")[-1].strip() for c in m.get_all("Classifier") or [] if c.startswith("License")) or (m.get("License") or "").split("\n")[0][:80]
        yield where, m["Name"], d.version, text.strip()


def npm_rows():
    for path, p in json.loads((ROOT / "package-lock.json").read_text())["packages"].items():
        if path: yield ("npm (tools only)" if p.get("dev") else "npm"), path.split("node_modules/")[-1], p.get("version", ""), str(p.get("license") or "")


def judge(name, text):
    if name.lower().replace("_", "-") in NEVER: return "NOT ALLOWED"
    if name.lower() in REVIEWED: return "reviewed: " + REVIEWED[name.lower()]
    for pattern, why in REVIEWED_NPM:
        if pattern.search(name): return "reviewed: " + why
    if COPYLEFT.search(text) and not re.search(r"\bOR\b", text): return "CHECK"
    return "ok" if FINE.search(text) else "CHECK"


if __name__ == "__main__":
    site = next((ROOT / "data/runtime-venv/lib").glob("python*/site-packages"), None); sam = ROOT / "data/models/sam2/deps"
    if not site: raise SystemExit("Run scripts/setup-detector.py first.")
    outside = [f"{f.name}: {line}" for f in site.glob("*.pth") for line in f.read_text().splitlines() if line.startswith("/")]
    if outside: raise SystemExit("The Python environment borrows packages from elsewhere: " + "; ".join(outside))
    rows = sorted({*npm_rows(), *python_rows("Python", [site]), *(python_rows("Python (SAM)", [sam]) if sam.is_dir() else [])})
    groups, open_items = defaultdict(int), []
    for where, name, version, text in rows:
        verdict = judge(name, text); groups[where, text or "none stated", "ok" if verdict == "ok" else verdict] += 1
        if verdict in ("CHECK", "NOT ALLOWED"): open_items.append(f"{where}: {name} {version}: {text or 'none stated'}: {verdict}")
    print("| Where | Licence | Packages | Result |\n| --- | --- | --- | --- |")
    for (where, text, verdict), n in sorted(groups.items(), key=lambda g: (g[0][0], g[0][2] == "ok", -g[1])): print(f"| {where} | {text} | {n} | {verdict} |")
    # A package can declare one licence and carry other people's compiled libraries.
    for folder in (site, sam):
        open_items += [f"compiled GPL library inside a package: {f.relative_to(folder)}" for f in folder.rglob("*") if re.search(r"(x264|x265|xvid|libpostproc|librubberband|libavcodec)[^/]*\.(so|dylib|dll)|\bgpl[^/]*\.(so|dylib)", f.name, re.I)]
    build = subprocess.run(["ffmpeg", "-hide_banner", "-buildconf"], capture_output=True, text=True).stdout
    kind = "nonfree: may not be distributed" if "--enable-nonfree" in build else "GPL" if "--enable-gpl" in build else "LGPL"
    print(f"\nFFmpeg on this computer: {kind} build{', version 3' if '--enable-version3' in build else ''}. {len(rows)} packages checked, {len(open_items)} to check.")
    for item in open_items: print("CHECK", item)
    sys.exit(1 if open_items else 0)
