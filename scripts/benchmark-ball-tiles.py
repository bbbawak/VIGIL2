"""Bounded local review-only ball benchmark; never enables live inference."""
import argparse, json, math, os, subprocess, time
from pathlib import Path
import cv2
import numpy as np
from ultralytics import YOLO

def iou(a,b):
    inter=max(0,min(a[2],b[2])-max(a[0],b[0]))*max(0,min(a[3],b[3])-max(a[1],b[1]))
    union=(a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-inter
    return inter/union if union>0 else 0

def candidates(model, frame):
    h,w=frame.shape[:2]; out=[]; n=3; fw=1.25/n
    for j in range(n):
        for i in range(n):
            x=round((1-fw)*i/(n-1)*w); y=round((1-fw)*j/(n-1)*h)
            x1=min(w,x+round(fw*w));y1=min(h,y+round(fw*h))
            for b in model.predict(frame[y:y1,x:x1], classes=[32], conf=.05,imgsz=640,verbose=False,device='cpu')[0].boxes:
                box=b.xyxy[0].tolist(); mapped=[(box[0]+x)/w,(box[1]+y)/h,(box[2]+x)/w,(box[3]+y)/h]
                out.append((float(b.conf[0]),mapped))
    kept=[]
    for c,b in sorted(out, key=lambda r:-r[0]):
        if not any(iou(b,k[1])>=.3 for k in kept): kept.append((c,b))
    return kept

def main():
    ap=argparse.ArgumentParser();ap.add_argument('clip',type=Path);ap.add_argument('labels',type=Path);ap.add_argument('--local-authorized-labels',action='store_true',required=True);args=ap.parse_args()
    if not args.clip.is_file() or not args.labels.is_file() or args.labels.stat().st_size>8*1024**2: raise ValueError('Bad local input')
    truth=json.loads(args.labels.read_text())['frames']; labels={f['t']:f for f in truth if f.get('labeled',{}).get('balls') is True}
    duration=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','default=nw=1:nk=1',str(args.clip)]))
    if not 0<duration<=300 or not labels or any(not 0<=t<duration for t in labels):raise ValueError('Bounded clip and labeled ball frames required')
    times=sorted(set([i*.5 for i in range(math.ceil(duration/.5)) if i*.5<duration-.05]+list(labels)))
    if len(times)>600:raise ValueError('Too many frames')
    weights=Path(os.environ['VIGIL_DETECTOR_WEIGHTS']); assert weights.is_file()
    model=YOLO(str(weights)); assert model.names.get(32)=='sports ball', 'Unexpected model class map'
    start=time.monotonic();tp=fp=fn=unscored=0; scored=[]
    for t in times:
        if time.monotonic()-start>600:raise TimeoutError('Partial result withheld')
        raw=subprocess.check_output(['ffmpeg','-v','error','-ss',str(t),'-i',str(args.clip),'-frames:v','1','-f','image2pipe','-c:v','mjpeg','-q:v','3','pipe:1'],timeout=20)
        frame=cv2.imdecode(np.frombuffer(raw,dtype=np.uint8),cv2.IMREAD_COLOR)
        if frame is None:raise ValueError('Decode failed; partial output withheld')
        boxes=candidates(model,frame)
        if t not in labels:unscored+=len(boxes);continue
        remaining=[b['box'] for b in labels[t]['balls']]; hits=[]
        for confidence,box in boxes:
            best=max(range(len(remaining)),key=lambda i:iou(box,remaining[i]),default=None)
            match=iou(box,remaining[best]) if best is not None else 0
            if match>=.25:tp+=1;remaining.pop(best)
            else:fp+=1
            hits.append({'confidence':round(confidence,3),'matchIoU':round(match,3)})
        fn+=len(remaining);scored.append({'t':t,'candidates':hits,'missed':len(remaining)})
    print(json.dumps({'scope':'exploratory local review-only; threshold tuned on same development clip; no autonomous tracking claim','frames':len(times),'labeledBallFrames':len(labels),'tp':tp,'fp':fp,'fn':fn,'unscoredCandidates':unscored,'scored':scored,'elapsedSec':round(time.monotonic()-start,2)},indent=2))

if __name__=='__main__':main()
