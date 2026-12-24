"""Create a replayable, source-bound Lens-only results receipt after complete inference."""
import argparse, hashlib, json
from pathlib import Path
from score import score
MODEL="7402e0d864fa82708a20fbd15bc84245c2f26dff0eb43a4b5b93452deb34be69"
VIDEO="2bc1d4c195ebb899c8c6dab9c9c865e934ee3c1b7bb0cfe4c000a80efebe938a"
LABEL="8011049ed8ccbc8d45383a6a69804f5c25c8d1ef11c7fff352ed1a6bf98dc90c"
def sha(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def read(path):return json.loads(Path(path).read_text())
def assemble(labels,raw,guard,ball):
    if sha(labels)!=LABEL:raise ValueError("Different frozen benchmark labels")
    t,r,g,b=map(read,(labels,raw,guard,ball))
    if any(x["sourceSha256"]!=VIDEO for x in (r,g,b)) or r["modelSha256"]!=MODEL:raise ValueError("Source or model mismatch")
    expected={str(i/4) for i in range(4,96)}
    if set(r["observations"])!=expected or set(g["observations"])!=expected:raise ValueError("Incomplete 1–23.75s sample journal")
    target=score(t,r,"player","box",.5);guarded=score(t,g,"player","box",.5);ballscore=score(t,b,"autoBall","ballBox",.25)
    return {"status":"completed research-only, not promoted","baselineCommit":"2222af30e3fae956257a3400f00ef1b22f50c854","candidateWorktreeCommit":"b500c7d889a60763293ddb3bf56e1091ae810c5c","candidateSourceSupplement":"research/vision/bounded_sam.py, lens_receipt.py and release_gate.py are included in the evidence bundle","videoSha256":VIDEO,"frozenLabelsSha256":LABEL,"checkpointSha256":MODEL,"ballWeightsSha256":b["weightsSha256"],"source":"Supporterhéninois, Lens–Monaco 0–4 penalty, CC0; adult professional match, 24s silent excerpt","measurement":"4 Hz. Approximate manual normalized XYXY boxes; target IoU ≥0.5; visible ball IoU ≥0.25. Single human-confirmed target box at 1s; no ball seed. 14 labeled target frames, 11 visible ball frames; no target labels after 14s, due to identity ambiguity. No hidden labels passed to inference.","scope":"Lens was independent of the original Utrecht development clip, but is now a known regression clip. Not a new blinded test of these proposed changes. No measured youth-match accuracy, global ID switches, possession, coaching or 90-minute feasibility.","reportedBaseline":{"playerBoxOnly":{"hits":13,"n":14},"targetIncludingSeed":{"hits":1,"n":14},"visibleBall":{"hits":2,"n":11}},"promptedPlayer":target,"flowGatedPlayer":guarded,"automaticVisibleBall":ballscore,"runtime":{"device":"existing cloud CPU, 2 PyTorch threads, no GPU","framesFromSeed":len(r["observations"]),"elapsedSeconds":r["elapsedSec"],"peakRSSKiB":r["peakKiB"],"maxNonconditioningStates":r["retainedFramesMax"]},"developmentOnly":{"source":"Adult FC Utrecht corner, 13.96 s, Pel Laurens, CC BY 3.0","promptedTargetAfterSeed":"10/10","flowGatedTargetAfterSeed":"10/10","bothIncludingSeed":"11/11","automaticBall":"0/1"},"software":{"existingSuitePassed":121,"newResearchSuitePassed":23,"originalCandidateSuite":12,"addedReleaseGateTests":11,"typescript":"passed"},"productionGates":{"playerDetectionRecall":0.98,"targetRecall":0.95,"acceptedTargetPrecision":0.99,"visibleBallRecall":0.90,"independentYouthMatches":30,"status":"not met; targets, not observed accuracy"}}
def note(d):
    raw=d["promptedPlayer"];g=d["flowGatedPlayer"];ball=d["automaticVisibleBall"]["includingAnchor"];rt=d["runtime"]
    def row(c):return f'{c["matched"]}/{c["n"]} matched, {c["wrong"]} off-target, {c["abstained"]} withheld'
    frame="; ".join(f'{r["t"]:.0f}s: {r["iou"]:.2f}' for r in raw["rows"])
    return f"""# VIGIL2: following one selected player
Research result • 24 December 2026 • No production change

A person selected the dark-kit penalty taker once, at 1 second, in a 24-second adult Lens–Monaco clip. The player and ball algorithms then ran without receiving the remaining labels. Both outputs were compared with the same previously frozen annotations. The live tracker was **not** changed.

| Question | Earlier result | New result |
|---|---|---|
| Can the detector find a box around the target? | 13/14 | Not rerun; this measures detection, not identity. |
| Does prompt-driven segmentation follow the selected player? | 1/14 including initial cue | {row(raw["includingAnchor"])} including cue; **{row(raw["excludingAnchor"])} after cue** |
| Does adding a motion check improve that? | Not previously evaluated | **{row(g["excludingAnchor"])} after cue** |
| Can the system find the visible ball without a human marking it? | 2/11 | **{row(ball)}** |

“Off-target” here means a box missed the overlap threshold. It can mean the wrong person or a badly aligned box; these counts are not established identity-switch counts. Confidence on unlabelled frames is unknown. Hit thresholds are 0.5 intersection-over-union for the player and 0.25 for the very small ball. Ground truth runs through second 14; the subsequent crowd was too ambiguous to label. Replay colors: green = model player, yellow = model ball, violet = manual box.

**Raw target overlap by labeled time:** {frame}.

**What changed.** The research candidate uses Meta SAM 2.1 Tiny to propagate the manual box through visual memory. A competing mode checks motion forward and back and requests reconfirmation after ambiguity. The separate automatic ball path compares the full frame with overlapping crops and checks nearby frames for corroboration. It leaves gaps rather than inventing a trajectory. No face data, identity names or jersey recognition were used. No goals, assists or individual coaching claims were inferred.

**Runtime and reproducibility.** The full target run evaluated {rt["framesFromSeed"]} frames, from 1.00 to 23.75 seconds, at 4 samples/sec. It took {rt["elapsedSeconds"]:.1f} seconds on an existing two-thread cloud CPU, with peak process memory {rt["peakRSSKiB"]/1048576:.2f} GiB. At most {rt["maxNonconditioningStates"]} recent nonconditioning model states were retained. This was offline, not live phone inference. An earlier CPU attempt on the Mac was stopped when it stalled; the score above uses the completed cloud run. On the separate Utrecht development corner, both player candidates matched 10/10 after selection but the automatic ball lane found 0/1. Separately, 121 existing and 23 research software checks passed (12 engine checks, 11 field-validation gate checks); these are not accuracy tests.

**Release decision.** Keep the original tracker as-is; do not promote this research build. This fixture is independent of the Utrecht development clip, not a new blind test after repeated regression evaluations. Require new authorized smartphone matches, with labels frozen before architecture selection. Measure target recall, false accepted identities, identity switches and recovery time in crossings, zoom and occlusions; verify the ball on visible and absent frames. The release targets remain 98% detection recall, 95% target recall, 99% precision on accepted identities, 90% visible-ball recall across at least 30 independent youth matches, plus successful full-length throughput and memory tests. Those targets are not proved here.

**Evidence.** Original application baseline `2222af3`. Research branch `b500c7d` plus the bounded CPU runner and receipt script supplied in the bundle. The JSON includes the exact input, checkpoint and label hashes and one row per labeled time. Video: [Lens–Monaco goal](https://commons.wikimedia.org/wiki/File:Vid%C3%A9o_but_Lens_Monaco_0-4.ogv), Supporterhéninois, CC0. Development clip: Utrecht corner, Pel Laurens, CC BY 3.0. For production, clear all model and footage rights separately.
"""
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("labels");p.add_argument("raw");p.add_argument("guard");p.add_argument("ball");p.add_argument("out",type=Path);p.add_argument("markdown",type=Path);a=p.parse_args()
    if a.out.exists() or a.markdown.exists():raise ValueError("Refusing to overwrite evidence")
    d=assemble(a.labels,a.raw,a.guard,a.ball);a.out.write_text(json.dumps(d,ensure_ascii=False,indent=2));a.markdown.write_text(note(d))
