"""Offline field-test evidence gate, not a model or a production feature switch.
Consumes aggregate counts supplied by independent, authorized human evaluators.
No names, footage, track embeddings, IDs of persons, or credentials are required.
"""
from collections import Counter
import argparse, json, math, re
from pathlib import Path
GATES={"playerDetection":.98,"correctTargetRecall":.95,"acceptedIdentityPrecision":.99,"visibleBallRecall":.90}
CONDITIONS={"crossing","occlusion","panning","zoom","dim-light","long-distance"}
OUTCOMES=("targetVisible","detectedTarget","correctAssigned","wrongAssignedVisible","wrongAssignedAbsent","ballVisible","correctBall","idSwitches","reacquisitions")
def fraction(x,y):return None if y==0 else x/y
def wilson95(x,n):
    if not n:return None
    p=x/n; z=1.95996398454
    return max(0.,(p+z*z/(2*n)-z*math.sqrt(p*(1-p)/n+z*z/(4*n*n)))/(1+z*z/n))
def metrics(c):
    pairs={"playerDetection":(c["detectedTarget"],c["targetVisible"]),"correctTargetRecall":(c["correctAssigned"],c["targetVisible"]),"acceptedIdentityPrecision":(c["correctAssigned"],c["correctAssigned"]+c["wrongAssignedVisible"]+c["wrongAssignedAbsent"]),"visibleBallRecall":(c["correctBall"],c["ballVisible"])}
    return {k:dict(numerator=n,denominator=d,rate=fraction(n,d),descriptiveWilsonLower95=wilson95(n,d)) for k,(n,d) in pairs.items()}
def check(a):
    if not isinstance(a,dict) or a.get("schemaVersion")!=1:raise ValueError("Unsupported manifest")
    if a.get("precisionDefinition")!="human-adjudicated-target-identity" or a.get("split")!="frozen-match-holdout":raise ValueError("Not a human-adjudicated frozen-match evaluation")
    if not re.fullmatch("[0-9a-f]{64}",a.get("pipelineDigest","")):raise ValueError("Pin a candidate pipeline digest")
    if a.get("maxRecoverySec") is not None and (type(a["maxRecoverySec"]) not in (float,int) or not math.isfinite(a["maxRecoverySec"]) or a["maxRecoverySec"]<0):raise ValueError("Invalid preregistered recovery tolerance")
    if type(a.get("maxIdentitySwitchesPerMatch")) is not int or a["maxIdentitySwitchesPerMatch"]<0:raise ValueError("Specify a preregistered switch tolerance")
    seen=set(); seenkey=set(); issues=[]; totals=Counter(); scenes=set(); per=[]; recoverymax=[]; rtimes=[];rows=a["matches"]
    for i,r in enumerate(rows):
        digest=r["clipSha256"]; key=r["matchKey"]
        if not re.fullmatch("[a-f0-9]{64}",digest) or not isinstance(key,str) or not key.strip() or digest in seen or key in seenkey:raise ValueError("Duplicate/invalid match or asset; count a match once")
        seen.add(digest);seenkey.add(key)
        if not all(r.get(k) is True for k in ("licensedEvaluation","youthMatch","frozenBeforeInference","unseenDuringTuning","authorizedPhoneFootage","fullMatchProcessed","humanAdjudicated","noDisallowedPerformanceClaims")):issues.append(f"match {i+1}: evidence or rights incomplete")
        for k in OUTCOMES:
            if type(r.get(k)) is not int or r[k]<0:raise ValueError("Invalid count: "+k)
        if r["detectedTarget"]>r["targetVisible"] or r["correctAssigned"]+r["wrongAssignedVisible"]>r["targetVisible"] or r["correctBall"]>r["ballVisible"]:raise ValueError("Inconsistent observation counts")
        if r["targetVisible"]==0 or r["ballVisible"]==0:issues.append(f"match {i+1}: missing annotated target/ball")
        if r["idSwitches"]>a["maxIdentitySwitchesPerMatch"]:issues.append(f"match {i+1}: target identity switches over tolerance")
        times=r["recoveriesSec"]; peak=r["peakMemoryMiB"]; wall=r["processingSec"]; recorded=r["fullMatchDurationSec"]
        if not isinstance(times,list) or len(times)!=r["reacquisitions"] or any(type(t) not in (int,float) or not math.isfinite(t) or t<0 for t in times):raise ValueError("Invalid measured recoveries")
        if any(type(v) not in (int,float) or not math.isfinite(v) or v<=0 for v in (peak,wall,recorded)):raise ValueError("Missing finite memory/duration measurements")
        if any(type(r.get(k)) not in (float,int) or not math.isfinite(r[k]) or not 0<=r[k]<=1 for k in ("hota","idf1")):raise ValueError("Missing externally scored HOTA/IDF1 in [0,1]")
        if times and a["maxRecoverySec"] is not None and max(times)>a["maxRecoverySec"]:issues.append(f"match {i+1}: recovery time over tolerance")
        rtimes+=times;recoverymax.append(max(times,default=None))
        m=metrics(r);totals.update({k:r[k] for k in OUTCOMES}); scenes.update(r["conditions"]);per.append({"matchKey":key,"metrics":m,"idSwitches":r["idSwitches"],"recoveries":len(times),"hota":r["hota"],"idf1":r["idf1"]})
    pooled=metrics(totals)
    if not len(seen)>=30:issues.append("Fewer than 30 distinct youth matches")
    if not CONDITIONS.issubset(scenes):issues.append("Missing capture conditions: "+", ".join(sorted(CONDITIONS-scenes)))
    if not rtimes or a.get("maxRecoverySec") is None:issues.append("Occlusion recovery not measured against a preregistered time tolerance")
    if rows and max(r["fullMatchDurationSec"] for r in rows)<5400:issues.append("No 90-minute processing and memory measurement")
    if a.get("softwareAndE2EPassed") is not True:issues.append("No green software and end-to-end receipt")
    for k,req in GATES.items():
        if pooled[k]["rate"] is None or pooled[k]["rate"]<req:issues.append(k+" pooled value below proposed release gate")
    return {"decision":"evidence-meets-manifest-gates; human release review still required" if not issues else "not-ready","proposedThresholds":GATES,"issues":issues,"matches":len(rows),"pooled":pooled,"perMatch":per,"worstMeasuredRecoverySec":max(rtimes, default=None),"note":"Descriptive binomial intervals do not account for within-match dependence. Review per-match results and independent rights/annotation receipts before a release. This program cannot certify the truth of input attestations."}
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("manifest",type=Path);a=p.parse_args();print(json.dumps(check(json.loads(a.manifest.read_text())),indent=2))
