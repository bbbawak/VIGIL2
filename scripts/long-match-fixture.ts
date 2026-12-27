import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {GET as raw_workspace} from "../src/app/api/sport/route";
import {POST as raw_upload} from "../src/app/api/sport/upload/route";
import {queueAnalysis,runAnalysisBatch,controlAnalysis,getAnalysisJob} from "../sport-vigil/analysis-jobs";
import type {DetectBoxesFn} from "../sport-vigil/process";
import {closeWorkerTransport} from "../sport-vigil/adapters/worker-transport";
import {getSportState} from "../sport-vigil/store";
import {asOwner} from "./signed-routes";
const workspace=asOwner(raw_workspace),upload=asOwner(raw_upload);
let inferred=0;
const fixture:DetectBoxesFn=async ({atSecond})=>{inferred++;return atSecond<20?[{className:"person",confidence:.99,bbox:[.1,.2,.2,.6]},{className:"sports ball",confidence:.95,bbox:[.5,.5,.52,.53]}]:[];};
const frame=()=>"test-fixture-not-decoded";
async function finish(matchId:string,videoId:string){
 const before=getAnalysisJob(matchId,videoId);assert.equal(before?.sampled,16);const start=Date.now();let final;do{assert.ok(Date.now()-start<300000,"five-minute fixture processing budget");final=await runAnalysisBatch(videoId,fixture,32,frame);assert.ok(final&&["QUEUED","COMPLETE"].includes(final.status),JSON.stringify(final));}while(final.status!=="COMPLETE");assert.equal(inferred,2684);return {final,inferred,rss:process.memoryUsage().rss};
}
async function main(){
 if(process.argv[2]==="--resume-worker"){console.log(JSON.stringify(await finish(process.argv[3]!,process.argv[4]!)));return;}
 const dir=mkdtempSync(path.join(tmpdir(),"vigil-long-plan-"));
 Object.assign(process.env,{SPORT_VIGIL_DATA_FILE:path.join(dir,"state.json"),SPORT_VIGIL_UPLOAD_DIR:path.join(dir,"uploads"),SPORT_VIGIL_JOB_DIR:path.join(dir,"jobs")});
 try{
  const match=(await(await workspace()).json()).state.matches[0];const file=path.join(dir,"90min.mp4");
  execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","color=c=green:s=160x90:r=2","-t","5400","-c:v","libx264","-preset","ultrafast","-pix_fmt","yuv420p",file],{timeout:120000});
  const form=new FormData();form.set("matchId",match.id);form.set("recordingConsent","true");form.set("file",new File([readFileSync(file)],"90min-synthetic.mp4",{type:"video/mp4"}));
  const up=await upload(new Request("http://localhost/api/sport/upload",{method:"POST",body:form}));assert.equal(up.status,200);const video=(await up.json()).video;assert.equal(video.durationSec,5400);
  const queued=queueAnalysis(match.id,video.id,2);assert.equal(queued.total,2700);
  const start=Date.now();
  const first=await runAnalysisBatch(video.id,fixture,16,frame);assert.equal(first?.sampled,16);controlAnalysis(match.id,video.id,"pause");assert.equal(await runAnalysisBatch(video.id,fixture,32,frame),undefined);controlAnalysis(match.id,video.id,"resume");
  for(let i=0;i<3;i++)await runAnalysisBatch(video.id,async()=>({unavailable:"injected outage"}),1,frame);
  assert.equal(getAnalysisJob(match.id,video.id)?.status,"FAILED");assert.equal(getAnalysisJob(match.id,video.id)?.sampled,16);assert.equal(getSportState().detections.length,0);controlAnalysis(match.id,video.id,"resume");
  const child=JSON.parse(execFileSync(process.execPath,["--import","tsx",process.argv[1]!,"--resume-worker",match.id,video.id],{encoding:"utf8",timeout:310000}));const final=child.final;
  assert.equal(final.sampled,2700);assert.equal(inferred+child.inferred,2700);assert.equal(final.result?.playerDetections,10);assert.equal(final.result?.ballDetections,10);assert.equal(getSportState().videoSources[0]?.coverage?.complete,true);assert.equal(await runAnalysisBatch(video.id,fixture,32,frame),undefined);assert.equal(getSportState().events.length,0);
  console.log(JSON.stringify({status:"PASS",durationSec:5400,fixtureSamples:2700,fullSampleCoverage:true,paused:true,outageRetries:3,resumed:true,elapsedMs:Date.now()-start,separateWorkerProcess:true,workerRssBytes:child.rss,playerBoxes:10,ballBoxes:10,eventsFabricated:0,limitations:"Actual 90-minute upload, deterministic fixture bypasses decode/inference per sample; production job ledger, checkpoint and publication exercised. Not real soccer inference or GPU throughput."},null,2));
 }finally{closeWorkerTransport();rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
