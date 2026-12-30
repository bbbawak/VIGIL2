import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import path from "node:path";
import {tmpdir} from "node:os";
import {after,it} from "node:test";
import {closeFrameReader} from "./frame-reader";
import {controlAnalysis,getAnalysisJob,queueAnalysis,queuedVideos,runAnalysisBatch} from "./analysis-jobs";
import {extractJobFrame,writeSyntheticPitchClip} from "./decode";
import {seedAcademyRoster} from "./roster";
import {createMatch} from "./match";
import {saveMatchVideo} from "./uploads";
import {getSportState,mutateSport,resetSportStoreForTests} from "./store";
import {emptySportState} from "./types";
import type {DetectBoxesFn} from "./process";
after(closeFrameReader);
const detect:DetectBoxesFn=async()=>[{className:'person',confidence:.9,bbox:[.1,.1,.2,.4],trackId:'not-trustworthy'}];
const frame=()=>"data:image/jpeg;base64,stub";
async function fixture(f:(x:{dir:string;matchId:string;videoId:string;source:string})=>Promise<void>){
 const dir=mkdtempSync(path.join(tmpdir(),'sport-jobs-'));process.env.SPORT_VIGIL_DATA_FILE=path.join(dir,'store.json');process.env.SPORT_VIGIL_UPLOAD_DIR=path.join(dir,'uploads');process.env.SPORT_VIGIL_JOB_DIR=path.join(dir,'jobs');
 try{resetSportStoreForTests(emptySportState());const seeded=seedAcademyRoster();const match=createMatch({organizationId:seeded.organization.id,name:'Durable analysis',teams:[]});const clip=path.join(dir,'fixture.mp4');assert.equal(writeSyntheticPitchClip(clip,3).ok,true);const video=saveMatchVideo({matchId:match.id,filename:'fixture.mp4',bytes:readFileSync(clip)});await f({dir,matchId:match.id,videoId:video.id,source:video.storagePath!});}
 finally{delete process.env.SPORT_VIGIL_DATA_FILE;delete process.env.SPORT_VIGIL_UPLOAD_DIR;delete process.env.SPORT_VIGIL_JOB_DIR;rmSync(dir,{recursive:true,force:true});}
}
it('queues once, resumes checkpoints across batches, publishes complete coverage exactly once',async()=>fixture(async({matchId,videoId})=>{
 const first=queueAnalysis(matchId,videoId,.5);assert.equal(first.total,6);assert.equal(queueAnalysis(matchId,videoId,.5).id,first.id);assert.deepEqual(queuedVideos(),[videoId]);
 const one=await runAnalysisBatch(videoId,detect,2);assert.equal(one?.sampled,2);assert.equal(one?.status,'QUEUED');assert.equal(getSportState().detections.length,0);
 assert.equal(controlAnalysis(matchId,videoId,'pause').status,'PAUSED');assert.equal(await runAnalysisBatch(videoId,detect),undefined);controlAnalysis(matchId,videoId,'resume');
 const two=await runAnalysisBatch(videoId,detect,2);assert.equal(two?.sampled,4);assert.equal(getAnalysisJob(matchId,videoId)?.sampled,4);
 const final=await runAnalysisBatch(videoId,detect,2);assert.equal(final?.status,'COMPLETE');assert.equal(final?.result?.sampled,6);assert.equal(getSportState().detections.length,6);assert.equal(getSportState().tracks.length,1);
 assert.equal(await runAnalysisBatch(videoId,detect),undefined);assert.equal(getSportState().videoSources[0]?.analysisRunId,first.id);assert.equal(getSportState().videoSources[0]?.coverage?.complete,true);
}));
it('outage retries are bounded and resume retains prior checkpoint',async()=>fixture(async({matchId,videoId})=>{
 queueAnalysis(matchId,videoId);await runAnalysisBatch(videoId,detect,1,frame);
 for(let i=0;i<3;i++)await runAnalysisBatch(videoId,async()=>({unavailable:'offline'}),1,frame);
 assert.equal(getAnalysisJob(matchId,videoId)?.status,'FAILED');assert.equal(getAnalysisJob(matchId,videoId)?.sampled,1);assert.equal(getSportState().detections.length,0);
 controlAnalysis(matchId,videoId,'resume');const job=await runAnalysisBatch(videoId,detect,8,frame);assert.equal(job?.status,'COMPLETE');assert.equal(getSportState().detections.length,6);
}));
it('cancel and simultaneous workers cannot publish stale inference',async()=>fixture(async({matchId,videoId})=>{
 queueAnalysis(matchId,videoId);let release!:()=>void;const waiting=new Promise<void>(r=>{release=r;});let entered!:()=>void;const ready=new Promise<void>(r=>{entered=r;});
 const running=runAnalysisBatch(videoId,async()=>{entered();await waiting;return detect({atSecond:0});},2,frame);await ready;
 assert.equal(await runAnalysisBatch(videoId,detect,2,frame),undefined);controlAnalysis(matchId,videoId,'cancel');release();await running;assert.equal(getAnalysisJob(matchId,videoId)?.status,'CANCELLED');assert.equal(getSportState().detections.length,0);
}));
it('replaced source fails closed, corrupted store is not overwritten, failed mutation rolls back',async()=>fixture(async({matchId,videoId,source,dir})=>{
 queueAnalysis(matchId,videoId);writeFileSync(source,Buffer.from('changed'));await runAnalysisBatch(videoId,detect,1,frame);assert.equal(getAnalysisJob(matchId,videoId)?.sampled,0);
 assert.throws(()=>mutateSport(state=>{state.players=[];throw new Error('rollback');}),/rollback/);assert.ok(getSportState().players.length>0);
 const store=path.join(dir,'store.json');writeFileSync(store,'not JSON');assert.throws(()=>mutateSport(()=>0),/unreadable/);assert.equal(readFileSync(store,'utf8'),'not JSON');
}));

it('dense quarter-second review publishes complete isolated samples without changing standard default',async()=>fixture(async({matchId,videoId})=>{
 const job=queueAnalysis(matchId,videoId,.25);assert.equal(job.total,12);assert.equal(job.everySec,.25);
 const part=await runAnalysisBatch(videoId,detect,8,frame);assert.equal(part?.sampled,8);assert.equal(getSportState().detections.length,0);
 const complete=await runAnalysisBatch(videoId,detect,8,frame);assert.equal(complete?.status,'COMPLETE');assert.equal(getSportState().videoSources[0]?.coverage?.everySec,.25);assert.equal(getSportState().detections.length,12);
}));

it('the detector gets every picture once, in order, with its own time and the same bytes as before',async()=>fixture(async({matchId,videoId,source})=>{
 const job=queueAnalysis(matchId,videoId,.25);const seen:{t:number;same:boolean}[]=[];
 const checking:DetectBoxesFn=async({atSecond,imageB64})=>{seen.push({t:atSecond,same:imageB64===extractJobFrame(source,atSecond)});return detect({atSecond});};
 let now=await runAnalysisBatch(videoId,checking,5);controlAnalysis(matchId,videoId,'pause');controlAnalysis(matchId,videoId,'resume');
 // An outage throws away the picture that was read; the retry has to get the same one again.
 now=await runAnalysisBatch(videoId,async()=>({unavailable:'offline'}),1);assert.equal(now?.sampled,5);
 while(now?.status==='QUEUED')now=await runAnalysisBatch(videoId,checking,3);
 assert.equal(now?.status,'COMPLETE');assert.deepEqual(seen.map(x=>x.t),Array.from({length:job.total},(_,i)=>i*.25));assert.ok(seen.every(x=>x.same));
 assert.deepEqual(getSportState().detections.map(x=>x.tSec),seen.map(x=>x.t));
}));

it('a permanent detector configuration problem stops immediately and preserves checkpoints',async()=>fixture(async({matchId,videoId})=>{
 queueAnalysis(matchId,videoId);await runAnalysisBatch(videoId,detect,1,frame);
 const blocked=await runAnalysisBatch(videoId,async()=>({unavailable:"Missing ball model.",configurationBlocked:true}),1,frame);
 assert.equal(blocked?.status,"FAILED");assert.equal(blocked?.sampled,1);assert.equal(blocked?.failures,1);assert.match(blocked?.note??"",/Missing ball model.*Checkpoint retained/);
 assert.equal(getSportState().detections.length,0);
 controlAnalysis(matchId,videoId,"resume");
 assert.equal((await runAnalysisBatch(videoId,detect,8,frame))?.status,"COMPLETE");
}));
