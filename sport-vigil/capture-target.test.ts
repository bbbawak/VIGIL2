import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {test} from "node:test";
import {setCaptureTarget,targetAnalysis,targetAnalysisFrom} from "./capture-target";
import {runPreview,verifyPreviewSelection} from "./preview-target";
import {getSportState,resetSportStoreForTests,mutateSport} from "./store";
import {createOrganization,createTeam,createPlayer,addRosterEntry} from "./roster";
import {createMatch,attachVideoSource} from "./match";
import {lockTargetFromCoach} from "./target-lock";
import type {PlayerDetection} from "./types";
const bbox:[number,number,number,number]=[.3,.3,.4,.6];
const imageB64="data:image/jpeg;base64,AAAA";
test("target-first intent, verified preview, loss and explicit reacquisition, isolated analysis evidence",async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),"vigil-capture-target-"));process.env.SPORT_VIGIL_DATA_FILE=path.join(dir,"state.json");
 try{
  resetSportStoreForTests();const org=createOrganization("Fixture");const team=createTeam(org.id,"Team");const p=createPlayer({organizationId:org.id,displayName:"Selected",jerseyNumber:7});addRosterEntry({teamId:team.id,playerId:p.id});const match=createMatch({organizationId:org.id,name:"Test",teams:[{teamId:team.id,side:"HOME",kit:"TEAM_A"}]});
  const selection={matchId:match.id,teamId:team.id,playerId:p.id,jerseyNumber:7,shirtColor:"red",description:"white socks",previewBox:bbox,confirmed:true};
  assert.throws(()=>setCaptureTarget({...selection,confirmed:false}),/Confirm/);assert.throws(()=>setCaptureTarget({...selection,jerseyNumber:8}),/differs/);assert.throws(()=>setCaptureTarget({...selection,previewBox:[1,0,0,1]}),/Confirm/);
  const rows=[{className:"person",confidence:.95,bbox},{className:"sports ball",confidence:.8,bbox:[.34,.60,.36,.62] as typeof bbox}];
  const a=await runPreview({matchId:match.id,imageB64},async()=>rows);assert.equal(a.target.status,"UNSELECTED");assert.equal(a.detections.length,2);const player=a.detections.find(x=>x.kind==="PLAYER")!;const ball=a.detections.find(x=>x.kind==="BALL")!;
  assert.throws(()=>verifyPreviewSelection({matchId:match.id,previewId:a.previewId,detectionId:ball.id,previewBox:ball.bbox}),/stale/);assert.throws(()=>verifyPreviewSelection({matchId:"other",previewId:a.previewId,detectionId:player.id,previewBox:bbox}),/stale/);
  const confirm=verifyPreviewSelection({matchId:match.id,previewId:a.previewId,detectionId:player.id,previewBox:bbox});setCaptureTarget(selection);confirm();assert.equal(getSportState().captureTargets[0]?.jerseyNumber,7);assert.equal(targetAnalysis(match.id,p.id).coverage.observedFrames,0);
  const b=await runPreview({matchId:match.id,imageB64,previousPreviewId:a.previewId},async()=>rows);assert.equal(b.target.status,"VISIBLE");
  const c=await runPreview({matchId:match.id,imageB64,previousPreviewId:b.previewId},async()=>[]);assert.equal(c.target.status,"LOST");
  const d=await runPreview({matchId:match.id,imageB64,previousPreviewId:c.previewId},async()=>rows);assert.equal(d.target.status,"LOST"); // no silent switch after re-entry
  const confirmAgain=verifyPreviewSelection({matchId:match.id,previewId:d.previewId,detectionId:d.detections[0]!.id,previewBox:bbox});setCaptureTarget(selection);confirmAgain();
  const e=await runPreview({matchId:match.id,imageB64,previousPreviewId:d.previewId},async()=>[...rows,rows[0]!]);assert.equal(e.target.status,"UNCERTAIN");
  await assert.rejects(runPreview({matchId:match.id,imageB64},async()=>({unavailable:"offline"})),/unavailable/);
  const video=attachVideoSource({matchId:match.id,label:"Test video",cameraKind:"MOVING_TACTICAL",durationSec:3});
  const det=(id:string,trackId:string,tSec:number):PlayerDetection=>({id,trackId,matchId:match.id,videoSourceId:video.id,tSec,frameIndex:tSec*10,bbox,confidence:.9,className:"person",role:"PLAYER",visibility:"usable"});
  mutateSport(s=>{s.detections.push(det("a","t1",0),det("b","t1",.5),det("other","t2",1));s.videoSources[0]!.coverage={sampled:6,sampledThroughSec:2.5,everySec:.5,complete:true};s.ballDetections.push({id:"ball",matchId:match.id,videoSourceId:video.id,tSec:.5,frameIndex:5,bbox:[.34,.60,.36,.62],confidence:.9,observed:true,predicted:false});});
  lockTargetFromCoach({matchId:match.id,videoSourceId:video.id,playerId:p.id,detectionId:"a",trackId:"t1",tSec:0});
  const report=targetAnalysis(match.id,p.id);assert.equal(report.coverage.observedFrames,2);assert.equal(report.coverage.observedSampleFraction,.333);assert.equal(report.ballProximity.pairedFrames,1);assert.equal(report.ballProximity.possession,"UNKNOWN");assert.equal(report.position.pitchSupported,false);assert.deepEqual(report.visibleObservations.map(x=>x.detectionId),["a","b"]);
  const state=structuredClone(getSportState());state.ballDetections.push({...state.ballDetections[0]!,id:"ball2"});assert.equal(targetAnalysisFrom(state,match.id,p.id).ballProximity.pairedFrames,0);state.detections.push(det("duplicate","t1",.5));assert.equal(targetAnalysisFrom(state,match.id,p.id).coverage.ambiguousFrames,1);
 }finally{delete process.env.SPORT_VIGIL_DATA_FILE;rmSync(dir,{recursive:true,force:true});}
});
