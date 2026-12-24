"""Fast target preview separated from costly ball inference. User-confirmed
initial box; local optical-flow candidate only; needs confirmation after loss.
Paced adult-video test, not camera, not recognized identity."""
import argparse,time,json,hashlib
from pathlib import Path
import cv2,numpy as np
from live_preview import move_box,clipbox
def main(a):
 cap=cv2.VideoCapture(str(a.video));fps=cap.get(cv2.CAP_PROP_FPS);hz=8
 if not 0<cap.get(cv2.CAP_PROP_FRAME_COUNT)/fps<=31:raise ValueError('short clip')
 cv2.setNumThreads(1);initial=clipbox(a.player_box);rows={};last=None;old=None;box=None;state='not_selected';i=j=0;start=time.monotonic()
 while True:
  ok,fr=cap.read()
  if not ok:break
  if i==round(j*fps/hz):
   t=j/hz;scheduled=start+t;wait=scheduled-time.monotonic()
   if wait>0:time.sleep(wait)
   gray=cv2.cvtColor(fr,cv2.COLOR_BGR2GRAY);begin=time.monotonic()
   if t==a.anchor:box=initial;state='confirmed'
   elif t>a.anchor and state in ('confirmed','tracking_candidate'):
    box=move_box(old,gray,box) if box is not None and last is not None and t-last<=.30 else None;state='tracking_candidate' if box is not None else 'needs_reconfirmation'
   elif t>a.anchor:state='needs_reconfirmation'
   now=time.monotonic();late=(now-scheduled)*1000
   if late>140:state='needs_reconfirmation';box=None
   rows[str(t)]=dict(t=t,player=box.tolist() if box is not None else None,targetState=state,algorithmMs=round((now-begin)*1000,3),displayAgeMs=round(late,3))
   old,last=gray,t;j+=1
  i+=1
 cap.release();assert j==len(rows)
 result=dict(scope='Paced file replay, optical-flow candidate; no hardware or re-ID certification',sourceSha256=hashlib.sha256(a.video.read_bytes()).hexdigest(),anchor=a.anchor,fps=8,frames=j,elapsedSec=round(time.monotonic()-start,3),displayAgeP95Ms=float(np.percentile([o['displayAgeMs'] for o in rows.values()],95)),algorithmP95Ms=float(np.percentile([o['algorithmMs'] for o in rows.values()],95)),observations=rows)
 if a.out.exists():raise ValueError('existing result')
 a.out.write_text(json.dumps(result,indent=2))
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('video',type=Path);p.add_argument('out',type=Path);p.add_argument('--anchor',type=float,required=True);p.add_argument('--player-box',type=float,nargs=4,required=True);p.add_argument('--authorized-local-video',action='store_true',required=True);main(p.parse_args())
