import type { DetectBoxesFn } from "../process";
import {isStdioWorker,requestStdio} from "./worker-transport";
import type { RawSportBox } from "../perception";
export function privateWorkerUrl():URL {
 const url=new URL(process.env.VIGIL_CV_WORKER_URL??"http://127.0.0.1:8090");
 if(!["http:","https:"].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw new Error("Invalid CV worker address");
 if(!["127.0.0.1","localhost","[::1]"].includes(url.hostname)&&process.env.SPORT_VIGIL_ALLOW_REMOTE_WORKER!=="enabled")throw new Error("Remote video processing is disabled.");
 return url;
}
/** Domain-specific, local-first detector. Failure is not an empty successful frame. */
export const detectLocalSportFrame:DetectBoxesFn=async(input)=>{
 const primary=await detectLocalFrameAtResolution(input,640);
 if(!Array.isArray(primary)||!input.imageB64)return primary;
 const primaryHasBall=primary.some(row=>["sports ball","ball","soccer ball","football"].includes(row.className.trim().toLowerCase()));
 if(primaryHasBall)return primary;
 try{
  const payload={cameraId:"sport-vigil-ball-tiles",at_second:input.atSecond,image_b64:input.imageB64.split(",").pop(),conf:.05,max_det:50,imgsz:640,cols:2,rows:2,overlap:.2,keep_extra:["sports ball"]};
  let status:number;let data:unknown;
  if(isStdioWorker()){const reply=await requestStdio("/detect-tiles",payload);status=reply.status;data=reply.body;}
  else{
   const base=privateWorkerUrl();const target=new URL("detect-tiles",base.href.endsWith("/")?base.href:base.href+"/");
   const token=process.env.VIGIL_WORKER_TOKEN?.trim();
   const res=await fetch(target,{method:"POST",headers:{"Content-Type":"application/json",...(token?{"x-vigil-worker-token":token}:{})},body:JSON.stringify(payload),signal:AbortSignal.timeout(60000),redirect:"error"});
   status=res.status;data=await res.json();
  }
  if(status<200||status>=300)return primary;
  const body=data as {detections?:RawSportBox[];experiment_invalid?:boolean;inference_ok?:boolean;effective_imgsz?:number};
  if(body.experiment_invalid||body.inference_ok===false||body.effective_imgsz!==640||!Array.isArray(body.detections))return primary;
  const balls=body.detections.filter(row=>["sports ball","ball","soccer ball","football"].includes(row.className.trim().toLowerCase()));
  return [...primary,...balls];
 }catch{return primary;}
};
/** Higher resolution is an explicit local benchmark experiment, never automatic remote inference. */
export async function detectLocalFrameAtResolution({imageB64,atSecond}:Parameters<DetectBoxesFn>[0],imgsz:640|1280):ReturnType<DetectBoxesFn>{
 if(imgsz!==640&&(!isStdioWorker()||imgsz!==1280))return {unavailable:"Higher-resolution inference requires explicit local benchmark transport"};
 if(!imageB64)return {unavailable:"No decoded video frame"};
 try{
  const payload={cameraId:"sport-vigil",at_second:atSecond,image_b64:imageB64.split(",").pop(),conf:.15,max_det:50,imgsz,keep_extra:["sports ball","ball"]};
  let status:number;let data:unknown;
  if(isStdioWorker()){const reply=await requestStdio("/detect",payload);status=reply.status;data=reply.body;}else{
  const base=privateWorkerUrl();const target=new URL("detect",base.href.endsWith("/")?base.href:base.href+"/");
  const token=process.env.VIGIL_WORKER_TOKEN?.trim();
  const res=await fetch(target,{method:"POST",headers:{"Content-Type":"application/json",...(token?{"x-vigil-worker-token":token}:{})},body:JSON.stringify(payload),signal:AbortSignal.timeout(30000),redirect:"error"});
  status=res.status;data=await res.json();}
  if(status<200||status>=300)return {unavailable:"Detector transport failure"};
  const body=data as {detections?:RawSportBox[];experiment_invalid?:boolean;inference_ok?:boolean;effective_imgsz?:number};
  if(body.experiment_invalid||body.inference_ok===false||!Array.isArray(body.detections)||(body.effective_imgsz!==undefined&&body.effective_imgsz!==imgsz)||(imgsz!==640&&body.effective_imgsz!==imgsz))return {unavailable:"Detector response was not verified"};
  return body.detections;
 }catch{return {unavailable:"Detector unavailable"};}
}
