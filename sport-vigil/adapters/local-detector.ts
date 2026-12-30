import type { DetectBoxesFn } from "../process";
import {requestDetector} from "./worker-transport";
import {detectorConfiguration} from "./detector-readiness";
import type { RawSportBox } from "../perception";

/** The one detector behind the app: D-FINE, in a private process on this computer. A failure is never an empty successful picture. */
export const detectLocalSportFrame:DetectBoxesFn=async({imageB64})=>{
 if(!imageB64)return {unavailable:"No decoded video frame"};
 const config=detectorConfiguration();
 if(config.status==="BLOCKED")return {unavailable:config.message,configurationBlocked:true};
 try{
  const {status,body}=await requestDetector({image_b64:imageB64.split(",").pop(),max_det:50});
  if(status!==200)return {unavailable:"Detector transport failure"};
  const reply=body as {detections?:RawSportBox[];inference_ok?:boolean;detector?:string};
  if(reply.inference_ok!==true||reply.detector!=="dfine-s"||!Array.isArray(reply.detections))return {unavailable:"Detector response was not verified"};
  return reply.detections;
 }catch{return {unavailable:"Detector could not start or respond. Ask the operator to run the local detector verification command."};}
};
