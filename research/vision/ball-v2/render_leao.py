"""Evidence only: CC BY-SA 4.0 adaptation of silent adult match."""
import cv2,numpy as np,json,hashlib,subprocess
from pathlib import Path
from score_dense import iou
def run():
 v=Path('assets/Goal_by_Rafael_Leao.webm');truth=json.loads(Path('assets/leao-frozen-ball-labels.json').read_text());sha=hashlib.sha256(v.read_bytes()).hexdigest();assert truth['videoSha256']==sha
 out=json.loads(Path('ball-v2/leao-recovery.json').read_text());assert out['sourceSha256']==sha
 sp=Path('ball-v2/leao-camera-motion.json');specialist=json.loads(sp.read_text()) if sp.exists() else None
 if specialist:assert specialist['sourceSha256']==sha
 p=out['profiles']['detector_plus_component'];q=(specialist['profiles']['camera_compensated'] if specialist else {})
 frames={str(f['t']):f for f in truth['frames']}
 cap=cv2.VideoCapture(str(v));fps=cap.get(cv2.CAP_PROP_FPS);cv2.setNumThreads(1)
 writer=subprocess.Popen(['ffmpeg','-loglevel','error','-f','rawvideo','-pix_fmt','bgr24','-s','816x850','-r','4','-i','pipe:0','-an','-c:v','libx264','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart','-n','VIGIL2-New-Match-Ball-Review.mp4'],stdin=subprocess.PIPE)
 i=j=0
 while True:
  ok,fr=cap.read()
  if not ok:break
  if j<len(frames) and i==round(j*fps/8):
   key=str(j/8);f=frames[key];b=f.get('ballBox');o=p[key].get('autoBall');s=q.get(key,{}).get('autoBall')
   base=np.zeros((850,816,3),np.uint8);base[:716]=cv2.resize(fr,(816,716))
   def rect(b,c,w):
    if b is None:return
    x,y,r,s=np.rint(np.array(b)*[816,716,816,716]).astype(int);cv2.rectangle(base,(x,y),(r,s),c,w)
   rect(o,(0,210,250),2);rect(s,(0,220,150),2);rect(b,(235,85,220),2)
   vals=f'Observed label: previous candidate IoU {iou(o,b):.2f}' if b else 'Ambiguous/occluded: no accuracy score'
   if b and specialist:vals+=f' | Motion {iou(s,b):.2f}'
   def line(txt,y):cv2.putText(base,txt,(10,716+y),0,.53,(230,230,230),1,cv2.LINE_AA)
   line(f'VIGIL2 | AC Milan-Lecce | {j/8:5.3f}s | 0.5x playback',20)
   line('Violet: frozen label | Yellow: Lens 10/11 candidate | Green: motion candidate',44)
   line(vals,68)
   line('Manual approximate labels frozen before prediction; single reviewer',91)
   line('Saggittarius A, Goal by Rafael Leao.webm | adaptation CC BY-SA 4.0',114)
   writer.stdin.write(base.tobytes());j+=1
  i+=1
 cap.release();writer.stdin.close();assert writer.wait()==0 and j==len(frames)
if __name__=='__main__':run()
