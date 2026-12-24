"""A separate camera-compensated candidate association study.
Consumes actual detector boxes only. No annotations or interpolated output.
A consistent moving trajectory has priority over static field markings if
visual evidence supports it; static balls remain possible."""
import argparse,hashlib,json,math
from pathlib import Path
import cv2,numpy as np
def pos(p,w,h):b=p['box'];return np.array([(b[0]+b[2])*w/2,(b[1]+b[3])*h/2])
def affine(old,new):
 points=cv2.goodFeaturesToTrack(old,250,.01,8)
 if points is None or len(points)<12:return None
 q,s,_=cv2.calcOpticalFlowPyrLK(old,new,points,None,winSize=(21,21),maxLevel=3)
 if q is None:return None
 back,ss,_=cv2.calcOpticalFlowPyrLK(new,old,q,None,winSize=(21,21),maxLevel=3)
 if back is None:return None
 valid=(s.ravel()>0)&(ss.ravel()>0)&(np.linalg.norm(back-points,axis=2).ravel()<1.5)
 if valid.sum()<12:return None
 M,inlier=cv2.estimateAffinePartial2D(points[valid,0],q[valid,0],method=cv2.RANSAC,ransacReprojThreshold=2)
 if M is None or inlier is None or inlier.sum()<12 or inlier.mean()<.5:return None
 return np.vstack([M,[0,0,1]])
def apply_camera(video,rows):
 cap=cv2.VideoCapture(str(video));fps=cap.get(cv2.CAP_PROP_FPS);cv2.setNumThreads(1);i=j=0;previous=None;trans=[]
 while j<len(rows):
  ok,fr=cap.read()
  if not ok:break
  if i==round(rows[j]['t']*fps):
   g=cv2.cvtColor(fr,cv2.COLOR_BGR2GRAY)
   trans.append(affine(previous,g) if previous is not None else np.eye(3));previous=g;j+=1
  i+=1
 cap.release();assert j==len(rows);return trans,fr.shape[1],fr.shape[0]
def relative(M,p,q):
 if M is None:return None
 return q-(M@np.r_[p,1])[:2]
def choose(rows,trans,w,h,base):
 out={k:dict(v) for k,v in base.items()}
 diag=math.hypot(w,h)
 for i,row in enumerate(rows):
  if i<1 or i>=len(rows)-1:continue
  votes=[]
  for p in row['candidates']:
   cp=pos(p,w,h);best=0.
   for prev in rows[i-1]['candidates']:
    delta1=relative(trans[i],pos(prev,w,h),cp)
    if delta1 is None or not .004*diag<=np.linalg.norm(delta1)<=.10*diag:continue
    for nxt in rows[i+1]['candidates']:
     delta2=relative(trans[i+1],cp,pos(nxt,w,h))
     if delta2 is None or not .004*diag<=np.linalg.norm(delta2)<=.10*diag:continue
     # compare adjacent residual velocities; allow acceleration at contact.
     acc=np.linalg.norm(delta2-delta1)
     if acc>.035*diag+min(np.linalg.norm(delta1),np.linalg.norm(delta2))*.6:continue
     sim=max(0.,1-acc/(.035*diag+max(np.linalg.norm(delta1),np.linalg.norm(delta2))))
     conf=min(1,min(prev['confidence'],p['confidence'],nxt['confidence'])/.12)
     best=max(best,sim*conf)
   if best>=.35 and p['confidence']>=.035:
    rank=.5*best+.3*min(1,p['confidence']/.35)+.2*min(1,p['views']/3)
    votes.append((rank,p,best))
  votes.sort(key=lambda x:-x[0])
  if votes and (len(votes)==1 or votes[0][0]-votes[1][0]>=.12):
   _,p,best=votes[0];out[str(row['t'])]=dict(autoBall=p['box'],state='observed_camera_compensated_tracklet',temporalSupport=round(best,4))
 return out
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('video',type=Path);p.add_argument('journal',type=Path);p.add_argument('baseline',type=Path);p.add_argument('out',type=Path);a=p.parse_args()
 d=json.loads(a.baseline.read_text());assert hashlib.sha256(a.video.read_bytes()).hexdigest()==d['sourceSha256'];rows=[json.loads(r) for r in a.journal.read_text().splitlines()]
 prior=d['profiles']['detector_plus_component'];assert len(rows)==len(prior)
 M,w,h=apply_camera(a.video,rows);d['profiles']={'camera_compensated':choose(rows,M,w,h,prior)}
 d['algorithm']+=' + motion-compensated three-frame candidate selection';d['cameraTransformsValid']=sum(t is not None for t in M)
 if a.out.exists():raise ValueError('existing output')
 a.out.write_text(json.dumps(d,indent=2))
