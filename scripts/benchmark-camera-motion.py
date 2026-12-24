"""Local development-only robust global translation from sparse optical flow.
No people identity, frames, tracks or media exported; outputs numeric camera shifts only.
"""
import sys,json,cv2,numpy as np,subprocess,math
if len(sys.argv) not in (3,4) or (len(sys.argv)==4 and sys.argv[3]!="--generic") or sys.argv[2]!='--local-authorized-clip':raise SystemExit('Explicit local clip required')
generic=len(sys.argv)==4;clip=sys.argv[1]; duration=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','default=nw=1:nk=1',clip]));
if not 0<duration<=60:raise ValueError('Only bounded short clips')
prev=None;shifts={}
for i in range(math.ceil(duration/.25)):
    b=subprocess.check_output(['ffmpeg','-v','error','-ss',str(i*.25),'-i',clip,'-frames:v','1','-f','image2pipe','-c:v','mjpeg','-q:v','3','pipe:1'],timeout=20)
    im=cv2.imdecode(np.frombuffer(b,np.uint8),cv2.IMREAD_GRAYSCALE)
    if im is None:raise ValueError('Frame decode failed')
    im=cv2.resize(im,(640,360));h,w=im.shape
    if prev is not None:
        mask=np.zeros_like(prev)
        if generic:mask[16:h-16,16:w-16]=255 # fixed margin, no scene-specific choice
        else:mask[20:round(h*.48),round(w*.20):round(w*.76)]=255 # original development stadium region
        pts=cv2.goodFeaturesToTrack(prev,maxCorners=160,qualityLevel=.015,minDistance=5,mask=mask)
        if pts is not None and len(pts)>=20:
            nxt,status,_=cv2.calcOpticalFlowPyrLK(prev,im,pts,None,winSize=(21,21),maxLevel=3)
            ok=(status.reshape(-1)==1);a=pts.reshape(-1,2)[ok];b=nxt.reshape(-1,2)[ok]
            if len(a)>=20:
                affine,inliers=cv2.estimateAffinePartial2D(a,b,method=cv2.RANSAC,ransacReprojThreshold=1.5)
                if affine is not None and inliers is not None and int(inliers.sum())>=20 and inliers.mean()>=.65:
                    dx,dy=np.median((b-a)[inliers.reshape(-1)==1],axis=0);scale=math.hypot(float(affine[0,0]),float(affine[1,0]));rotation=abs(math.atan2(float(affine[1,0]),float(affine[0,0])))
                    if abs(dx/w)<.08 and abs(dy/h)<.08 and .97<=scale<=1.03 and rotation<=.035:shifts[i]=[float(dx/w),float(dy/h)]
    prev=im
print(json.dumps({'scope':'Generic interior features, robust translation, missing steps unknown' if generic else 'Development stadium background only, robust translation, missing steps unknown','frameCount':i+1,'cameraSteps':shifts}))
