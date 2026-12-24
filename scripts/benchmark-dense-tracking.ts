import {readFileSync} from "node:fs";
import {probeVideo,extractJobFrame} from "../sport-vigil/decode";
import {detectLocalSportFrame} from "../sport-vigil/adapters/local-detector";
import {closeWorkerTransport} from "../sport-vigil/adapters/worker-transport";
import {mapDetectorFrame} from "../sport-vigil/perception";
import {associatePlayerTracks,boxIou,type FrameDetection} from "../sport-vigil/tracks";
import type {PlayerDetection} from "../sport-vigil/types";
type Segment={trackId:string;fromSec:number;toSec:number};
type GT={videoSourceId:string;sameSegments:Segment[];crossFragmentSame:{a:Segment;b:Segment}[]};
async function main(){
 const [clip,base,labelsFile]=process.argv.slice(2);
 const gt:GT=JSON.parse(readFileSync(labelsFile!,"utf8"));const frozen=(JSON.parse(readFileSync(base!,"utf8")) as {detections:PlayerDetection[]}).detections.filter(d=>d.videoSourceId===gt.videoSourceId);
 const labels=new Map<string,string>();const segment=(s:Segment)=>frozen.filter(d=>d.trackId===s.trackId&&d.tSec>=s.fromSec&&d.tSec<=s.toSec);
 gt.sameSegments.forEach((s,i)=>segment(s).forEach(d=>labels.set(d.id,String(i))));
 gt.crossFragmentSame.forEach(pair=>{const a=segment(pair.a)[0];if(a)segment(pair.b).forEach(d=>labels.set(d.id,labels.get(a.id)!));});
 const duration=probeVideo(clip!).durationSec!;const rows:FrameDetection[]=[];
 const started=Date.now();
 try{for(let i=0;i*.25<duration;i++){
  const t=i*.25;const imageB64=extractJobFrame(clip!,t);const boxes=await detectLocalSportFrame({imageB64,atSecond:t});if(!Array.isArray(boxes))throw Error("fresh inference failed");
  const mapped=mapDetectorFrame({tSec:t,frameIndex:i,boxes});rows.push(...mapped.players.map(x=>({...x,frameIndex:i,role:x.role})));
 }
 const matched=new Map<number,string>();const available=new Set<string>();
 // One-to-one frame-local pairing only; no identity inference from overlapping boxes.
 for(let i=0;i<rows.length;i++){
  const row=rows[i]!;if(row.frameIndex%2)continue;
  const candidates=frozen.filter(d=>d.tSec===row.tSec&&labels.has(d.id)).map(d=>({id:d.id,iou:boxIou(d.bbox,row.bbox)})).filter(d=>d.iou>=.5).sort((a,b)=>b.iou-a.iou);
  if(!candidates.length||candidates[1]&&candidates[0]!.iou-candidates[1].iou<.1||available.has(candidates[0]!.id))continue;
  matched.set(i,labels.get(candidates[0]!.id)!);available.add(candidates[0]!.id);
 }
 const compare=(step:number,motionAware:boolean)=>{
  const indexed=rows.flatMap((row,i)=>row.frameIndex%step===0?[{row,i}]:[]);
  const result=associatePlayerTracks(indexed.map(x=>x.row),{motionAware});const sampleLabels=indexed.map((x,k)=>({label:matched.get(x.i),track:result.labeled[k]!.trackId,t:x.row.tSec})).filter(x=>x.label!==undefined);
  let positive=0,retained=0,negative=0,falseMerge=0;for(let i=0;i<sampleLabels.length;i++)for(let j=i+1;j<sampleLabels.length;j++){
   const a=sampleLabels[i]!,b=sampleLabels[j]!;if(a.label===b.label){positive++;if(a.track===b.track)retained++;}else{negative++;if(a.track===b.track)falseMerge++;}
  }
  return {intervalSec:step*.25,motionAware,observations:indexed.length,tracks:new Set(result.labeled.map(x=>x.trackId)).size,labeled:sampleLabels.length,positivePairs:positive,retainedPairs:retained,negativePairs:negative,falseMerges:falseMerge,ambiguous:result.ambiguousCount};
 };
 console.log(JSON.stringify({clip:"utrecht-corner.mp4",duration,samples:Math.ceil(duration/.25),elapsedSec:(Date.now()-started)/1000,eligibleLabels:labels.size,matched:matched.size,results:[compare(2,false),compare(1,false),compare(2,true),compare(1,true)],limitations:"Fresh detector replay on adult historical development footage, labels matched by box IoU. Partial labels only, not independent holdout or child identity."},null,2));
 }finally{closeWorkerTransport();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
