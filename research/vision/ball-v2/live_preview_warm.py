"""Research-only paced capture replay, latest-only queue, explicit target
confirmation and no unconfirmed re-identification. No phone or native claim."""
import argparse,hashlib,json,threading,time,queue
from pathlib import Path
import cv2,numpy as np,torch
from ultralytics import YOLO
PIN="0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1"
def clipbox(b):
 if len(b)!=4 or not all(np.isfinite(b)) or not 0<=b[0]<b[2]<=1 or not 0<=b[1]<b[3]<=1:raise ValueError('invalid normalized target box')
 return np.asarray(b,dtype=float)
def move_box(old,new,b):
 h,w=old.shape;scale=np.array([w,h,w,h]);x,y,u,v=np.rint(b*scale).astype(int);m=np.zeros_like(old);m[max(0,y):v,max(0,x):u]=255
 p=cv2.goodFeaturesToTrack(old,32,.02,2,mask=m)
 if p is None or len(p)<5:return None
 kw=dict(winSize=(19,19),maxLevel=3)
 q,s,_=cv2.calcOpticalFlowPyrLK(old,new,p,None,**kw)
 if q is None:return None
 back,ok,_=cv2.calcOpticalFlowPyrLK(new,old,q,None,**kw)
 if back is None:return None
 valid=(s.ravel()>0)&(ok.ravel()>0)&(np.linalg.norm(back-p,axis=2).ravel()<1.25)
 if valid.sum()<5 or valid.mean()<.55:return None
 v=(q-p)[valid,0,:];d=np.median(v,axis=0)
 if np.median(np.linalg.norm(v-d,axis=1))>3:return None
 nxt=b+np.tile(d/[w,h],2)
 if min(nxt)<0 or max(nxt)>1:return None
 return nxt
def detect_ball(model,frame):
 rs=model.predict(frame,classes=[32],imgsz=320,conf=.20,device='cpu',verbose=False,max_det=5)[0]
 h,w=frame.shape[:2];r=[]
 for b in rs.boxes:
  a,c,d,e=b.xyxy[0].tolist();r.append((float(b.conf[0]),[a/w,c/h,d/w,e/h]))
 r.sort(reverse=True)
 if not r or (len(r)>1 and r[0][0]-r[1][0]<.10):return None
 return r[0][1]
def main(a):
 if hashlib.sha256(a.weights.read_bytes()).hexdigest()!=PIN:raise ValueError('weights mismatch')
 if a.out.exists():raise ValueError('existing result')
 cv2.setNumThreads(1);torch.set_num_threads(2);torch.set_num_interop_threads(1)
 m=YOLO(str(a.weights));c=cv2.VideoCapture(str(a.video));fps=c.get(cv2.CAP_PROP_FPS);hz=8
 if not 0<c.get(cv2.CAP_PROP_FRAME_COUNT)/fps<=31:raise ValueError('short replay only')
 # New prompt is supplied once at requested timestamp; not a guessed identity.
 warm_started=time.monotonic();detect_ball(m,np.zeros((360,640,3),np.uint8));warmup_sec=time.monotonic()-warm_started
 initial=clipbox(a.player_box);mail=queue.Queue(maxsize=1);stop=threading.Event();rows=[];drops=[];clock=time.monotonic()
 def worker():
  last=None;old=None;box=None;targetstate='not_selected'
  while not stop.is_set() or not mail.empty():
   try:j,t,f,queued=mail.get(timeout=.05)
   except queue.Empty:continue
   gray=cv2.cvtColor(f,cv2.COLOR_BGR2GRAY)
   if t==a.anchor:box=initial;targetstate='confirmed'
   elif t>a.anchor and targetstate in ('confirmed','tracking_candidate'):
    if last is None or t-last>.30:box=None
    else:box=move_box(old,gray,box) if box is not None else None
    targetstate='tracking_candidate' if box is not None else 'needs_reconfirmation'
   elif t>a.anchor:targetstate='needs_reconfirmation'
   ball=detect_ball(m,f);now=time.monotonic();lat=(now-queued)*1000;fresh=lat<=350
   rows.append(dict(t=t,latencyMs=round(lat,2),targetState=targetstate if fresh else 'stale',player=box.tolist() if fresh and box is not None else None,ballState=('observed_detection' if ball is not None else 'unknown') if fresh else 'stale',autoBall=ball if fresh else None))
   old,last=gray,t
 th=threading.Thread(target=worker);th.start();i=j=0;wallstart=time.monotonic()
 try:
  while True:
   ok,fr=c.read()
   if not ok:break
   if i==round(j*fps/hz):
    t=j/hz;wait=wallstart+t-time.monotonic()
    if wait>0:time.sleep(wait)
    item=(j,t,fr,time.monotonic())
    if mail.full():
     try:drops.append(mail.get_nowait()[1])
     except queue.Empty:pass
    mail.put_nowait(item);j+=1
   i+=1
 finally:c.release();stop.set();th.join()
 receipt=dict(scope='Paced file replay; not physical camera or native device; warmed detector',warmupSec=round(warmup_sec,3),sourceSha256=hashlib.sha256(a.video.read_bytes()).hexdigest(),fpsTarget=8,anchor=a.anchor,submitted=j,processed=len(rows),dropped=len(drops),droppedTimestamps=drops,elapsedSec=round(time.monotonic()-wallstart,3),latencyMsMedian=float(np.median([r['latencyMs'] for r in rows])),latencyMsP95=float(np.percentile([r['latencyMs'] for r in rows],95)),stale=sum(r['ballState']=='stale' for r in rows),observations={str(r['t']):r for r in rows},unknownTargetAfterLostRequiresConfirmation=True)
 assert receipt['submitted']==receipt['processed']+receipt['dropped'];a.out.write_text(json.dumps(receipt,indent=2))
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('video',type=Path);p.add_argument('weights',type=Path);p.add_argument('out',type=Path);p.add_argument('--anchor',type=float,required=True);p.add_argument('--player-box',type=float,nargs=4,required=True);p.add_argument('--authorized-local-video',action='store_true',required=True);main(p.parse_args())
