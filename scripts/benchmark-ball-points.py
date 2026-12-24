"""Exploratory manually marked ball centers on 4 historical development frames.
Not a holdout or validated ground truth. Run only on the matching Barcelona clip."""
import json, sys, math, cv2, time, os
from pathlib import Path
# Visual point estimates on the local 640x480 historical clip. Not a child match.
labels={9.0:(391,335),13.5:(107,319),16.0:(194,338),19.0:(542,309)}
from ultralytics import YOLO
clip=Path(sys.argv[1]);weights=[Path(x) for x in sys.argv[2:]]
cap=cv2.VideoCapture(str(clip));frames={}
for t,p in labels.items():
 cap.set(cv2.CAP_PROP_POS_MSEC,t*1000);ok,frame=cap.read()
 if not ok or frame.shape[:2]!=(480,640):raise RuntimeError("Expected exact development clip; frame geometry unavailable")
 frames[t]=frame
cap.release()
def boxes(model,frame,size):
 result=model.predict(frame,classes=[32],conf=.15,imgsz=size,verbose=False,device="cpu")[0]
 return [(b.xyxy[0].tolist(),float(b.conf[0])) for b in result.boxes]
def dedupe(rows):
 kept=[]
 for box,conf in sorted(rows,key=lambda r:-r[1]):
  cx,cy=(box[0]+box[2])*.5,(box[1]+box[3])*.5
  if not any(math.hypot(cx-(a[0]+a[2])*.5,cy-(a[1]+a[3])*.5)<4 for a,c in kept):kept.append((box,conf))
 return kept
def tiled(model,frame):
 rows=[]
 for y in [0,192]:
  for x in [0,256]:
   tile=frame[y:y+288,x:x+384]
   for box,conf in boxes(model,tile,640):
    rows.append(([box[0]+x,box[1]+y,box[2]+x,box[3]+y],conf))
 return dedupe(rows)
out=[]
for weight in weights:
 if not weight.is_file():raise RuntimeError("Local model unavailable")
 model=YOLO(str(weight));modes={}
 for mode in ["640","1280","tiled-640"]:
  total=matches=0;per=[]
  for t,frame in frames.items():
   before=time.monotonic();rows=tiled(model,frame) if mode=="tiled-640" else boxes(model,frame,int(mode));elapsed=round((time.monotonic()-before)*1000)
   distances=[math.hypot((box[0]+box[2])*.5-labels[t][0],(box[1]+box[3])*.5-labels[t][1]) for box,c in rows]
   hit=bool(distances and min(distances)<=8);matches+=int(hit);total+=len(rows)
   per.append({"t":t,"candidates":len(rows),"approxPointHit":hit,"closestPx":round(min(distances),2) if distances else None,"elapsedMs":elapsed})
  modes[mode]={"approxMarkedFramesMatched":matches,"markedFrames":len(labels),"rawCandidates":total,"unmatchedCandidates":total-matches,"frames":per}
 out.append({"weights":weight.name,"modes":modes})
print(json.dumps({"status":"EXPLORATORY","method":"4 approximate manually marked visible ball points, 8px center tolerance; no independent review or full coverage; unmatched proposals not definitively false without full labeling","results":out},indent=2))
