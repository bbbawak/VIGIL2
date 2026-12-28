/** Run only on the same private host/volume as the web application. Never in a serverless request. */
import { queuedVideos, runAnalysisBatch } from "./analysis-jobs";
import { closeFrameReader } from "./frame-reader";
import { closePixelFollower } from "./pixel-follower";
import { logAccess } from "./access-log";
import { familyIds, retentionDays } from "./accounts";
import { inFamily, OWNER } from "./family";
import { expireMatches } from "./privacy";
import { queuedDeepReviews, runDeepReview, stopDeepReviewProcesses } from "./deep-review";
import { queuedGalleries, runGallery, stopGalleryProcesses } from "./player-gallery";
import { detectLocalSportFrame } from "./adapters/local-detector";
import {closeWorkerTransport} from "./adapters/worker-transport";
const detect=detectLocalSportFrame;
let stopped=false;const stop=()=>{stopped=true;stopDeepReviewProcesses();stopGalleryProcesses();};process.on("SIGTERM",stop);process.on("SIGINT",stop);
async function main(){
 const once=process.argv.includes("--once");
 let swept=0;
 do{
 // One family at a time, a few pictures each, so one long match cannot hold up everyone else's analysis.
 let more=false; // a batch went well and its video is not finished: carry on without a rest
 const sweep=Date.now()-swept>60*60_000;if(sweep)swept=Date.now();
 let ids:string[]=[];try{ids=familyIds();}catch{console.error("Accounts are unreadable");}
 for(const familyId of [OWNER,...ids]){if(stopped)break;await inFamily({familyId,accountId:"worker"},async()=>{
 if(sweep)try{const days=retentionDays(familyId);if(days)for(const id of expireMatches(days))logAccess("MATCH_EXPIRED",id);}catch(error){console.error("Retention error",error instanceof Error?error.name:"unknown");}
 for(const id of queuedVideos()){if(stopped)break;try{const job=await runAnalysisBatch(id,detect);if(job?.status==="QUEUED"&&!job.failures)more=true;if(job)console.log(JSON.stringify({jobId:job.id,status:job.status,sampled:job.sampled,total:job.total}));}catch(error){console.error("Analysis worker batch error",error instanceof Error?error.name:"unknown");}}
 for(const id of queuedDeepReviews()){if(stopped)break;try{const job=await runDeepReview(id);if(job)console.log(JSON.stringify({deepReviewId:job.id,status:job.status,done:job.done,total:job.total}));}catch(error){console.error("Deep review worker error",error instanceof Error?error.name:"unknown");}}
 for(const id of queuedGalleries()){if(stopped)break;try{const job=await runGallery(id);if(job)console.log(JSON.stringify({galleryId:job.id,status:job.status}));}catch(error){console.error("Player gallery worker error",error instanceof Error?error.name:"unknown");}}
 });}
 if(!once&&!stopped&&!more)await new Promise(resolve=>setTimeout(resolve,2000));
 }while(!once&&!stopped);
}
main().catch(error=>{console.error(error instanceof Error?error.message:"Analysis worker failed");process.exitCode=1;}).finally(()=>{closeFrameReader();closePixelFollower();closeWorkerTransport();});
