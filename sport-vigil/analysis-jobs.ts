import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { atomicJson, withLocalFileLock } from "./atomic-files";
import { probeVideo, sampleTimes } from "./decode";
import { closeFrameReader, readFrame } from "./frame-reader";
import { closePixelFollower, settlePeople, watchPeople, type SampleMoves } from "./pixel-follower";
import { mapDetectorFrame, type RawSportBox } from "./perception";
import { processMatchVideo, type DetectBoxesFn, type ProcessMatchResult } from "./process";
import { familyPath } from "./family";
import { getSportState, sportDataFile } from "./store";

export type TrackingMode="conservative"|"motion-review";
export type JobState = "QUEUED" | "RUNNING" | "PAUSED" | "FAILED" | "CANCELLED" | "COMPLETE";
export type JobView = { id:string; matchId:string; videoSourceId:string; status:JobState; sampled:number; total:number; everySec:number; trackingMode?:TrackingMode; failures:number; updatedAt:string; note?:string; result?:ProcessMatchResult };
type Job = JobView & { source:string; fingerprint:string; duration:number; baselineRunId?:string; totalBoxes?:number; lease?:{token:string;until:number}; publishing?:boolean };
const LEASE_MS=120_000;
const MAX_FRAMES=28_800; // Four hours at 2Hz, bounded local-pilot workload.
const MAX_BOXES=150;
const MAX_TOTAL_BOXES=600_000; // 90 minutes at 2Hz with 50 people in every sample
function root(){return familyPath("jobs",()=>process.env.SPORT_VIGIL_JOB_DIR?.trim()||path.join(path.dirname(sportDataFile()),"sport-analysis-jobs"));}
/** Stops and removes any analysis of a recording that is being deleted. */
export function forgetAnalysis(videoId:string){const file=jobPath(videoId);if(existsSync(path.dirname(file)))withLocalFileLock(file,()=>rmSync(path.dirname(file),{recursive:true,force:true}));}
function key(video:string){return createHash("sha256").update(video).digest("hex");}
function jobPath(video:string){return path.join(root(), key(video),"job.json");}
function checkpointPath(job:Job,index:number){return path.join(root(),key(job.videoSourceId),job.id,`${index}.json`);}
function movesPath(job:Job,index:number){return path.join(path.dirname(checkpointPath(job,index)),`${index}.moves.json`);}
const peopleIn=(boxes:RawSportBox[])=>boxes.filter(x=>x.className!=="sports ball").map(x=>x.bbox as [number,number,number,number]);
function load(file:string):Job|undefined{if(!existsSync(file))return undefined;return JSON.parse(readFileSync(file,"utf8"));}
function view(job:Job):JobView{const{source,fingerprint,duration,baselineRunId,totalBoxes,lease,publishing,...safe}=job;return safe;}
function currentSource(matchId:string,videoId:string){const video=getSportState().videoSources.find(row=>row.matchId===matchId&&row.id===videoId);if(!video?.storagePath)throw new Error("Match video not found");return video;}
function fingerprint(source:string){const s=statSync(source);if(!s.isFile())throw new Error("Invalid video");return `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}`;}
function write(file:string,job:Job){job.updatedAt=new Date().toISOString();atomicJson(file,job);}
export function getAnalysisJob(matchId:string,videoId:string):JobView|undefined{currentSource(matchId,videoId);const job=load(jobPath(videoId));return job&&job.matchId===matchId?view(job):undefined;}
export function queueAnalysis(matchId:string,videoId:string,everySec=.5,trackingMode:TrackingMode="conservative"):JobView{
  if(trackingMode!=="conservative"&&trackingMode!=="motion-review")throw new Error("Invalid tracking mode.");
  if(![.25,.5,1,2].includes(everySec))throw new Error("Choose a sampling interval of 0.25–2 seconds.");
  const video=currentSource(matchId,videoId);const file=jobPath(videoId);
  return withLocalFileLock(file,()=>{
    const previous=load(file);
    if(previous && previous.status!=="CANCELLED")return view(previous);
    if(getSportState().targetLocks.some(x=>x.videoSourceId===videoId))throw new Error("Review existing player identifications before reanalysis.");
    const source=video.storagePath!;const duration=probeVideo(source).durationSec;
    if(!duration)throw new Error("Video duration is unavailable; remux or upload a supported video.");
    if(everySec===.25&&duration>300)throw new Error("Dense review is limited to five-minute segments until full-match performance is verified.");
    const total=Math.ceil(duration/everySec-1e-9);
    if(total<1||total>MAX_FRAMES)throw new Error("Video exceeds the local analysis capacity. Split the recording into segments.");
    const job:Job={id:randomUUID(),matchId,videoSourceId:videoId,status:"QUEUED",sampled:0,total,everySec,trackingMode,source,fingerprint:fingerprint(source),duration,baselineRunId:video.analysisRunId,totalBoxes:0,failures:0,updatedAt:new Date().toISOString()};
    write(file,job);return view(job);
  });
}
export function controlAnalysis(matchId:string,videoId:string,action:"pause"|"resume"|"cancel"):JobView{
  currentSource(matchId,videoId);const file=jobPath(videoId);
  return withLocalFileLock(file,()=>{const job=load(file);if(!job||job.matchId!==matchId)throw new Error("No analysis job");
    if(job.publishing&&job.status==="RUNNING")throw new Error("Analysis is publishing; please wait.");
    if(action==="pause"&&["QUEUED","RUNNING"].includes(job.status)){job.status="PAUSED";delete job.lease;}
    if(action==="resume"&&["PAUSED","FAILED"].includes(job.status)){job.status="QUEUED";job.failures=0;delete job.lease;delete job.note;delete job.publishing;}
    if(action==="cancel"&&!["COMPLETE","CANCELLED"].includes(job.status)){job.status="CANCELLED";delete job.lease;rmSync(path.dirname(checkpointPath(job,0)),{recursive:true,force:true});}
    write(file,job);return view(job);
  });
}
function safeBoxes(boxes:RawSportBox[]):RawSportBox[]{
  if(boxes.length>MAX_BOXES)throw new Error("Detector produced too many candidates");
  // Keep only geometry that the domain accepts; no provider-generated IDs or metadata.
  if(boxes.some(x=>!x||typeof x.className!=="string"||!Array.isArray(x.bbox)||x.bbox.length!==4||x.bbox.some(n=>!Number.isFinite(n))||!Number.isFinite(x.confidence)))throw new Error("Invalid detector response; checkpoint not published.");
  const filtered=boxes;
  const mapped=mapDetectorFrame({tSec:0,frameIndex:0,boxes:filtered});
  return [...mapped.players.map(x=>({bbox:x.bbox,confidence:x.confidence,className:x.className})),...mapped.balls.map(x=>({bbox:x.bbox!,confidence:x.confidence!,className:"sports ball"}))];
}
export async function runAnalysisBatch(videoSourceId:string,detect:DetectBoxesFn,batchSize=8,extract?:(source:string,atSecond:number)=>string|undefined):Promise<JobView|undefined>{
  if(!Number.isInteger(batchSize)||batchSize<1||batchSize>32)throw new Error("Invalid batch size");
  const file=jobPath(videoSourceId);const token=randomUUID();
  const job=withLocalFileLock(file,()=>{const row=load(file);if(!row||!(["QUEUED","RUNNING"].includes(row.status))||row.lease&&row.lease.until>Date.now())return undefined;
    row.status="RUNNING";delete row.publishing;row.lease={token,until:Date.now()+LEASE_MS};write(file,row);return row;
  });
  if(!job)return undefined;
  const update=(fn:(row:Job)=>void)=>withLocalFileLock(file,()=>{const row=load(file);if(!row||row.id!==job.id||row.lease?.token!==token||row.status!=="RUNNING")return undefined;fn(row);write(file,row);return row;});
  const release=(note:string,blocked=false)=>update(row=>{row.failures++;row.note=note;row.status=blocked||row.failures>=3?"FAILED":"QUEUED";delete row.lease;delete row.publishing;});
  try{
    const source=currentSource(job.matchId,job.videoSourceId).storagePath!;
    if(source!==job.source||fingerprint(source)!==job.fingerprint)throw new Error("Video changed; restart with the original recording.");
    const times=sampleTimes(job.duration,job.everySec,job.total);
    if(times.length!==job.total)throw new Error("Invalid sampling plan");
    let cursor=job.sampled;
    for(let count=0;count<batchSize&&cursor<job.total;count++,cursor++){
      const t=times[cursor]!;const checkpoint=checkpointPath(job,cursor);
      let boxes:RawSportBox[];
      if(existsSync(checkpoint))boxes=JSON.parse(readFileSync(checkpoint,"utf8"));
      else{
        const imageB64=extract?extract(source,t):await readFrame(source,job.fingerprint,cursor,job.everySec);if(!imageB64)throw new Error(`Cannot decode sample ${cursor+1}; retry or replace the video.`);
        const output=await detect({atSecond:t,imageB64,videoPath:source});
        if(!Array.isArray(output)){
          // Configuration errors will not improve with retries. Preserve all prior checkpoints.
          const failed=release(output.configurationBlocked?output.unavailable+" Checkpoint retained.":"Detector temporarily unavailable; checkpoint retained.",output.configurationBlocked===true);
          return failed?view(failed):getAnalysisJob(job.matchId,videoSourceId);
        }
        boxes=safeBoxes(output);
      }
      const next=update(row=>{if(fingerprint(source)!==job.fingerprint)throw new Error("Video changed during analysis");if((row.totalBoxes??0)+boxes.length>MAX_TOTAL_BOXES)throw new Error("Local analysis capacity exceeded; use shorter segments.");atomicJson(checkpoint,boxes);row.totalBoxes=(row.totalBoxes??0)+boxes.length;row.sampled=cursor+1;row.failures=0;row.lease={token,until:Date.now()+LEASE_MS};});
      if(!next)return getAnalysisJob(job.matchId,videoSourceId);
      // Beside the detector: watch how these people moved since the last sample. Extra evidence only.
      if(!extract&&job.trackingMode!=="motion-review"&&job.everySec<=.5)watchPeople({source,version:job.fingerprint,step:job.everySec,index:cursor,boxes:peopleIn(boxes),
        earlier:cursor>0?peopleIn(JSON.parse(readFileSync(checkpointPath(job,cursor-1),"utf8"))):undefined,
        save:(index,moves)=>{if(existsSync(checkpointPath(job,index)))atomicJson(movesPath(job,index),moves);}});
    }
    await settlePeople(cursor===job.total?0:batchSize);
    if(cursor===job.total){
      closeFrameReader();closePixelFollower();
      // Final publication is guarded by the job lock. Pause/cancel must win before publication or observe COMPLETE.
      return await withLocalFileLock(file,()=>{
        const row=load(file);if(!row||row.id!==job.id||row.lease?.token!==token||row.status!=="RUNNING")return Promise.resolve(row?view(row):undefined);
        if(fingerprint(source)!==job.fingerprint)throw new Error("Video changed during finalization");
        // Publication cannot be paused/cancelled once this flag is written. If the
        // process crashes, a new lease replays the same run id idempotently.
        row.publishing=true;write(file,row);
        const moves=new Map<number,SampleMoves>();for(let i=0;i<times.length;i++)if(existsSync(movesPath(job,i)))moves.set(i,JSON.parse(readFileSync(movesPath(job,i),"utf8")));
        const frames=new Map<number,RawSportBox[]>();for(let i=0;i<times.length;i++)frames.set(Math.round(times[i]!*100),JSON.parse(readFileSync(checkpointPath(job,i),"utf8")));
        return processMatchVideo(job.matchId,job.videoSourceId,async()=>({unavailable:"unexpected inference"}),{everySec:job.everySec,maxFrames:job.total,trackingMode:job.trackingMode,precomputed:{runId:job.id,frames,moves,expectedSource:source,expectedRunId:job.baselineRunId}}).then(result=>{
          const final=update(r=>{r.result=result;r.status=result.status==="COMPLETE_SAMPLE"?"COMPLETE":"FAILED";r.note=result.notes.join(" ");delete r.lease;delete r.publishing;});
          if(final?.status==="COMPLETE")rmSync(path.dirname(checkpointPath(job,0)),{recursive:true,force:true});
          return final?view(final):getAnalysisJob(job.matchId,videoSourceId);
        });
      });
    }
    const pending=update(row=>{row.status="QUEUED";delete row.lease;});return pending?view(pending):getAnalysisJob(job.matchId,videoSourceId);
  }catch(error){const failed=release(error instanceof Error?error.message:"Analysis batch failed");return failed?view(failed):getAnalysisJob(job.matchId,videoSourceId);}
}
export function queuedVideos():string[]{if(!existsSync(root()))return[];return readdirSync(root(),{withFileTypes:true}).filter(e=>e.isDirectory()).flatMap(e=>{const row=load(path.join(root(),e.name,"job.json"));return row&&["QUEUED","RUNNING"].includes(row.status)&&(!row.lease||row.lease.until<=Date.now())?[row.videoSourceId]:[];});}
