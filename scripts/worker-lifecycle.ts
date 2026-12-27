import assert from "node:assert/strict";
import path from "node:path";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
import {GET as raw_workspace} from "../src/app/api/sport/route";
import {POST as raw_upload} from "../src/app/api/sport/upload/route";
import {queueAnalysis,getAnalysisJob,controlAnalysis} from "../sport-vigil/analysis-jobs";
import {getSportState} from "../sport-vigil/store";
import {asOwner} from "./signed-routes";
const workspace=asOwner(raw_workspace),upload=asOwner(raw_upload);
async function main(){
 const dir=mkdtempSync(path.join(tmpdir(),"vigil-worker-lifecycle-"));
 Object.assign(process.env,{SPORT_VIGIL_DATA_FILE:path.join(dir,"state.json"),SPORT_VIGIL_UPLOAD_DIR:path.join(dir,"uploads"),SPORT_VIGIL_JOB_DIR:path.join(dir,"jobs"),SPORT_VIGIL_FRAME_DIR:path.join(dir,"frames")});
 try{
  const match=(await(await workspace()).json()).state.matches[0];assert.ok(match.id);
  const form=new FormData();form.set("matchId",match.id);form.set("recordingConsent","true");form.set("file",new File([readFileSync(process.argv[2]!)],"test.mp4",{type:"video/mp4"}));
  const up=await upload(new Request("http://localhost/api/sport/upload",{method:"POST",body:form}));assert.equal(up.status,200);const video=(await up.json()).video;
  const queued=queueAnalysis(match.id,video.id);const runs=[];let job=getAnalysisJob(match.id,video.id)!;
  while(job.status==="QUEUED"){
   const run=spawnSync(process.execPath,["--import","tsx","sport-vigil/analysis-worker.ts","--once"],{env:process.env,encoding:"utf8",timeout:120000,maxBuffer:1024*1024});
   assert.equal(run.status,0,run.stderr);job=getAnalysisJob(match.id,video.id)!;runs.push({status:job.status,sampled:job.sampled});
   if(runs.length===1&&job.status==="QUEUED"){
    controlAnalysis(match.id,video.id,"pause");
    const paused=spawnSync(process.execPath,["--import","tsx","sport-vigil/analysis-worker.ts","--once"],{env:process.env,encoding:"utf8",timeout:120000});
    assert.equal(paused.status,0);assert.equal(getAnalysisJob(match.id,video.id)?.sampled,job.sampled);assert.equal(getAnalysisJob(match.id,video.id)?.status,"PAUSED");
    controlAnalysis(match.id,video.id,"resume");job=getAnalysisJob(match.id,video.id)!;
   }
   assert.ok(runs.length<40);assert.notEqual(job.status,"FAILED");
  }
  assert.equal(job.status,"COMPLETE");assert.equal(job.sampled,queued.total);const state=getSportState();assert.equal(state.videoSources.find(v=>v.id===video.id)?.analysisRunId,queued.id);
  console.log(JSON.stringify({status:"PASS",workerProcesses:runs.length,checkpoints:runs,completedSamples:job.sampled,personBoxes:job.result?.playerDetections,ballCandidates:job.result?.ballDetections,notes:"Independent fresh Node and Python worker process per batch; paused worker skipped; state reread from disk."},null,2));
 }finally{rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
