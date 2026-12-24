import assert from "node:assert/strict";
import {test} from "node:test";
import {associatePlayerTracks,type FrameDetection} from "./tracks";
const row=(frameIndex:number,bbox:FrameDetection["bbox"]):FrameDetection=>({frameIndex,tSec:frameIndex*.25,bbox,confidence:.9,className:"person",role:"PLAYER"});
test("experimental camera motion corrects bounded translation but never on missing steps, excessive shift or competing bodies",()=>{
 const first=row(0,[.1,.1,.13,.2]),second=row(1,[.15,.1,.18,.2]);const input=[first,second];
 assert.notEqual(associatePlayerTracks(input).labeled[0]?.trackId,associatePlayerTracks(input).labeled[1]?.trackId);
 const steps=new Map<number,[number,number]>([[1,[.05,0]]]);const good=associatePlayerTracks(input,{cameraSteps:steps});assert.equal(good.labeled[0]?.trackId,good.labeled[1]?.trackId);
 const missing=associatePlayerTracks(input,{cameraSteps:new Map()});assert.notEqual(missing.labeled[0]?.trackId,missing.labeled[1]?.trackId);
 const excessive=associatePlayerTracks(input,{cameraSteps:new Map([[1,[.2,0]]])});assert.notEqual(excessive.labeled[0]?.trackId,excessive.labeled[1]?.trackId);
 const contested=associatePlayerTracks([first,second,row(1,[.15,.1,.18,.2])],{cameraSteps:steps});assert.equal(contested.ambiguousCount,2);assert.equal(new Set(contested.labeled.map(r=>r.trackId)).size,3);
});
