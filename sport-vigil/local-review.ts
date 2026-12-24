import {randomUUID} from "node:crypto";
import type {BallDetection,SportMoment} from "./types";
/** Detector output is not verified ball presence. Only propose review clips when
 * a short, uninterrupted, unambiguous moving cluster of plausible boxes exists.
 * Image motion is NOT field motion, possession, pass, shot, goal or identity. */
export function localBallReview(input:{matchId:string;videoSourceId:string;duration:number;width?:number;height?:number;everySec:number;balls:BallDetection[]}):SportMoment[]{
 const {matchId,videoSourceId,duration,width,height,everySec}=input;
 if(!width||!height||!Number.isFinite(duration)||duration<=0||everySec>.5)return [];
 const groups=new Map<number,BallDetection[]>();for(const row of input.balls){
  if(row.matchId!==matchId||row.videoSourceId!==videoSourceId||!row.observed||row.predicted||!row.bbox||!Number.isFinite(row.tSec)||row.tSec<0||row.tSec>duration)continue;
  const b=row.bbox;if(b.some(n=>!Number.isFinite(n)||n<0||n>1)||b[0]>=b[2]||b[1]>=b[3])continue;
  const list=groups.get(row.tSec)??[];list.push(row);groups.set(row.tSec,list);
 }
 type Point={t:number;x:number;y:number};
 const points:Point[][]=[];let current:Point[]=[];
 const flush=()=>{if(current.length>=3)points.push(current);current=[];};
 for(const [t,rows] of [...groups].sort((a,b)=>a[0]-b[0])){
  // Multiple candidates at the same sample are uncertain even when only one
  // passes shape validation. Do not choose a ball by confidence alone.
  if(rows.length!==1){flush();continue;}
  const row=rows[0]!,b=row.bbox!;
  const w=(b[2]-b[0])*width,h=(b[3]-b[1])*height,ratio=w/h;
  if(!Number.isFinite(row.confidence)||row.confidence!<.25||w<3||h<3||w>Math.min(width,height)*.07||h>Math.min(width,height)*.07||ratio<.65||ratio>1.6){flush();continue;}
  const p={t,x:(b[0]+b[2])/2,y:(b[1]+b[3])/2};const prev=current.at(-1);
  if(prev){const delta=t-prev.t;const displacement=Math.hypot(p.x-prev.x,p.y-prev.y);if(delta>everySec+0.011||delta<=0||displacement>.28*delta/.5)flush();}
  current.push(p);
 }
 flush();
 const moments:SportMoment[]=[];
 for(const row of points){
  const first=row[0]!,last=row.at(-1)!;if(last.t-first.t<everySec*2-.01)continue;
  // Reject stationary field marks. Pan/zoom can still mimic movement, so this
  // remains a review suggestion rather than a confirmed observation or event.
  let maxDistance=0;for(const p of row)maxDistance=Math.max(maxDistance,Math.hypot(p.x-first.x,p.y-first.y));
  if(maxDistance<.018)continue;
  const startSec=Math.max(0,first.t-1),endSec=Math.min(duration,last.t+1);
  if(endSec<=startSec)continue;
  moments.push({id:`moment:${randomUUID()}`,matchId,videoSourceId,label:"Possible ball activity",query:"Local detector motion review",startSec,endSec,origin:"LOCAL_PERCEPTION",note:"Review the video. Unverified detector candidates, not an event, possession, player identity or measured field motion."});
  if(moments.length>=100)break;
 }
 return moments;
}
