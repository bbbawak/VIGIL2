/** Run only on the same private host/volume as the web application. Never in a serverless request. */
import { queuedVideos, runAnalysisBatch } from "./analysis-jobs";
import { queuedDeepReviews, runDeepReview, stopDeepReviewProcesses } from "./deep-review";
import { detectLocalSportFrame, privateWorkerUrl } from "./adapters/local-detector";
import {closeWorkerTransport,isStdioWorker} from "./adapters/worker-transport";
if(!isStdioWorker())privateWorkerUrl();
const detect=detectLocalSportFrame;
let stopped=false;const stop=()=>{stopped=true;stopDeepReviewProcesses();};process.on("SIGTERM",stop);process.on("SIGINT",stop);
async function main(){
 const once=process.argv.includes("--once");
 do{for(const id of queuedVideos()){if(stopped)break;try{const job=await runAnalysisBatch(id,detect);if(job)console.log(JSON.stringify({jobId:job.id,status:job.status,sampled:job.sampled,total:job.total}));}catch(error){console.error("Analysis worker batch error",error instanceof Error?error.name:"unknown");}}
 for(const id of queuedDeepReviews()){if(stopped)break;try{const job=await runDeepReview(id);if(job)console.log(JSON.stringify({deepReviewId:job.id,status:job.status,done:job.done,total:job.total}));}catch(error){console.error("Deep review worker error",error instanceof Error?error.name:"unknown");}}
 if(!once&&!stopped)await new Promise(resolve=>setTimeout(resolve,2000));
 }while(!once&&!stopped);
}
main().catch(error=>{console.error(error instanceof Error?error.message:"Analysis worker failed");process.exitCode=1;}).finally(closeWorkerTransport);
