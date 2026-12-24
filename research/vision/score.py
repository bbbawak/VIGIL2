"""Score only frozen annotations. Keep the manually supplied seed out of the primary metric."""
import json,sys
def iou(a,b):
    if a is None or b is None:return 0.
    x=max(0,min(a[2],b[2])-max(a[0],b[0]))*max(0,min(a[3],b[3])-max(a[1],b[1]))
    return x/max(1e-12,(a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-x)
def score(truth,pred,key,label,threshold):
    rows=[]
    for f in truth["frames"]:
        if f.get(label) is None:continue
        obs=pred["observations"].get(str(float(f["t"])),{}).get(key)
        rows.append(dict(t=f["t"],iou=round(iou(obs,f[label]),4),predicted=obs is not None))
    def counts(rs):return dict(n=len(rs),matched=sum(r["iou"]>=threshold for r in rs),wrong=sum(r["predicted"] and r["iou"]<threshold for r in rs),abstained=sum(not r["predicted"] for r in rs))
    return dict(includingAnchor=counts(rows),excludingAnchor=counts([r for r in rows if r["t"]!=pred["anchor"]]),rows=rows)
if __name__=="__main__":
    t,p=(json.load(open(f)) for f in sys.argv[1:3])
    print(json.dumps({"player":score(t,p,"player","box",.5),"promptedBall":score(t,p,"promptedBall","ballBox",.25)},indent=2))
