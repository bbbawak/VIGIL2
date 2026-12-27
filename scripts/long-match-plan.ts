import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {GET as raw_workspace} from "../src/app/api/sport/route";
import {POST as raw_upload} from "../src/app/api/sport/upload/route";
import {queueAnalysis,runAnalysisBatch,controlAnalysis,getAnalysisJob} from "../sport-vigil/analysis-jobs";
import {detectLocalSportFrame} from "../sport-vigil/adapters/local-detector";
import {closeWorkerTransport} from "../sport-vigil/adapters/worker-transport";
import {getSportState} from "../sport-vigil/store";
import {asOwner} from "./signed-routes";
const workspace=asOwner(raw_workspace),upload=asOwner(raw_upload);
async function main(){
 const dir=mkdtempSync(path.join(tmpdir(),"vigil-long-plan-"));
 Object.assign(process.env,{SPORT_VIGIL_DATA_FILE:path.join(dir,"state.json"),SPORT_VIGIL_UPLOAD_DIR:path.join(dir,"uploads"),SPORT_VIGIL_JOB_DIR:path.join(dir,"jobs")});
 try{
  const match=(await(await workspace()).json()).state.matches[0];const file=path.join(dir,"90min.mp4");
  execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","color=c=green:s=160x90:r=2","-t","5400","-c:v","libx264","-preset","ultrafast","-pix_fmt","yuv420p",file],{timeout:120000});
  const form=new FormData();form.set("matchId",match.id);form.set("recordingConsent","true");form.set("file",new File([readFileSync(file)],"90min-synthetic.mp4",{type:"video/mp4"}));
  const up=await upload(new Request("http://localhost/api/sport/upload",{method:"POST",body:form}));assert.equal(up.status,200);const video=(await up.json()).video;assert.equal(video.durationSec,5400);
  const queued=queueAnalysis(match.id,video.id,.5);assert.equal(queued.total,10800);
  const first=await runAnalysisBatch(video.id,detectLocalSportFrame,8);assert.equal(first?.sampled,8);assert.equal(first?.status,"QUEUED");controlAnalysis(match.id,video.id,"pause");closeWorkerTransport();assert.equal(getAnalysisJob(match.id,video.id)?.status,"PAUSED");
  controlAnalysis(match.id,video.id,"resume");const second=await runAnalysisBatch(video.id,detectLocalSportFrame,8);assert.equal(second?.sampled,16);assert.equal(second?.status,"QUEUED");assert.equal(getSportState().detections.length,0);
  controlAnalysis(match.id,video.id,"cancel");assert.equal(getAnalysisJob(match.id,video.id)?.status,"CANCELLED");
  console.log(JSON.stringify({status:"PASS",durationSec:5400,requestedSamples:10800,liveSamplesAnalyzed:16,coveragePublished:false,cancelled:true,notes:"90-minute low-resolution synthetic blank scene; validates plan and recovery, not full-match throughput or real soccer performance."},null,2));
 }finally{closeWorkerTransport();rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
