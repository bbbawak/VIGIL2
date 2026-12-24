"""Silent CC0 Lens regression evidence montage, 8Hz, all 192 samples."""
import cv2,json,subprocess,hashlib
from pathlib import Path
import numpy as np
from score_dense import iou
def main():
 v=Path('assets/vigil2-holdout-lens-silent-24s.mp4')
 assert hashlib.sha256(v.read_bytes()).hexdigest()=='2bc1d4c195ebb899c8c6dab9c9c865e934ee3c1b7bb0cfe4c000a80efebe938a'
 ref={str(float(f['t'])):f.get('ballBox') for f in json.loads(Path('previous/docs/benchmark-labels/lens-monaco-holdout-target.json').read_text())['frames'] if f.get('ballBox') is not None}
 old=json.loads(Path('previous/assets/ball-lens.json').read_text())['observations']
 data=json.loads(Path('ball-v2/lens-recovery.json').read_text())
 assert data['sourceSha256']==hashlib.sha256(v.read_bytes()).hexdigest()
 new=data['profiles']['detector_plus_component'];assert len(new)==192
 cap=cv2.VideoCapture(str(v));fps=cap.get(cv2.CAP_PROP_FPS);cv2.setNumThreads(1)
 writer=subprocess.Popen(['ffmpeg','-loglevel','error','-f','rawvideo','-pix_fmt','bgr24','-s','640x600','-r','8','-i','pipe:0','-an','-c:v','libx264','-crf','19','-pix_fmt','yuv420p','-movflags','+faststart','-n','VIGIL2-Ball-Tracking-10-of-11.mp4'],stdin=subprocess.PIPE)
 i=j=0
 while True:
  ok,fr=cap.read()
  if not ok:break
  if j<len(new) and i==round(j*fps/8):
   t=j/8;key=str(t);o=new[key];pred=o.get('autoBall');bref=ref.get(key);prior=old.get(key,{}).get('autoBall')
   h,w=fr.shape[:2];base=np.zeros((600,w,3),np.uint8);base[:h]=fr
   def mark(b,c,sz):
    if b is None:return
    x,y,r,s=(np.array(b)*[w,h,w,h]).astype(int)
    cv2.rectangle(base,(x,y),(r,s),c,sz)
   mark(prior,(225,225,225),1);mark(pred,(0,205,250),2);mark(bref,(220,90,210),1)
   if o.get('state')=='estimated_only':
    x,y=(np.array(o['estimatedCenter'])*[w,h]).astype(int);cv2.drawMarker(base,(x,y),(160,160,160),cv2.MARKER_CROSS,10,1)
   def line(text,y,color=(220,225,225)):cv2.putText(base,text,(8,h+y),cv2.FONT_HERSHEY_SIMPLEX,.48,color,1,cv2.LINE_AA)
   line(f'VIGIL2 | Ball intelligence regression | {t:05.3f}s | 8Hz',20)
   line('Yellow: observed candidate   Violet: label   White: previous model',42)
   line('Grey cross: estimated only; never counted as a detection',64)
   s='Unlabeled: accuracy not independently scored' if bref is None else f'Labeled observation | Old IoU {iou(prior,bref):.2f} | New IoU {iou(pred,bref):.2f}'
   line(s,84)
   line('CC0 Supporterheninois | Research-only; 10/11 labeled visible balls.',106)
   writer.stdin.write(base.tobytes());j+=1
  i+=1
 cap.release();writer.stdin.close();assert writer.wait()==0 and j==len(new)
if __name__=='__main__':main()
