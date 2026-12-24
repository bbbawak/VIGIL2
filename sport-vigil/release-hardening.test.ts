import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,readdirSync,rmSync} from "node:fs";
import path from "node:path";
import {tmpdir} from "node:os";
import {it} from "node:test";
import {associatePlayerTracks,type FrameDetection} from "./tracks";
import {buildBallTrajectory,predictBallDuringGap} from "./ball";
import {writeSyntheticPitchClip} from "./decode";
import {seedAcademyRoster} from "./roster";
import {createMatch} from "./match";
import {saveMatchVideo} from "./uploads";
import {getSportState,resetSportStoreForTests} from "./store";
import {processMatchVideo} from "./process";
import {emptySportState} from "./types";
import {lockTargetFromCoach} from "./target-lock";
import {reidAppearanceSignal,cosineSimilarity} from "./reid";
import {appearanceConflict} from "./track-appearance";
const box=(frameIndex:number,bbox:FrameDetection['bbox']):FrameDetection=>({frameIndex,tSec:frameIndex*.5,bbox,confidence:.9,className:'person',role:'PLAYER'});
it('reverse competition retires a contested ID independent of detector order',()=>{
  const first=box(0,[0,0,20,40]); const a=box(1,[1,0,21,40]),b=box(1,[-1,0,19,40]);
  for(const order of [[a,b],[b,a]]) {
    const result=associatePlayerTracks([first,...order,box(2,[0,0,20,40])]);
    const initial=result.labeled[0]!.trackId;
    assert.ok(result.labeled.slice(1).every(x=>x.trackId!==initial));
    assert.equal(result.labeled.filter(x=>x.frameIndex===1&&x.association==='AMBIGUOUS').length,2);
  }
});
it('shirt discontinuity is only a veto and unusable embeddings are not evidence',()=>{
  assert.equal(appearanceConflict([0,0,1,0,0,0,0,0,0],[0,0,0,1,0,0,0,0,0]),true);
  assert.equal(appearanceConflict(undefined,[0,0,0,1,0,0,0,0,0]),false);
  assert.equal(reidAppearanceSignal(.99,'osnet','unusable').state,'NOT_COMPARABLE');
  assert.equal(cosineSimilarity([NaN,1],[1,1]),undefined);
});
it('simultaneous competing ball proposals remain unknown, including interpolation',()=>{
  const rows=[{tSec:0,bbox:[0,0,2,2] as [number,number,number,number],observed:true,predicted:false},{tSec:.1,bbox:[1,0,3,2] as [number,number,number,number],observed:true,predicted:false},{tSec:.1,bbox:[10,0,12,2] as [number,number,number,number],observed:true,predicted:false},{tSec:.2,bbox:[2,0,4,2] as [number,number,number,number],observed:true,predicted:false}];
  const trail=buildBallTrajectory(rows);
  assert.equal(trail[1]!.gap,true);assert.equal(predictBallDuringGap(trail,.1).xy,undefined);
});
it('real ffmpeg upload and decode; injected detection; failed rerun preserves evidence; cross-video lock rejected',async()=>{
  const dir=mkdtempSync(path.join(tmpdir(),'sport-release-'));
  process.env.SPORT_VIGIL_DATA_FILE=path.join(dir,'store.json');process.env.SPORT_VIGIL_UPLOAD_DIR=path.join(dir,'uploads');process.env.SPORT_VIGIL_FRAME_DIR=path.join(dir,'frames');
  try {
    resetSportStoreForTests(emptySportState());const seeded=seedAcademyRoster();
    const match=createMatch({organizationId:seeded.organization.id,name:'release test',teams:[{teamId:seeded.team.id,side:'HOME',kit:'TEAM_A'}]});
    const clip=path.join(dir,'fixture.mp4');assert.equal(writeSyntheticPitchClip(clip,2).ok,true);
    const video=saveMatchVideo({matchId:match.id,filename:'fixture.mp4',bytes:readFileSync(clip)});
    assert.throws(()=>saveMatchVideo({matchId:match.id,filename:'broken.mp4',bytes:Buffer.from('bad')}),/readable video/);
    assert.equal(readdirSync(process.env.SPORT_VIGIL_UPLOAD_DIR).length,1);
    const detect=async()=>[{className:'person',confidence:.9,bbox:[.1,.1,.2,.4] as [number,number,number,number],trackId:'untrusted',frameIndex:0}];
    const run=await processMatchVideo(match.id,video.id,detect,{everySec:.5,maxFrames:2});assert.equal(run.status,'PARTIAL_SAMPLE');assert.equal(run.sampled,2);
    const prior=getSportState().detections.map(x=>x.id);assert.equal(prior.length,2);assert.ok(getSportState().detections.every(x=>x.trackId?.startsWith(video.id+':')));
    const failed=await processMatchVideo(match.id,video.id,async()=>({unavailable:'offline'}),{everySec:.5,maxFrames:4});assert.equal(failed.status,'NOT_PUBLISHED');assert.deepEqual(getSportState().detections.map(x=>x.id),prior);
    const first=getSportState().detections[0]!;const player=seeded.players[0]!;
    assert.throws(()=>lockTargetFromCoach({matchId:match.id,videoSourceId:'wrong video',playerId:player.id,trackId:first.trackId!,detectionId:first.id,tSec:first.tSec}),/Lock the box/);
    lockTargetFromCoach({matchId:match.id,videoSourceId:video.id,playerId:player.id,trackId:first.trackId!,detectionId:first.id,tSec:first.tSec});
    assert.equal((await processMatchVideo(match.id,video.id,detect,{everySec:.5,maxFrames:4})).status,'NOT_PUBLISHED');assert.deepEqual(getSportState().detections.map(x=>x.id),prior);
  } finally {resetSportStoreForTests(emptySportState());delete process.env.SPORT_VIGIL_DATA_FILE;delete process.env.SPORT_VIGIL_UPLOAD_DIR;delete process.env.SPORT_VIGIL_FRAME_DIR;rmSync(dir,{recursive:true,force:true});}
});
