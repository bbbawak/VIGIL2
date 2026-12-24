"""Silent evidence: each image corresponds to one 4 Hz prediction; no invented positions."""
import argparse,hashlib,json,subprocess,tempfile
from pathlib import Path
from temporal_player import extract
from score import iou
import cv2, numpy as np
def render(video,player,ball,labels,out):
    sha=hashlib.sha256(video.read_bytes()).hexdigest()
    if not(player["sourceSha256"]==ball["sourceSha256"]==sha):raise ValueError("Input mismatch")
    if out.exists():raise ValueError("Refusing to overwrite")
    refs={str(float(f["t"])):f for f in labels["frames"]}
    with tempfile.TemporaryDirectory() as d:
        ts=extract(video,Path(d),4);writer=None
        for i,t in enumerate(ts):
            fr=cv2.imread(str(Path(d)/f"{i:05}.jpg"));h,w=fr.shape[:2];base=np.zeros((h+118,w,3),np.uint8);base[:h]=fr
            p=player["observations"].get(str(t),{}).get("player");b=ball["observations"].get(str(t),{}).get("autoBall");truth=refs.get(str(t))
            def rect(box,color,width):
                if not box:return
                x,y,r,s=(np.array(box)*[w,h,w,h]).astype(int)
                cv2.rectangle(base,(x,y),(r,s),color,width,cv2.LINE_AA)
            def line(txt,dy,col):cv2.putText(base,txt,(9,h+dy),cv2.FONT_HERSHEY_SIMPLEX,.47,col,1,cv2.LINE_AA)
            rect(p,(110,220,115),2);rect(b,(0,210,250),2)
            if truth:rect(truth.get("box"),(225,85,215),1);rect(truth.get("ballBox"),(225,85,215),1)
            line(f"VIGIL2 | Lens-Monaco | {t:05.2f}s | offline 4 Hz samples",20,(245,245,245))
            line("Green: prompted player    Yellow: automatic ball    Violet: frozen label",42,(210,220,225))
            if truth:line("Labeled sample: player IoU %.2f | %s"%(iou(p,truth.get("box")),("ball IoU %.2f"%iou(b,truth["ballBox"]) if "ballBox" in truth else "ball not scored")),64,(210,220,225))
            else:line("Unlabeled sample: identity and ball position not independently scored",64,(210,220,225))
            line(("Before player selection" if t<player["anchor"] else "Player: candidate" if p else "Player: unknown")+"  |  "+("Ball: observed candidate" if b else "Ball: unknown"),86,(210,220,225))
            line("CC0 Supporterheninois | Research only; no possession or coaching inferred.",107,(150,165,175))
            if writer is None:
                writer=subprocess.Popen(["ffmpeg","-loglevel","error","-f","rawvideo","-pix_fmt","bgr24","-s",f"{w}x{h+118}","-r","4","-i","pipe:0","-an","-c:v","libx264","-crf","19","-pix_fmt","yuv420p","-movflags","+faststart",str(out)],stdin=subprocess.PIPE)
            writer.stdin.write(base.tobytes())
        writer.stdin.close()
        if writer.wait()!=0:raise RuntimeError("ffmpeg failed")
if __name__=="__main__":
    a=argparse.ArgumentParser();a.add_argument("video",type=Path);a.add_argument("player",type=Path);a.add_argument("ball",type=Path);a.add_argument("labels",type=Path);a.add_argument("out",type=Path);a.add_argument("--authorized-lens-cc0",action="store_true",required=True);o=a.parse_args()
    if hashlib.sha256(o.video.read_bytes()).hexdigest()!="2bc1d4c195ebb899c8c6dab9c9c865e934ee3c1b7bb0cfe4c000a80efebe938a":raise ValueError("Renderer attribution valid only for known silent Lens CC0 clip")
    render(o.video,*[json.loads(f.read_text()) for f in (o.player,o.ball,o.labels)],o.out)
