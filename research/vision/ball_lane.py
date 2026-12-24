"""Fully automatic OFFLINE ball proposals: full frame + crops, then symmetric temporal support.
Reads no labels, does not interpolate misses. Uncertain or competing paths abstain.
"""
import argparse,hashlib,json,math,sys
from pathlib import Path
import cv2, numpy as np
from score import iou
def center(b):return ((b[0]+b[2])*.5,(b[1]+b[3])*.5)
def proximity(a,b):
    ax,ay=center(a); bx,by=center(b)
    d=math.hypot(ax-bx,ay-by)
    # Bounded motion; closer candidates receive more neighboring support.
    return max(0.,1.-d/.095)
def reconcile(rows):
    out={}
    for i,(t,boxes) in enumerate(rows):
        rankings=[]
        for conf,box in boxes:
            neighbors=[]
            for j in [i-1,i+1]:
                if 0<=j<len(rows):
                    neighbors.append(max((proximity(box,b)*min(1.,c/.35) for c,b in rows[j][1]),default=0.))
            support=sum(neighbors)/max(1,len(neighbors))
            if conf<.3 and support<.35:continue
            rankings.append((conf+.28*support,box))
        rankings.sort(key=lambda r:-r[0])
        best=rankings[0][1] if rankings and (len(rankings)==1 or rankings[0][0]-rankings[1][0]>=.085) else None
        out[str(t)]={"autoBall":best}
    return out
def main():
    from ultralytics import YOLO
    import torch
    torch.set_num_threads(2)
    ap=argparse.ArgumentParser();ap.add_argument("video",type=Path);ap.add_argument("weights",type=Path);ap.add_argument("output",type=Path);ap.add_argument("--authorized-local-video",action="store_true",required=True);args=ap.parse_args()
    if not args.video.is_file() or not args.weights.is_file() or args.output.exists():raise ValueError("Expected existing local inputs and unused result path")
    model=YOLO(str(args.weights));assert model.names[32]=="sports ball"
    cap=cv2.VideoCapture(str(args.video));fps=cap.get(cv2.CAP_PROP_FPS); frames=cap.get(cv2.CAP_PROP_FRAME_COUNT)
    if not(0<frames/fps<=31):raise ValueError("Only short evaluation clips")
    rows=[];i=0
    try:
        while True:
            ok,frame=cap.read()
            if not ok:break
            if i==round(len(rows)*fps/4):
                t=len(rows)/4;h,w=frame.shape[:2];boxes=[]
                patches=[(0,0,w,h)]+[(int(w*x),int(h*y),int(w*(x+.6)),int(h*(y+.6))) for y in (0,.4) for x in (0,.4)]
                for x,y,r,b in patches:
                    for d in model.predict(frame[y:b,x:r],classes=[32],conf=.065,imgsz=640,device="cpu",verbose=False)[0].boxes:
                        u,v,g,k=d.xyxy[0].tolist();box=[(x+u)/w,(y+v)/h,(x+g)/w,(y+k)/h]
                        boxes.append((float(d.conf[0]),box))
                kept=[]
                for c,b in sorted(boxes,key=lambda r:-r[0]):
                    if not any(iou(b,prev)>.25 for _,prev in kept):kept.append((c,b))
                rows.append((t,kept))
            i+=1
    finally:cap.release()
    args.output.write_text(json.dumps(dict(sourceSha256=hashlib.sha256(args.video.read_bytes()).hexdigest(),weightsSha256=hashlib.sha256(args.weights.read_bytes()).hexdigest(),fps=4,anchor=None,observations=reconcile(rows),proposalCount=sum(len(boxes) for _,boxes in rows)),indent=2))
if __name__=="__main__":main()
