"""Aggregate source-matched prediction and frozen label files. No inference function is used."""
import json,sys,hashlib
from pathlib import Path
from score import score
raw=Path(sys.argv[1]);out=Path(sys.argv[2]);root=Path(__file__).resolve().parents[2]
if out.exists():raise ValueError("Refusing to overwrite")
def read(p):return json.loads(p.read_bytes())
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
data={}
stems=dict(utrecht="utrecht-target-visible.json",lens="lens-monaco-holdout-target.json")
for name,filename in stems.items():
    path=root/"docs/benchmark-labels"/filename;t=read(path);p=read(raw/f"{name}.json");guard=read(raw/f"{name}-gated.json");ball=read(raw/f"ball-{name}.json")
    assert p["sourceSha256"]==guard["sourceSha256"]==ball["sourceSha256"]
    btruth=t;blabel=path
    if name=="utrecht":
        blabel=path.with_name("utrecht-corner-sparse.json");btruth={"frames":[{"t":f["t"],"ballBox":f["balls"][0]["box"]} for f in read(blabel)["frames"] if len(f.get("balls",[]))==1]}
    data[name]=dict(sourceSha256=p["sourceSha256"],targetLabelSha256=sha(path),ballLabelSha256=sha(blabel),samSha256=p["modelSha256"],ballDetectorSha256=ball["weightsSha256"],samCpuSeconds=p["elapsedSec"],sampledFrames=len(ball["observations"]),target=score(t,p,"player","box",.5),conservativeTarget=score(t,guard,"player","box",.5),autoBall=score(btruth,ball,"autoBall","ballBox",.25),manualPromptBall=(score(btruth,p,"promptedBall","ballBox",.25) if name=="lens" else None))
data["scope"]="4Hz local silent licensed adult clips; no full match, youth generalization, live throughput, biometric identity or verified coaching. Labeled observations only. An incorrect box means insufficient IoU, not necessarily a different person."
out.write_text(json.dumps(data,indent=2))
