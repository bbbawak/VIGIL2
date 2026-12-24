"""Independent image-based recovery candidate; no annotations. The corridor is
an estimate only, never an observation. A compact contrast component in this
frame must also match the measured scale and temporal corridor."""
import argparse,json,math,hashlib
from pathlib import Path
import cv2,numpy as np
def centre(b):return np.array([(b[0]+b[2])/2,(b[1]+b[3])/2])
def recover(frame,a,b,fraction):
 h,w=frame.shape[:2]
 ap,bp=centre(a),centre(b)
 # Interpolation only bounds search; cannot enter the output observed field.
 prior=(ap+(bp-ap)*fraction)*[w,h]; size=((1-fraction)*(a[2]-a[0])+fraction*(b[2]-b[0]))*w
 size=float(np.clip(size,3,24)); radius=int(max(10,2.6*size+np.linalg.norm((bp-ap)*[w,h])*.12))
 x,y=np.round(prior).astype(int);x0,y0=max(0,x-radius),max(0,y-radius);x1,y1=min(w,x+radius+1),min(h,y+radius+1)
 region=frame[y0:y1,x0:x1];g=cv2.cvtColor(region,cv2.COLOR_BGR2GRAY)
 k=int(max(5,2*int(size/2)+1));kernel=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(k,k))
 # White ball or dark ball: detect bright/dark compact features relative to local surround.
 proposed=[]
 for polarity in (cv2.MORPH_TOPHAT,cv2.MORPH_BLACKHAT):
  enh=cv2.morphologyEx(g,polarity,kernel)
  threshold=max(12,float(np.percentile(enh,90)))
  mask=np.uint8(enh>=threshold)*255
  contours,_=cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)
  for c in contours:
   u,v,bw,bh=cv2.boundingRect(c)
   if u==0 or v==0 or u+bw>=g.shape[1] or v+bh>=g.shape[0]:continue
   if not .45*size<=max(bw,bh)<=1.65*size or not .48<=bw/max(1,bh)<=2.1:continue
   area=cv2.contourArea(c);per=cv2.arcLength(c,True)
   if area<2 or per==0:continue
   compact=4*math.pi*area/(per*per)
   if compact<.40:continue
   cp=np.array([x0+u+bw/2,y0+v+bh/2]);dist=np.linalg.norm(cp-prior)
   if dist>radius*.65:continue
   pix=float(np.max(enh[v:v+bh,u:u+bw]))
   strength= .5*min(1,pix/35)+.3*compact+.2*max(0,1-dist/radius)
   proposed.append((strength,[ (x0+u)/w,(y0+v)/h,(x0+u+bw)/w,(y0+v+bh)/h]))
 proposed.sort(reverse=True)
 if not proposed or proposed[0][0]<.69:return None,prior/np.array([w,h])
 top=proposed[0]
 alternate=next((p for p in proposed[1:] if np.linalg.norm((centre(p[1])-centre(top[1]))*[w,h])>size),None)
 if alternate and top[0]-alternate[0]<.12:return None,prior/np.array([w,h])
 return top[1],prior/np.array([w,h])
def main(a):
 data=json.loads(a.pred.read_text());assert data['sourceSha256']==hashlib.sha256(a.video.read_bytes()).hexdigest()
 source=data['profiles']['balanced'];out={k:dict(v) for k,v in source.items()};times=sorted(map(float,out))
 cap=cv2.VideoCapture(str(a.video));fps=cap.get(cv2.CAP_PROP_FPS);cv2.setNumThreads(1)
 i=0;idx=0
 while idx<len(times):
  ok,frame=cap.read()
  if not ok:break
  t=times[idx]
  if i==round(fps*t):
   o=source[str(t)]
   if o['autoBall'] is None:
    # Never chain recovered boxes; only pre-existing detector observations anchor.
    left=next((j for j in range(idx-1,max(-1,idx-5),-1) if source[str(times[j])]['autoBall'] is not None),None)
    right=next((j for j in range(idx+1,min(len(times),idx+5)) if source[str(times[j])]['autoBall'] is not None),None)
    if left is not None and right is not None:
     b,prior=recover(frame,source[str(times[left])]['autoBall'],source[str(times[right])]['autoBall'],(t-times[left])/(times[right]-times[left]))
     if b is not None:out[str(t)]=dict(autoBall=b,state='observed_compact_component',estimatedBall=None)
     else:out[str(t)]=dict(autoBall=None,state='estimated_only',estimatedCenter=prior.tolist())
   idx+=1
  i+=1
 cap.release();assert idx==len(times)
 data['algorithm']+=' + non-chained compact-component search from bracketing detector observations'
 data['profiles']={'detector_plus_component':out}
 if a.out.exists():raise ValueError('existing receipt')
 a.out.write_text(json.dumps(data,indent=2))
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('video',type=Path);p.add_argument('pred',type=Path);p.add_argument('out',type=Path);main(p.parse_args())
