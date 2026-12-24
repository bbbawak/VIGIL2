"""Frozen candidate: actual box observations across overlapping tile scales and 8Hz.
No labels enter inference; no trajectory extrapolation enters observation receipts."""
import argparse,hashlib,json,math,os,time,resource
from pathlib import Path
from collections import defaultdict
import cv2,numpy as np,torch
from ultralytics import YOLO
PIN="0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1"
def digest(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def center(b):return np.array([(b[0]+b[2])/2,(b[1]+b[3])/2])
def near(a,b):
    # Size-aware duplicate check constrained to avoid merging separate small objects.
    d=np.linalg.norm(center(a)-center(b))
    scale=max(.006,min(.025,.6*max(a[2]-a[0],a[3]-a[1],b[2]-b[0],b[3]-b[1])))
    return d<=scale
def fuse(raw):
    groups=[]
    for p in sorted(raw,key=lambda a:-a['confidence']):
        for g in groups:
            if near(p['box'],g[0]['box']):g.append(p);break
        else:groups.append([p])
    out=[]
    for g in groups:
        views=len({p['view'] for p in g})
        vals=np.array([p['box'] for p in g]);w=np.array([p['confidence'] for p in g])
        # Real image candidate only; output weighted detector boxes on this frame.
        b=np.average(vals,axis=0,weights=w).tolist()
        out.append(dict(box=b,confidence=float(max(w)),views=views))
    return out
def motion(a,b,delta):
    distance=np.linalg.norm(center(a)-center(b))
    return max(0.,1-distance/(.015+.55*delta))
def candidates(rows):
    out={}
    for i,r in enumerate(rows):
        scored=[]
        for p in r['candidates']:
            side=[]
            for j in (i-1,i+1):
                if 0<=j<len(rows):
                    side.append(max((motion(p['box'],q['box'],abs(r['t']-rows[j]['t']))*min(1.,q['confidence']/.18) for q in rows[j]['candidates']),default=0.))
            support=sum(side)/max(1,len(side))
            view_support=min(1.,max(0,p['views']-1)/2)
            conf=p['confidence']
            # Freeze two competing confidence profiles. Precision profile accepts
            # strong standalone detections or lower confidence only with corroboration.
            score=conf+.22*support+.12*view_support
            broad=conf>=.10 or (conf>=.035 and (support>=.30 or view_support>=.5))
            strict=conf>=.28 or (conf>=.065 and support>=.32 and view_support>=.5)
            if broad:scored.append((score,p,support,strict))
        scored.sort(key=lambda a:-a[0])
        for profile in ('balanced','precision'):
            options=[x for x in scored if profile=='balanced' or x[3]]
            margin=.055 if profile=='balanced' else .10
            if options and (len(options)==1 or options[0][0]-options[1][0]>=margin):
                s,p,support,_=options[0];obs=dict(autoBall=p['box'],state='observed_detection',confidence=p['confidence'],views=p['views'],temporalSupport=round(support,4))
            else:obs=dict(autoBall=None,state='unknown',estimatedBall=None)
            out.setdefault(profile,{})[str(r['t'])]=obs
    return out
def predict_tiles(model,frame,tiles,imgsz):
    h,w=frame.shape[:2];imgs=[frame[y:v,x:u] for x,y,u,v in tiles]
    out=[]
    # One frame only; bounded microbatches.
    for start in range(0,len(imgs),4):
        rs=model.predict(imgs[start:start+4],classes=[32],conf=.025,imgsz=imgsz,device='cpu',verbose=False,max_det=12)
        for idx,d in enumerate(rs,start):
            x,y,u,v=tiles[idx]
            for dbox in d.boxes:
                a,b,c,e=dbox.xyxy[0].tolist()
                if a<=1 or b<=1 or c>=u-x-1 or e>=v-y-1:continue
                box=[(x+a)/w,(y+b)/h,(x+c)/w,(y+e)/h]
                if not (0<box[2]-box[0]<=.09 and 0<box[3]-box[1]<=.12):continue
                aspect=(c-a)/max(1,e-b)
                if not .35<=aspect<=2.8:continue
                out.append(dict(box=box,confidence=float(dbox.conf[0]),view=f'{imgsz}/{x}/{y}/{u}/{v}'))
    return out
def grid(w,h,size,strides):
    return [(int(w*x),int(h*y),int(w*(x+size)),int(h*(y+size))) for y in strides for x in strides]
def main(a):
    if digest(a.weights)!=PIN:raise ValueError('weights mismatch')
    if a.out.exists() or a.out.with_suffix('.jsonl').exists():raise ValueError('existing result')
    torch.set_num_threads(2);cv2.setNumThreads(1);torch.set_num_interop_threads(1)
    model=YOLO(str(a.weights));assert model.names[32]=='sports ball'
    cap=cv2.VideoCapture(str(a.video));rate=cap.get(cv2.CAP_PROP_FPS);n=cap.get(cv2.CAP_PROP_FRAME_COUNT)
    if not 0<n/rate<=31:raise ValueError('short evaluation clip only')
    rows=[];i=0;start=time.monotonic()
    try:
      with a.out.with_suffix('.jsonl').open('x') as journal:
        while True:
          ok,frame=cap.read()
          if not ok:break
          hz=8
          if i==round(len(rows)*rate/hz):
            t=len(rows)/hz;h,w=frame.shape[:2]
            coarse=predict_tiles(model,frame,[(0,0,w,h)]+grid(w,h,.6,(0,.4)),640)
            # Adaptive scan: finer-scale grid of local image pixels whenever coarse
            # detector is unconvincing; also run on each 1-second keyframe.
            fused=fuse(coarse)
            if not fused or max(p['confidence'] for p in fused)<.38 or len(rows)%8==0:
                coarse+=predict_tiles(model,frame,grid(w,h,.44,(0,.28,.56)),544)
            row=dict(t=t,candidates=fuse(coarse));rows.append(row)
            journal.write(json.dumps(row)+'\n');journal.flush();os.fsync(journal.fileno())
            if len(rows)%8==0:print(f'{len(rows)} frames, {time.monotonic()-start:.1f}s',flush=True)
            if time.monotonic()-start>900 or resource.getrusage(resource.RUSAGE_SELF).ru_maxrss>2600000:raise RuntimeError('bound reached; journal retained')
          i+=1
    finally:cap.release()
    result=candidates(rows)
    a.out.write_text(json.dumps(dict(algorithm='frozen 8Hz multiscale adaptive tiles and bidirectional adjacent evidence (no estimation)',sourceSha256=digest(a.video),weightsSha256=PIN,anchor=None,fps=8,elapsedSec=round(time.monotonic()-start,2),peakKiB=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,frames=len(rows),profiles=result),indent=2))
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('video',type=Path);p.add_argument('weights',type=Path);p.add_argument('out',type=Path);p.add_argument('--authorized-local-video',action='store_true',required=True);main(p.parse_args())
