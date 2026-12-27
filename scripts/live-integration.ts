import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {NextRequest} from "next/server";
import {proxy} from "../src/proxy";
import {POST as login} from "../src/app/api/auth/login/route";
import {GET as raw_workspace,POST as raw_action} from "../src/app/api/sport/route";
import {POST as raw_resumePost,PUT as raw_resumePut} from "../src/app/api/sport/resumable-upload/route";
import {GET as raw_media} from "../src/app/api/sport/media/[id]/route";
import {POST as raw_analysis,GET as raw_analysisStatus} from "../src/app/api/sport/analysis/route";
import {runAnalysisBatch,controlAnalysis} from "../sport-vigil/analysis-jobs";
import {detectLocalSportFrame} from "../sport-vigil/adapters/local-detector";
import {closeWorkerTransport,requestStdio} from "../sport-vigil/adapters/worker-transport";
import {cropBox,embedCropsOnWorker,frameFile} from "../sport-vigil/adapters/reid-client";
import {getSportState} from "../sport-vigil/store";
import {sessionValue,SESSION_COOKIE} from "../src/lib/auth";
import {asOwner} from "./signed-routes";
process.env.VIGIL2_RESEARCH_REID="enabled"; // tests the research-only matching model, which the app leaves off
const workspace=asOwner(raw_workspace),action=asOwner(raw_action),resumePost=asOwner(raw_resumePost),resumePut=asOwner(raw_resumePut),media=asOwner(raw_media),analysis=asOwner(raw_analysis),analysisStatus=asOwner(raw_analysisStatus);
const origin="http://localhost:3000";
const json=(url:string,body:unknown)=>new Request(origin+url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
async function main(){
 const dir=mkdtempSync(path.join(tmpdir(),"vigil-live-integration-"));
 for(const [key,value] of Object.entries({SPORT_VIGIL_DATA_FILE:path.join(dir,"state.json"),SPORT_VIGIL_UPLOAD_DIR:path.join(dir,"uploads"),SPORT_VIGIL_JOB_DIR:path.join(dir,"jobs"),SPORT_VIGIL_FRAME_DIR:path.join(dir,"frames")}))process.env[key]=value;
 const started=Date.now(),checks:string[]=[],clips:unknown[]=[];
 try{
  assert.equal(proxy(new NextRequest(origin+"/api/sport")).status,401);
  assert.equal((await login(json("/api/auth/login",{token:"wrong"}))).status,401);
  assert.equal((await login(json("/api/auth/login",{token:process.env.VIGIL_OPERATOR_TOKEN}))).status,200);
  const cookie=`${SESSION_COOKIE}=${sessionValue()}`;
  assert.equal(proxy(new NextRequest(origin+"/api/sport",{headers:{cookie}})).status,200);
  assert.equal(proxy(new NextRequest(origin+"/api/sport",{method:"POST",headers:{cookie,origin:"https://invalid.example","sec-fetch-site":"cross-site"}})).status,403);
  checks.push("private authentication and cross-origin rejection");
  const work=await(await workspace()).json();assert.equal(work.state.players.length,0);
  const match=work.state.matches[0];assert.ok(match.id);assert.equal((await action(json("/api/sport",{action:"add_player",displayName:"Test athlete",jerseyNumber:10,position:"ST"}))).status,200);
  const route="/api/sport/resumable-upload";
  const files=process.argv.slice(2);assert.ok(files.length>=2);
  for(const [index,file] of files.entries()){
   const bytes=readFileSync(file),body={action:"begin",matchId:match.id,name:`recording-${index+1}.mp4`,size:bytes.length};
   assert.equal((await resumePost(json(route,body))).status,403);
   const start=await resumePost(json(route,{...body,recordingConsent:true}));assert.equal(start.status,201);
   const session=(await start.json()).session;
   assert.equal((await resumePost(json(route,{action:"finish",id:session.id}))).status,409);
   for(let i=0;i<session.chunks;i++){
    const part=bytes.subarray(i*session.chunkBytes,Math.min(bytes.length,(i+1)*session.chunkBytes));const digest=createHash("sha256").update(part).digest("hex");
    const put=(hash:string,partData:Uint8Array)=>resumePut(new Request(origin+route+`?id=${session.id}&index=${i}`,{method:"PUT",body:new Uint8Array(partData),headers:{"x-chunk-sha256":hash}}));
    assert.equal((await put("wrong",part)).status,409);assert.equal((await put(digest,part)).status,200);assert.equal((await put(digest,part)).status,200);
    const wrong=Buffer.from(part);wrong[0]^=1;
    assert.equal((await put(createHash("sha256").update(wrong).digest("hex"),wrong)).status,409);
   }
   const finish=()=>resumePost(json(route,{action:"finish",id:session.id}));
   const finished=await finish();assert.equal(finished.status,200);const videoId=(await finished.json()).session.videoId;assert.equal((await(await finish()).json()).session.videoId,videoId);
   const partial=await media(new Request(origin+"/api/sport/media/"+videoId,{headers:{range:"bytes=0-99"}}),{params:Promise.resolve({id:videoId})});
   assert.equal(partial.status,206);assert.deepEqual(Buffer.from(await partial.arrayBuffer()),bytes.subarray(0,100));
   assert.equal((await media(new Request(origin+"/api/sport/media/"+videoId,{headers:{range:"bytes=999999999999-"}}),{params:Promise.resolve({id:videoId})})).status,416);
   const q=()=>analysis(json("/api/sport/analysis",{action:"queue",matchId:match.id,videoSourceId:videoId,everySec:.5,trackingMode:process.env.SPORT_TEST_TRACKING_MODE??"conservative"}));
   const queued=await q();assert.equal(queued.status,202);const jobId=(await queued.json()).job.id;assert.equal((await(await q()).json()).job.id,jobId);
   let calls=0;const actual:typeof detectLocalSportFrame=async request=>{calls++;return detectLocalSportFrame(request);};
   const t=Date.now();const first=await runAnalysisBatch(videoId,actual,8);assert.equal(first?.sampled,Math.min(8,first?.total??0));assert.notEqual(first?.status,"FAILED");
   if(first?.status==="QUEUED"){
    controlAnalysis(match.id,videoId,"pause");closeWorkerTransport();
    assert.equal(await runAnalysisBatch(videoId,actual),undefined);
    controlAnalysis(match.id,videoId,"resume");
    // Genuine failed worker spawn while checkpoint exists; no partial publication or sample loss.
    const setting=process.env.VIGIL2_DETECTOR==="dfine"?"VIGIL2_DETECTOR_PYTHON":"SPORT_VIGIL_PYTHON";const original=process.env[setting];process.env[setting]="/does-not-exist/vigil-python";
    const failed=await runAnalysisBatch(videoId,detectLocalSportFrame,1);process.env[setting]=original;
    assert.equal(failed?.sampled,first.sampled);assert.equal(failed?.failures,1);
    assert.equal(getSportState().detections.filter(d=>d.videoSourceId===videoId).length,0);
   }
   let job:Awaited<ReturnType<typeof runAnalysisBatch>>=first;let iterations=0;
   while(job?.status==="QUEUED"&&iterations++<500){job=await runAnalysisBatch(videoId,actual,8);if(job?.failures)throw Error("Unexpected inference failure "+job.note);}
   assert.equal(job?.status,"COMPLETE");assert.equal(job?.sampled,job?.total);assert.equal(calls,job?.total);
   const status=await analysisStatus(new Request(origin+`/api/sport/analysis?${new URLSearchParams({matchId:match.id,videoSourceId:videoId})}`));
   assert.equal((await status.json()).job.status,"COMPLETE");
   const result=job!.result!;assert.ok(result.playerDetections>0);
   const state=getSportState(),detections=state.detections.filter(d=>d.videoSourceId===videoId);
   const crops:string[]=[];const sorted=[...detections].sort((a,b)=>(b.bbox[3]-b.bbox[1])-(a.bbox[3]-a.bbox[1]));
   for(const d of sorted.slice(0,4)){const frame=frameFile(state.videoSources.find(v=>v.id===videoId)!.storagePath!,d.tSec);if(frame){const c=await cropBox(frame,d.bbox);if(c)crops.push(c);}}
   assert.ok(crops.length>0);const appearance=await embedCropsOnWorker([...crops,"not-an-image"]);assert.equal(appearance.provider,"osnet");assert.equal(appearance.items.length,crops.length+1);
   assert.ok(appearance.items.slice(0,-1).every(i=>i.ok&&i.vector?.length===512&&i.vector.every(Number.isFinite)));assert.equal(appearance.items.at(-1)?.ok,false);
   const usable=appearance.items.filter(i=>i.quality==="usable"||i.quality==="strong").length;
   clips.push({clip:path.basename(file),bytes:bytes.length,chunks:session.chunks,elapsedSec:Math.round((Date.now()-t)/100)/10,samples:job?.sampled,detectorCalls:calls,persons:result.playerDetections,balls:result.ballDetections,tracks:result.tracks,appearanceCrops:crops.length,usableAppearanceCrops:usable,events:state.events.filter(e=>e.matchId===match.id).length});
   console.error("Completed clip",index+1,job?.sampled,"samples",result.playerDetections,"person boxes",result.ballDetections,"ball candidates");
  }
  const corrupt=Buffer.from("not a video");const bad=(await(await resumePost(json(route,{action:"begin",matchId:match.id,name:"bad.mp4",size:corrupt.length,recordingConsent:true}))).json()).session;
  assert.equal((await resumePut(new Request(origin+route+`?id=${bad.id}&index=0`,{method:"PUT",body:new Uint8Array(corrupt),headers:{"x-chunk-sha256":createHash("sha256").update(corrupt).digest("hex")}}))).status,200);
  assert.equal((await resumePost(json(route,{action:"finish",id:bad.id}))).status,409);
  checks.push("actual multi-chunk upload, consent, incomplete upload, checksum and conflict, idempotent publication, byte-exact playback and invalid range","actual queue, pause, transport outage, restart, exactly-once sampling and complete publication","fresh detector inference and OSNet crops including malformed crop rejection","corrupted video rejection");
  const snapshot=await(await workspace()).json();assert.ok(snapshot.state.videoSources.every((v:any)=>v.storagePath==="available"));assert.equal(snapshot.state.reidEmbeddings.length,0);
  checks.push("private snapshot hides filesystem paths and embeddings");
  console.log(JSON.stringify({status:"PASS",transport:"actual Python FastAPI in-process ASGI through subprocess JSON lines; no replay",elapsedSec:Math.round((Date.now()-started)/100)/10,checks,clips,limitations:"Direct Next handler calls, no HTTP listener or browser; not labeled accuracy validation."},null,2));
 }finally{closeWorkerTransport();rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
