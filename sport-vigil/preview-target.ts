import {randomUUID} from "node:crypto";
import {boxIou} from "./tracks";
import {sportClassOf,type RawSportBox} from "./perception";
import {isStdioWorker} from "./adapters/worker-transport";
import {detectLocalSportFrame} from "./adapters/local-detector";
import {getSportState} from "./store";
import type {DetectBoxesFn} from "./process";
type Box=[number,number,number,number];
export type PreviewDetection={id:string;kind:"PLAYER"|"BALL";bbox:Box;confidence:number};
export type PreviewTarget={status:"UNSELECTED"|"VISIBLE"|"UNCERTAIN"|"LOST";candidateId?:string;note:string};
type Receipt={matchId:string;created:number;detections:PreviewDetection[];target:PreviewTarget;playerId?:string};
const cache=new Map<string,Receipt>();const TTL=15_000, LIMIT=64;let busy=false;
function box(b:unknown):b is Box{return Array.isArray(b)&&b.length===4&&b.every(n=>typeof n==="number"&&Number.isFinite(n)&&n>=0&&n<=1)&&b[0]<b[2]&&b[1]<b[3];}
function prune(now:number){for(const [id,r] of cache)if(now-r.created>TTL)cache.delete(id);while(cache.size>=LIMIT)cache.delete(cache.keys().next().value!);}
/** Single bounded image request, no persistent media/biometric signature. */
export async function runPreview(input:{matchId:string;imageB64:string;previousPreviewId?:string},detect:DetectBoxesFn=detectLocalSportFrame){
  const now=Date.now();prune(now);
  const state=getSportState();if(!state.matches.some(m=>m.id===input.matchId))throw Error("Unknown match.");
  if(typeof input.imageB64!=="string"||input.imageB64.length>1_400_000||!/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(input.imageB64))throw Error("Preview needs a small JPEG or PNG frame.");
  if(detect===detectLocalSportFrame&&!isStdioWorker())throw Error("Private preview requires local model transport; no frame was sent.");
  if(busy)throw Error("Preview inference busy. Wait for the current frame.");busy=true;
  let detection:Awaited<ReturnType<DetectBoxesFn>>;try{detection=await detect({atSecond:0,imageB64:input.imageB64});}finally{busy=false;}
  if(!Array.isArray(detection))throw Error("Private preview inference unavailable; no boxes were created.");
  const detections:PreviewDetection[]=detection.flatMap((d:RawSportBox)=>{const kind=sportClassOf(d.className);if(!box(d.bbox)||!Number.isFinite(d.confidence)||d.confidence<.15||d.confidence>1||kind==="IGNORE"||kind==="REFEREE")return [];return [{id:randomUUID(),kind:kind==="BALL"?"BALL" as const:"PLAYER" as const,bbox:d.bbox,confidence:d.confidence}];}).slice(0,60);
  const selected=state.captureTargets.find(t=>t.matchId===input.matchId);const prev=input.previousPreviewId?cache.get(input.previousPreviewId):undefined;
  let target:PreviewTarget={status:"UNSELECTED",note:"Tap a detected person and explicitly confirm your target."};
  if(selected){
    target={status:"LOST",note:"Target needs visual confirmation on this sampled frame; never switch to the nearest player."};
    // A previously confirmed, recent observation can continue only with strong exclusive overlap. An uncertain/lost frame cannot inherit identity.
    if(prev?.matchId===input.matchId&&prev.playerId===selected.playerId&&prev.target.status==="VISIBLE"&&now-prev.created<=2200){
      const previous=prev.detections.find(d=>d.id===prev.target.candidateId&&d.kind==="PLAYER");
      if(previous){const ranked=detections.filter(d=>d.kind==="PLAYER").map(d=>({d,score:boxIou(previous.bbox,d.bbox)})).sort((a,b)=>b.score-a.score);const best=ranked[0],next=ranked[1];
        if(best&&best.score>=.55&&(!next||best.score-next.score>=.25)&&best.d.confidence>=.5)target={status:"VISIBLE",candidateId:best.d.id,note:"Recent overlapping detection; temporary track continuity, not identity proof."};
        else if(best&&best.score>=.15)target={status:"UNCERTAIN",candidateId:best.d.id,note:"Possible overlapping player. Explicitly re-confirm before following."};
      }
    }
  }
  const previewId=randomUUID(),created=Date.now();prune(created);cache.set(previewId,{matchId:input.matchId,created,detections,target,playerId:selected?.playerId});return {previewId,detections,target,expiresAt:new Date(created+TTL).toISOString()};
}
export function verifyPreviewSelection(input:{matchId:string;previewId:string;detectionId:string;previewBox:unknown}){
  const r=cache.get(input.previewId),d=r?.detections.find(d=>d.id===input.detectionId&&d.kind==="PLAYER");
  if(!r||r.matchId!==input.matchId||Date.now()-r.created>TTL||!d||!box(input.previewBox)||boxIou(d.bbox,input.previewBox)<.99)throw Error("Preview detection is stale or mismatched. Select a current detected player again.");
  return ()=>{r.playerId=getSportState().captureTargets.find(t=>t.matchId===input.matchId)?.playerId;r.target={status:"VISIBLE",candidateId:d.id,note:"Human-confirmed player on this sampled frame."};};
}
