"""Independent private-research comparison. Publisher's YOLOv9 model card
specifies 1280x1280 direct resize and conf>.2. No labels enter this script."""
import argparse,json,hashlib,time,resource
from pathlib import Path
import numpy as np,cv2,onnxruntime as ort
from dense_ball import candidates
PIN='9fd2031e5bced9dff47a48bae8c6809dd56493124ef8924ae28a3ce26a17a441'
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def detect(engine,img):
 sz=1280;x=cv2.resize(img,(sz,sz))[:,:,::-1].transpose(2,0,1).astype(np.float32)/255
 raw=engine.run(None,{engine.get_inputs()[0].name:np.ascontiguousarray(x[None])})[0]
 if raw.ndim!=3 or raw.shape[0]!=1 or raw.shape[1]!=5:raise ValueError(f'unexpected shape {raw.shape}')
 a=raw[0].T;a=a[a[:,4]>.065]
 boxes=[];scores=[]
 for x,y,w,h,p in a:
  if not (0<w<sz*.1 and 0<h<sz*.1 and 0<x<sz and 0<y<sz):continue
  b=[max(0,float(x-w/2)/sz),max(0,float(y-h/2)/sz),min(1,float(x+w/2)/sz),min(1,float(y+h/2)/sz)]
  boxes.append(b);scores.append(float(p))
 if not boxes:return []
 rect=[[x*sz,y*sz,(r-x)*sz,(s-y)*sz] for x,y,r,s in boxes]
 kept=cv2.dnn.NMSBoxes(rect,scores,.065,.30)
 return [{'box':boxes[i],'confidence':scores[i],'views':1} for i in np.array(kept,dtype=int).ravel()]
def main(a):
 if digest(a.weights)!=PIN:raise ValueError('unexpected specialist weights')
 if a.out.exists() or a.out.with_suffix('.jsonl').exists():raise ValueError('existing receipt')
 opt=ort.SessionOptions();opt.intra_op_num_threads=2;opt.inter_op_num_threads=1;cv2.setNumThreads(1)
 engine=ort.InferenceSession(str(a.weights),sess_options=opt,providers=['CPUExecutionProvider']);print(engine.get_inputs()[0].shape,flush=True)
 cap=cv2.VideoCapture(str(a.video));rate=cap.get(cv2.CAP_PROP_FPS);n=cap.get(cv2.CAP_PROP_FRAME_COUNT)
 if not (0<n/rate<=31 and rate>=8):raise ValueError('invalid clip')
 rows=[];i=0;start=time.monotonic()
 with a.out.with_suffix('.jsonl').open('x') as journal:
  while True:
   ok,fr=cap.read()
   if not ok:break
   if i==round(len(rows)*rate/8):
    row=dict(t=len(rows)/8,candidates=detect(engine,fr));rows.append(row);journal.write(json.dumps(row)+'\n');journal.flush()
    if len(rows)%8==0:print(len(rows),round(time.monotonic()-start,1),flush=True)
    if time.monotonic()-start>800:raise RuntimeError('time bound; partial journal preserved')
   i+=1
 cap.release()
 original={}
 for r in rows:
  confident=sorted((p for p in r['candidates'] if p['confidence']>.2),key=lambda p:-p['confidence'])
  original[str(r['t'])]=dict(autoBall=confident[0]['box'] if confident else None,state='observed_detection' if confident else 'unknown')
 profiles=candidates(rows);profiles['publisher_confidence_0.2']=original
 result=dict(algorithm='acatorcini/yolov9-soccer-ball (AGPL-3.0; private research), independent direct 1280 resize',sourceSha256=digest(a.video),weightsSha256=PIN,anchor=None,fps=8,elapsedSec=round(time.monotonic()-start,2),peakKiB=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,frames=len(rows),profiles=profiles)
 a.out.write_text(json.dumps(result,indent=2))
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('video',type=Path);p.add_argument('weights',type=Path);p.add_argument('out',type=Path);p.add_argument('--authorized-local-video',action='store_true',required=True);main(p.parse_args())
