"""Second candidate: mask positions vetted by adjacent-frame round-trip optical flow.
A gap never authorizes an automatic re-identification. Output candidate for reconfirmation
without attributing performance to an unconfirmed object.
"""
import argparse,json,hashlib
from pathlib import Path
import cv2,numpy as np
from temporal_player import extract
from score import iou
import tempfile
def check(old,new,box,nextbox):
    h,w=old.shape
    scale=np.array([w,h,w,h])
    x,y,u,v=np.rint(np.array(box)*scale).astype(int);mask=np.zeros_like(old); mask[max(0,y):min(v,h),max(0,x):min(u,w)]=255
    p=cv2.goodFeaturesToTrack(old,36,.015,2,mask=mask)
    if p is None or len(p)<3:return False
    kw=dict(winSize=(19,19),maxLevel=3)
    q,ok,_=cv2.calcOpticalFlowPyrLK(old,new,p,None,**kw)
    if q is None:return False
    back,backok,_=cv2.calcOpticalFlowPyrLK(new,old,q,None,**kw)
    if back is None:return False
    keep=(ok.ravel()>0)&(backok.ravel()>0)&(np.linalg.norm(back-p,axis=2).ravel()<1.5)
    if sum(keep)<3:return False
    movement=np.median((q-p)[keep,0,:],axis=0)/[w,h]
    predicted=np.array(box)+np.tile(movement,2)
    return iou(predicted,nextbox)>=.3

def gate(video,raw):
    if hashlib.sha256(video.read_bytes()).hexdigest()!=raw["sourceSha256"]:raise ValueError("Video differs from prediction receipt")
    cv2.setNumThreads(1)
    out={};prev=None;old=None;uncertain=False
    with tempfile.TemporaryDirectory() as d:
        ts=extract(video,Path(d),raw["fps"])
        for i,t in enumerate(ts):
            if t<raw["anchor"]:continue
            img=cv2.imread(str(Path(d)/f"{i:05}.jpg"),cv2.IMREAD_GRAYSCALE)
            box=raw["observations"].get(str(float(t)),{}).get("player")
            if t==raw["anchor"]:accepted=box is not None
            else:accepted=not uncertain and prev is not None and box is not None and check(old,img,prev,box)
            if not accepted:uncertain=True
            out[str(float(t))]=dict(player=box if accepted else None,state="tracking" if accepted else "needs_reconfirmation",possiblePlayer=box if uncertain else None)
            old,prev=img,box
    return dict(sourceSha256=raw["sourceSha256"],anchor=raw["anchor"],fps=raw["fps"],algorithm="SAM box plus forward-backward optical flow; hard uncertainty latch",observations=out)
if __name__=="__main__":
    ap=argparse.ArgumentParser();ap.add_argument("video",type=Path);ap.add_argument("raw",type=Path);ap.add_argument("output",type=Path);ap.add_argument("--authorized-local-video",action="store_true",required=True);a=ap.parse_args()
    if a.output.exists():raise ValueError("Refusing to overwrite")
    a.output.write_text(json.dumps(gate(a.video,json.loads(a.raw.read_text())),indent=2))
