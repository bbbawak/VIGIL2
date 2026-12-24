import assert from "node:assert/strict";
import {it} from "node:test";
import {localBallReview} from "./local-review";
import type {BallDetection} from "./types";
const b=(t:number,x:number,y=.6,opts:Partial<BallDetection>={}):BallDetection=>({id:"b"+t,matchId:"m",videoSourceId:"v",frameIndex:t*10,tSec:t,bbox:[x,y,x+.01,y+.018],confidence:.6,observed:true,predicted:false,...opts});
const run=(balls:BallDetection[])=>localBallReview({matchId:"m",videoSourceId:"v",duration:5,width:1280,height:720,everySec:.5,balls});
it("moving plausible observations create review-only clip, not event",()=>{const r=run([b(0,.3),b(.5,.33),b(1,.36)]);assert.equal(r.length,1);assert.equal(r[0].origin,"LOCAL_PERCEPTION");assert.match(r[0].note,/Unverified/);assert.equal(r[0].startSec,0);});
it("static marks, distorted shapes, ambiguous frames, gaps, other sources, predicted and low confidence never create clips",()=>{
 assert.equal(run([b(0,.3),b(.5,.3),b(1,.3)]).length,0);
 assert.equal(run([b(0,.3),b(.5,.33,.6,{bbox:[.33,.6,.38,.603]}),b(1,.36)]).length,0);
 assert.equal(run([b(0,.3),b(.5,.33),b(.5,.6),b(1,.36)]).length,0);
 assert.equal(run([b(0,.3),b(1,.33),b(1.5,.36)]).length,0);
 assert.equal(run([b(0,.3),b(.5,.33,.6,{videoSourceId:"other"}),b(1,.36)]).length,0);
 assert.equal(run([b(0,.3),b(.5,.33,.6,{predicted:true}),b(1,.36)]).length,0);
 assert.equal(run([b(0,.3),b(.5,.33,.6,{confidence:.1}),b(1,.36)]).length,0);
});
