import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {GET as raw_workspace,POST as raw_action} from "../src/app/api/sport/route";
import {POST as raw_upload} from "../src/app/api/sport/upload/route";
import {queueAnalysis,runAnalysisBatch} from "../sport-vigil/analysis-jobs";
import {detectLocalSportFrame} from "../sport-vigil/adapters/local-detector";
import {closeWorkerTransport} from "../sport-vigil/adapters/worker-transport";
import {getSportState} from "../sport-vigil/store";
import {asOwner} from "./signed-routes";
process.env.VIGIL2_RESEARCH_REID="enabled"; // tests the research-only matching model, which the app leaves off
const workspace=asOwner(raw_workspace),action=asOwner(raw_action),upload=asOwner(raw_upload);
const act=(body:unknown)=>action(new Request("http://localhost/api/sport",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}));
async function main(){
 const dir=mkdtempSync(path.join(tmpdir(),"vigil-identity-"));
 Object.assign(process.env,{SPORT_VIGIL_DATA_FILE:path.join(dir,"state.json"),SPORT_VIGIL_UPLOAD_DIR:path.join(dir,"uploads"),SPORT_VIGIL_JOB_DIR:path.join(dir,"jobs"),SPORT_VIGIL_FRAME_DIR:path.join(dir,"frames")});
 try{
  const match=(await(await workspace()).json()).state.matches[0];assert.ok(match.id);
  for(let i=1;i<=2;i++)assert.equal((await act({action:"add_player",displayName:"Test roster member "+i,jerseyNumber:i,position:"ST"})).status,200);
  const [player,second]=getSportState().players;
  const form=new FormData();form.set("matchId",match.id);form.set("recordingConsent","true");form.set("file",new File([readFileSync(process.argv[2]!)],"authorized-development.mp4",{type:"video/mp4"}));
  const up=await upload(new Request("http://localhost/api/sport/upload",{method:"POST",body:form}));assert.equal(up.status,200);const video=(await up.json()).video;
  queueAnalysis(match.id,video.id);let job=await runAnalysisBatch(video.id,detectLocalSportFrame,8);while(job?.status==="QUEUED")job=await runAnalysisBatch(video.id,detectLocalSportFrame,8);assert.equal(job?.status,"COMPLETE");
  const state=getSportState(),ds=state.detections.filter(d=>d.videoSourceId===video.id&&d.trackId&&d.role!=="REFEREE");
  const chosen=[...ds].sort((a,b)=>(b.bbox[3]-b.bbox[1])-(a.bbox[3]-a.bbox[1]))[0];assert.ok(chosen);
  const lock={action:"lock_target",matchId:match.id,playerId:player.id,videoSourceId:video.id,trackId:chosen.trackId,detectionId:chosen.id,tSec:chosen.tSec};
  assert.equal((await act({...lock,videoSourceId:"wrong-video"})).status,400);
  assert.equal((await act({...lock,trackId:"wrong-track"})).status,400);
  const locked=await act(lock);assert.equal(locked.status,200);assert.equal((await act({...lock,playerId:second.id})).status,400);
  const target=getSportState().targetLocks[0];assert.ok(target.appearances[0].anchor);
  const before=Date.now();const rediscover=await act({action:"rediscover",lockId:target.id});assert.equal(rediscover.status,200);const result=(await rediscover.json()).result;assert.equal(result.provider,"osnet");assert.equal(result.locked,0);
  const final=getSportState();assert.ok(final.reidEmbeddings.length>0);assert.ok(final.targetLocks[0].appearances.filter(a=>a.state==="LOCKED").every(a=>a.anchor||a.coachDecision==="CONFIRMED"));
  const snapshot=await(await workspace()).json();assert.equal(snapshot.state.reidEmbeddings.length,0);
  console.log(JSON.stringify({status:"PASS",samples:job.sampled,model:"OSNet",elapsedRediscoverySec:Math.round((Date.now()-before)/100)/10,appearanceEmbeddings:final.reidEmbeddings.length,recoveryWindows:result.windows,automaticLocks:result.locked,provisionalMatches:result.provisional,finalState:result.state,reviewOnlyHints:final.targetLocks[0].reviewHints?.length??0,checks:["human tap anchor","wrong video rejected","wrong track rejected","duplicate player ownership rejected","real OSNet rediscovery performed","no appearance-only automatic identity lock","embeddings omitted from snapshot"],limitations:"Pseudonymous test roster and historical adult match footage; no claim of ground-truth identity or automatic child identification."},null,2));
 }finally{closeWorkerTransport();rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
