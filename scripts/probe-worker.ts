import {detectLocalSportFrame} from "../sport-vigil/adapters/local-detector";
import {extractJobFrame} from "../sport-vigil/decode";
import {closeWorkerTransport,requestStdio} from "../sport-vigil/adapters/worker-transport";
async function main(){
 const imageB64=extractJobFrame(process.argv[2]!,0);
 if(!imageB64)throw Error("No decoded frame");
 const start=Date.now();try{const result=await detectLocalSportFrame({imageB64,atSecond:0});console.log(JSON.stringify({elapsedMs:Date.now()-start,result:Array.isArray(result)?{boxes:result.length,players:result.filter(x=>x.className==="person").length,balls:result.filter(x=>x.className.includes("ball")).length}:result}));if(!Array.isArray(result)||result.length===0){const reply=await requestStdio("/detect",{cameraId:"sport-vigil",image_b64:imageB64.split(",").pop(),conf:.15,max_det:50,imgsz:640,keep_extra:["sports ball"]});console.log(JSON.stringify({status:reply.status,body:Array.isArray((reply.body as any)?.detections)?{inference_ok:(reply.body as any).inference_ok,reason:(reply.body as any).reason}:reply.body}));process.exitCode=1;}}
 finally{closeWorkerTransport();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
