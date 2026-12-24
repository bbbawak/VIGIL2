"""Create a private, isolated runtime configuration from existing local assets."""
import os, secrets, sys, shlex, subprocess
from pathlib import Path
pilot = Path(__file__).resolve().parents[1]
eagle = Path(sys.argv[1] if len(sys.argv)>1 else Path.home()/"eagle").resolve(strict=True)
python = eagle/".venv/bin/python"
worker = pilot/"worker"
detector = eagle/"yolo11n.pt"
reid = eagle/"data/models/osnet_x1_0_msmt17.pth"
for p in [python,worker/"vigil_worker/app.py",detector,reid]:
    if not p.exists(): raise SystemExit(f"Required local dependency missing: {p.name}")
runtime=pilot/"data"/"private-pilot"
for p in [runtime,runtime/"jobs",runtime/"uploads",runtime/"frames",runtime/"model-config"]:
    p.mkdir(parents=True,exist_ok=True,mode=0o700)
    p.chmod(0o700)
config=pilot/".env.pilot"
if config.exists():
    print("Existing private configuration preserved.");sys.exit(0)
env={"SPORT_VIGIL_PRIVATE_PILOT":"enabled","VIGIL_OPERATOR_TOKEN":secrets.token_hex(32),"VIGIL_WORKER_TOKEN":secrets.token_hex(32),"SPORT_VIGIL_DATA_FILE":str(runtime/"state.json"),"SPORT_VIGIL_UPLOAD_DIR":str(runtime/"uploads"),"SPORT_VIGIL_JOB_DIR":str(runtime/"jobs"),"SPORT_VIGIL_FRAME_DIR":str(runtime/"frames"),"SPORT_VIGIL_DETECTOR_TRANSPORT":"stdio","SPORT_VIGIL_WORKER_DIR":str(worker),"SPORT_VIGIL_PYTHON":str(python),"VIGIL_DETECTOR_WEIGHTS":str(detector),"SPORT_REID_WEIGHTS":str(reid),"YOLO_CONFIG_DIR":str(runtime/"model-config"),"YOLO_AUTOINSTALL":"false","PYTHONDONTWRITEBYTECODE":"1","SPORT_VIGIL_EXTERNAL_ANALYSIS":"disabled","VIGIL2_INFERENCE_DEVICE":"cpu"}
fd=os.open(config,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
with os.fdopen(fd,"w") as f:
    for key,val in env.items():f.write(f"export {key}={shlex.quote(val)}\n")
print("Private runtime configured; credentials generated and kept in .env.pilot (mode 600).")
