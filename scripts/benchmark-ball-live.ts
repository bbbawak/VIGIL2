import {extractJobFrame,probeVideo} from "../sport-vigil/decode";
import {requestStdio,closeWorkerTransport} from "../sport-vigil/adapters/worker-transport";
import path from "node:path";
async function main(){
 const rows=[];
 try{for(const file of process.argv.slice(2)){
  const duration=Math.min(15,probeVideo(file).durationSec??0);const samples:Array<{t:number;results:Record<string,unknown>}>=[];
  for(let t=0;t<duration;t+=.5){
   const image=extractJobFrame(file,t);if(!image)throw Error("decode failed");
   const results:Record<string,unknown>={};
   for(const size of [640,1280]){
    const before=Date.now();const r=await requestStdio("/detect",{cameraId:"sport-vigil",image_b64:image.split(",").pop(),imgsz:size,conf:.15,max_det:50,keep_extra:["sports ball","ball"]});
    const response=r.body as {inference_ok?:boolean;effective_imgsz?:number;detections?:{className:string;confidence:number;bbox:number[]}[]};
    if(r.status!==200||response.inference_ok!==true||response.effective_imgsz!==size||!response.detections)throw Error("Detection did not validate at requested scale");
    results[String(size)]={milliseconds:Date.now()-before,balls:response.detections.filter(x=>x.className.includes("ball")).map(x=>({confidence:x.confidence,bbox:x.bbox}))};
   }
   samples.push({t,results});
  }
  const summary=Object.fromEntries([640,1280].map(size=>[size,{candidateCount:samples.reduce((n,s)=>n+(s.results[String(size)] as any).balls.length,0),framesWithCandidates:samples.filter(s=>(s.results[String(size)] as any).balls.length>0).length,meanMs:Math.round(samples.reduce((n,s)=>n+(s.results[String(size)] as any).milliseconds,0)/samples.length)}]));
  rows.push({clip:path.basename(file),sampleCount:samples.length,summary,samples});console.error(path.basename(file),JSON.stringify(summary));
 }
 console.log(JSON.stringify({status:"PASS",note:"Fresh local detector candidates only, no ground truth. Higher resolution not enabled for default tracking.",rows},null,2));
 }finally{closeWorkerTransport();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
