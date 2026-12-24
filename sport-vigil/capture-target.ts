import {randomUUID} from "node:crypto";
import {getSportState,mutateSport} from "./store";
import {lockedAppearances} from "./player-game";
import {calibrationSupportsMeters,imageToPitch,PITCH_LENGTH_M,PITCH_WIDTH_M} from "./field";
import type {CaptureTarget,SportState,PlayerDetection} from "./types";

type Box=[number,number,number,number];
function validBox(b:unknown):b is Box {return Array.isArray(b)&&b.length===4&&b.every(n=>typeof n==="number"&&Number.isFinite(n)&&n>=0&&n<=1)&&b[0]<b[2]&&b[1]<b[3];}
export function setCaptureTarget(input:{matchId:string;playerId:string;teamId:string;jerseyNumber?:number;shirtColor:string;description?:string;previewBox:unknown;confirmed:boolean}):CaptureTarget {
  if(input.confirmed!==true||!validBox(input.previewBox))throw Error("Confirm the player box in the camera preview before recording.");
  const box=input.previewBox, color=input.shirtColor.trim(), description=input.description?.trim();
  if(!color||color.length>48||(description?.length??0)>200)throw Error("Enter a shirt color and optional short kit/equipment description.");
  if(input.jerseyNumber!==undefined&&(!Number.isInteger(input.jerseyNumber)||input.jerseyNumber<0||input.jerseyNumber>999))throw Error("Enter a valid jersey number or leave it unknown.");
  return mutateSport(state=>{
    const match=state.matches.find(m=>m.id===input.matchId);
    if(!match||!match.teams.some(t=>t.teamId===input.teamId))throw Error("Select a team in this match.");
    const roster=state.rosters.find(r=>r.playerId===input.playerId&&r.teamId===input.teamId&&r.active);
    if(!roster)throw Error("Select an active player on that team.");
    if(roster.jerseyNumber!==undefined&&input.jerseyNumber!==undefined&&roster.jerseyNumber!==input.jerseyNumber)throw Error("The jersey number differs from the selected roster player. Resolve the roster before recording.");
    const existing=state.captureTargets.find(t=>t.matchId===match.id);
    // Re-selecting before capture is allowed; a confirmed track belongs to a specific video and remains unchanged.
    const target:CaptureTarget={id:existing?.id??`capture-target:${randomUUID()}`,matchId:match.id,playerId:roster.playerId,teamId:roster.teamId,jerseyNumber:input.jerseyNumber??roster.jerseyNumber,shirtColor:color,description,previewBox:box,status:"HUMAN_SELECTED",selectedAt:new Date().toISOString()};
    state.captureTargets=state.captureTargets.filter(t=>t.matchId!==match.id).concat(target);
    return target;
  });
}
function round(n:number){return Math.round(n*1000)/1000;}
function foot(row:PlayerDetection):[number,number]{return [round((row.bbox[0]+row.bbox[2])/2),round(row.bbox[3])];}
export function targetAnalysisFrom(state:SportState,matchId:string,playerId:string){
  const match=state.matches.find(r=>r.id===matchId);if(!match||!state.rosters.some(r=>r.playerId===playerId&&r.active&&match.teams.some(t=>t.teamId===r.teamId)))throw Error("Player is not on the match roster.");
  const lock=state.targetLocks.find(r=>r.matchId===matchId&&r.playerId===playerId);
  const video=state.videoSources.find(r=>r.id===lock?.videoSourceId&&r.matchId===matchId);
  const target=video ? (video.captureTarget?.playerId===playerId?video.captureTarget:undefined) : state.captureTargets.find(r=>r.matchId===matchId&&r.playerId===playerId);
  const appearances=lockedAppearances(lock);
  const allRows=state.detections.filter(r=>r.matchId===matchId&&!!video&&r.videoSourceId===video.id);
  const byFrame=new Map<number,PlayerDetection[]>();
  for(const row of allRows){if(!row.trackId||row.visibility==="unusable"||!validBox(row.bbox)||!appearances.some(a=>a.trackId===row.trackId&&row.tSec>=a.startSec&&row.tSec<=a.endSec))continue;byFrame.set(row.frameIndex,[...(byFrame.get(row.frameIndex)??[]),row]);}
  // If recorded appearances overlap or two boxes have the same frame identity, withhold both.
  const observed=[...byFrame.values()].filter(r=>r.length===1).map(r=>r[0]!).sort((a,b)=>a.tSec-b.tSec);
  const calibration=state.calibrations.find(c=>c.matchId===matchId&&c.videoSourceId===video?.id&&calibrationSupportsMeters(c));
  // One fixed camera calibration cannot be used for a moving/broadcast camera.
  const calibrated=video?.cameraKind==="FIXED_TACTICAL"?calibration:undefined;
  const ballFrames=new Map<number,typeof state.ballDetections>();
  for(const b of state.ballDetections){if(b.matchId!==matchId||b.videoSourceId!==video?.id||!b.observed||b.predicted||!validBox(b.bbox))continue;ballFrames.set(b.frameIndex,[...(ballFrames.get(b.frameIndex)??[]),b]);}
  const sampleRows=observed.map(r=>{
    const pos=foot(r), pitch=calibrated?imageToPitch(calibrated,pos[0],pos[1]):undefined;const meters=pitch&&pitch.every(Number.isFinite)&&pitch[0]>=0&&pitch[0]<=PITCH_LENGTH_M&&pitch[1]>=0&&pitch[1]<=PITCH_WIDTH_M?pitch.map(round):undefined;
    const balls=ballFrames.get(r.frameIndex)??[];const b=balls.length===1&&balls[0]?.tSec===r.tSec&&((balls[0]?.confidence??0)>=.5)?balls[0]:undefined;
    const ball=b?.bbox;const center=ball?[(ball[0]+ball[2])/2,(ball[1]+ball[3])/2]:undefined;
    const separation=center?round(Math.hypot(pos[0]-center[0]!,pos[1]-center[1]!)):undefined;
    return {detectionId:r.id,tSec:r.tSec,trackId:r.trackId,imageFoot:pos,pitchMeters:meters,ballDetectionId:b?.id,imageBallSeparation:separation};
  });
  const matchedBall=sampleRows.filter(r=>r.ballDetectionId);const positions=sampleRows.filter(r=>r.pitchMeters!==undefined);
  const notes=["Capture target is human-selected; it does not automatically establish identity on the recording. Confirm the player on the analyzed footage.","Only confirmed single-body observations are included. Missing/ambiguous intervals stay unknown; re-entry must be reviewed.","Image position and ball separation are normalized screen measurements; they are not tactical positions, physical distance, control, or possession."];
  const samples=video?.coverage?.sampled??null;const n=observed.length;
  const coaching=[{kind:"REVIEW_COVERAGE",message:n?`Review the ${n} confirmed observations at the listed timestamps; gaps may hide important actions.`:"Confirm a player track on the recording before coaching analysis.",evidenceIds:sampleRows.slice(0,8).map(r=>r.detectionId)}];
  if(!matchedBall.length)coaching.push({kind:"CAMERA_FRAMING",message:"No single reliable ball observation coincided with the confirmed target. For the next recording, keep the target and ball inside a wider frame.",evidenceIds:sampleRows.slice(0,8).map(r=>r.detectionId)});
  return {matchId,playerId,target,videoSourceId:video?.id,coverage:{observedFrames:n,sampledFrames:samples,observedSampleFraction:samples&&n<=samples?round(n/samples):null,completeVideoSampling:video?.coverage?.complete??false,unconfirmedAppearanceCount:(lock?.appearances??[]).filter(a=>a.state!=="LOCKED"&&a.coachDecision!=="CONFIRMED").length,ambiguousFrames:[...byFrame.values()].filter(r=>r.length>1).length},visibleObservations:sampleRows,ballProximity:{pairedFrames:matchedBall.length,unpairedFrames:n-matchedBall.length,possession:"UNKNOWN" as const,note:"No autonomous possession inference: ball proximity is not control."},position:{pitchSupported:positions.length>0,pitchSampleCount:positions.length,note:positions.length?"Only calibrated fixed-camera samples.":"No calibrated position measurement; image coordinates only."},coaching,notes};
}
export function targetAnalysis(matchId:string,playerId:string){return targetAnalysisFrom(getSportState(),matchId,playerId);}
