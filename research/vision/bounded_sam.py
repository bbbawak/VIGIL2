"""Private benchmark-only, forward SAM2.1 on an on-demand image sequence.
Journal every observed box. Trim only nonconditioning frames beyond the model memory span.
"""
import argparse, gc, hashlib, json, os, resource, time, tempfile
from pathlib import Path
from unittest.mock import patch
import numpy as np
from temporal_player import MODEL_SHA, box_values, extract, mask_box

def main():
    import cv2,torch
    from PIL import Image
    from sam2.build_sam import build_sam2_video_predictor
    from sam2.utils.misc import _load_img_as_tensor
    ap=argparse.ArgumentParser();ap.add_argument("video",type=Path);ap.add_argument("weights",type=Path);ap.add_argument("out",type=Path);ap.add_argument("--anchor",type=float,required=True);ap.add_argument("--player-box",nargs=4,type=float,required=True);ap.add_argument("--authorized-local-video",action="store_true",required=True)
    a=ap.parse_args();box_values(a.player_box);journal=a.out.with_suffix(".jsonl")
    if a.out.exists() or journal.exists():raise ValueError("Refusing to overwrite prior evidence")
    if hashlib.sha256(a.weights.read_bytes()).hexdigest()!=MODEL_SHA:raise ValueError("Unexpected checkpoint")
    cv2.setNumThreads(1);torch.set_num_threads(2);torch.set_num_interop_threads(1)
    engine=build_sam2_video_predictor("configs/sam2.1/sam2.1_hiera_t.yaml",str(a.weights),device="cpu",apply_postprocessing=False)
    def loader(video_path,image_size,**kw):
        files=sorted(Path(video_path).glob("*.jpg"))
        with Image.open(files[0]) as img:w,h=img.size
        mean=torch.tensor([.485,.456,.406])[:,None,None];std=torch.tensor([.229,.224,.225])[:,None,None]
        class Lazy:
            def __len__(self):return len(files)
            def __getitem__(self,index):
                im,_,_=_load_img_as_tensor(files[index],image_size)
                return im.float().sub_(mean).div_(std)
        return Lazy(),h,w
    start=time.monotonic();observations={}; maxretained=0;sha=hashlib.sha256(a.video.read_bytes()).hexdigest()
    with tempfile.TemporaryDirectory() as d,torch.inference_mode(),journal.open("x") as j:
        times=extract(a.video,Path(d),4);anchor=times.index(a.anchor)
        with patch("sam2.sam2_video_predictor.load_video_frames",loader):
            state=engine.init_state(d,offload_video_to_cpu=True,offload_state_to_cpu=True)
        h,w=state["video_height"],state["video_width"]
        engine.add_new_points_or_box(state,frame_idx=anchor,obj_id=1,box=np.asarray(a.player_box)*[w,h,w,h])
        keep=max(engine.max_obj_ptrs_in_encoder,engine.num_maskmem*engine.memory_temporal_stride_for_eval)+2
        for i,_,scores in engine.propagate_in_video(state,start_frame_idx=anchor):
            b=mask_box((scores[0,0]>0).cpu().numpy()); observations[str(times[i])]={"player":b}
            rss=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
            j.write(json.dumps(dict(t=times[i],player=b,peakKiB=rss))+"\n");j.flush();os.fsync(j.fileno())
            if rss>3_500_000 or time.monotonic()-start>720:raise RuntimeError("Bounded evaluation stopped; journal preserved")
            for per in state["output_dict_per_obj"].values():
                cache=per["non_cond_frame_outputs"]
                for old in [k for k in cache if k<i-keep]:del cache[old]
                maxretained=max(maxretained,len(cache))
    a.out.write_text(json.dumps(dict(algorithm="SAM2.1 Tiny CPU: lazy frames, original anchor, bounded forward state, target only",sourceSha256=sha,modelSha256=MODEL_SHA,anchor=a.anchor,fps=4,elapsedSec=round(time.monotonic()-start,2),peakKiB=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,retainedFramesMax=maxretained,observations=observations),indent=2))
if __name__=="__main__":main()
