import {test} from "node:test";
import assert from "node:assert/strict";
import {smartFrame,type NormalizedBox} from "./smart-frame";
const people=[{id:"a",trackId:"p1",tSec:10,bbox:[.1,.3,.2,.6] as NormalizedBox}];
const claims=[{trackId:"p1",playerId:"kid",identifiedByPerson:true,claim:"VERIFIED",startSec:5,endSec:15}];
const base={time:10,playerId:"kid",people,claims,balls:[]};
test("conservative framing includes confirmed player and observed ball",()=>{
 const b={id:"b",tSec:10,observed:true,predicted:false,bbox:[.4,.5,.41,.51] as NormalizedBox};
 const r=smartFrame({...base,balls:[b]});assert.equal(r.state,"PLAYER_AND_BALL");assert.ok(r.box[0]<=.1&&r.box[2]>=.41);assert.ok(r.box.every(x=>x>=0&&x<=1));
});
test("missing, conflicting, provisional or model-only identity returns full field",()=>{
 for(const input of [{...base,time:11},{...base,time:30},{...base,claims:[{...claims[0],identifiedByPerson:false}]},{...base,claims:[{...claims[0],claim:"POSSIBLE"}]},{...base,claims:[...claims,{...claims[0],playerId:"other"}]}])assert.equal(smartFrame(input).state,"FULL_FIELD");
});
test("predicted or ambiguous ball cannot direct framing",()=>{
 const b={id:"b",tSec:10,observed:true,predicted:true,bbox:[.4,.5,.41,.51] as NormalizedBox};assert.equal(smartFrame({...base,balls:[b]}).state,"PLAYER");
 assert.equal(smartFrame({...base,balls:[{...b,predicted:false},{...b,predicted:false,id:"c"}]}).state,"PLAYER");
});
