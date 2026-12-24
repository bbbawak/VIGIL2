/** Run only on the same private host/volume as the web application. Never in a serverless request. */
import { queuedVideos, runAnalysisBatch } from "./analysis-jobs";
import { detectLocalSportFrame, privateWorkerUrl } from "./adapters/local-detector";
import {closeWorkerTransport,isStdioWorker} from "./adapters/worker-transport";
if(!isStdioWorker())privateWorkerUrl();
const detect=detectLocalSportFrame;
let stopped=false;process.on("SIGTERM",()=>{stopped=true;});process.on("SIGINT",()=>{stopped=true;});
async function main(){
 const once=process.argv.includes("--once");
 do{for(const id of queuedVideos()){if(stopped)break;try{const job=await runAnalysisBatch(id,detect);if(job)console.log(JSON.stringify({jobId:job.id,status:job.status,sampled:job.sampled,total:job.total}));}catch(error){console.error("Analysis worker batch error",error instanceof Error?error.name:"unknown");}}
 if(!once&&!stopped)await new Promise(resolve=>setTimeout(resolve,2000));
 }while(!once&&!stopped);
}
main().catch(error=>{console.error(error instanceof Error?error.message:"Analysis worker failed");process.exitCode=1;}).finally(closeWorkerTransport);
