"""Offline bounded *experiment*. Only a confirmed box at one time enters inference.
No face features or cloud calls. Predicted masks are observations, not verified identity.
"""
import argparse, hashlib, json, math, tempfile, time
from pathlib import Path
import cv2
import numpy as np

MODEL_SHA = "7402e0d864fa82708a20fbd15bc84245c2f26dff0eb43a4b5b93452deb34be69"
def box_values(values):
    v = list(map(float, values))
    if len(v)!=4 or not all(math.isfinite(x) and 0<=x<=1 for x in v) or not(v[0]<v[2] and v[1]<v[3]):
        raise ValueError("Expected normalized XYXY box")
    return v

def extract(source, dest, hz):
    cap = cv2.VideoCapture(str(source)); fps = cap.get(cv2.CAP_PROP_FPS); n=cap.get(cv2.CAP_PROP_FRAME_COUNT)
    if not (1<=fps<=240 and 0<n/fps<=31): raise ValueError("Expected short, valid evaluation clip")
    timestamps=[]; i=0
    try:
        while True:
            ok,frame=cap.read()
            if not ok: break
            if i==round(len(timestamps)*fps/hz):
                if not cv2.imwrite(str(dest/f"{len(timestamps):05}.jpg"),frame,[cv2.IMWRITE_JPEG_QUALITY,95]): raise IOError("Frame write")
                timestamps.append(round(len(timestamps)/hz,6))
            i+=1
    finally: cap.release()
    if len(timestamps)<2: raise ValueError("Insufficient frames")
    return timestamps

def mask_box(mask):
    mask=mask.astype(np.uint8); h,w=mask.shape
    n,_,stats,_=cv2.connectedComponentsWithStats(mask)
    if n<2: return None
    parts=sorted(stats[1:],key=lambda x:int(x[4]),reverse=True)
    x,y,bw,bh,a=map(int,parts[0])
    if a<4 or a<.65*int(mask.sum()): return None
    return [x/w,y/h,(x+bw)/w,(y+bh)/h]

def main():
    ap=argparse.ArgumentParser(); ap.add_argument("video",type=Path); ap.add_argument("checkpoint",type=Path); ap.add_argument("--output",type=Path,required=True)
    ap.add_argument("--anchor",type=float,required=True); ap.add_argument("--player-box",type=float,nargs=4,required=True)
    ap.add_argument("--ball-box",type=float,nargs=4,help="Optional MANUAL ball prompt; never counts as automatic discovery.")
    ap.add_argument("--authorized-local-video",action="store_true",required=True); args=ap.parse_args()
    if args.output.exists(): raise ValueError("Refusing to overwrite an existing receipt")
    if hashlib.sha256(args.checkpoint.read_bytes()).hexdigest()!=MODEL_SHA: raise ValueError("Unexpected SAM2.1 Tiny checkpoint")
    import torch
    from sam2.build_sam import build_sam2_video_predictor
    torch.set_num_threads(3); cv2.setNumThreads(1)
    start=time.monotonic(); hz=4
    predictor=build_sam2_video_predictor("configs/sam2.1/sam2.1_hiera_t.yaml",str(args.checkpoint),device="cpu",apply_postprocessing=False)
    pred={}
    with tempfile.TemporaryDirectory() as d,torch.inference_mode():
        times=extract(args.video,Path(d),hz); anchor=times.index(args.anchor)
        state=predictor.init_state(d,offload_video_to_cpu=True,offload_state_to_cpu=True)
        h,w=state["video_height"],state["video_width"]
        for k,box in enumerate([args.player_box,args.ball_box],1):
            if box: predictor.add_new_points_or_box(state,frame_idx=anchor,obj_id=k,box=np.array(box_values(box),dtype=np.float32)*[w,h,w,h])
        for idx,object_ids,logits in predictor.propagate_in_video(state,start_frame_idx=anchor):
            pred[str(times[idx])]={("player" if obj==1 else "promptedBall"):mask_box((logits[j,0]>0).cpu().numpy()) for j,obj in enumerate(object_ids)}
    result=dict(algorithm="Meta SAM2.1 tiny, forward prompt-mask memory",modelSha256=MODEL_SHA,sourceSha256=hashlib.sha256(args.video.read_bytes()).hexdigest(),anchor=args.anchor,device="CPU",fps=hz,elapsedSec=round(time.monotonic()-start,2),observations=pred)
    args.output.write_text(json.dumps(result,indent=2))
if __name__=="__main__": main()
