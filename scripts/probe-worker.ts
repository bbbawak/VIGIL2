import {detectLocalSportFrame} from "../sport-vigil/adapters/local-detector";
import {extractJobFrame} from "../sport-vigil/decode";
import {closeWorkerTransport} from "../sport-vigil/adapters/worker-transport";
async function main(){
 const imageB64=extractJobFrame(process.argv[2]!,0);
 if(!imageB64)throw Error("No decoded frame");
 const start=Date.now();try{const result=await detectLocalSportFrame({imageB64,atSecond:0});console.log(JSON.stringify({elapsedMs:Date.now()-start,result:Array.isArray(result)?{boxes:result.length,players:result.filter(x=>x.className==="person").length,balls:result.filter(x=>x.className.includes("ball")).length}:result}));if(!Array.isArray(result)||result.length===0)process.exitCode=1;}
 finally{closeWorkerTransport();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
