import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {localBallReview} from "../sport-vigil/local-review";
import type {BallDetection} from "../sport-vigil/types";
const file=process.argv[2];const data=JSON.parse(readFileSync(file!,"utf8")) as {rows:Array<{clip:string;samples:Array<{t:number;results:Record<string,{balls:Array<{bbox:[number,number,number,number];confidence:number}>}>}>}>};
const result=data.rows.map(row=>{
 const balls:BallDetection[]=row.samples.flatMap(s=>s.results["1280"]!.balls.map((b,i)=>({id:`demo-${s.t}-${i}`,matchId:"m",videoSourceId:"v",frameIndex:Math.round(s.t*10),tSec:s.t,bbox:b.bbox,confidence:b.confidence,observed:true,predicted:false})));
 const [width,height]=row.clip.includes("barcelona")?[640,480]:[1280,720];
 const clips=localBallReview({matchId:"m",videoSourceId:"v",duration:15,width,height,everySec:.5,balls});
 assert.ok(clips.every(m=>m.origin==="LOCAL_PERCEPTION"&&m.note.includes("Unverified")));
 return {clip:row.clip,candidates:balls.length,reviewClips:clips.length};
});
console.log(JSON.stringify({status:"PASS",result,notes:"Replay of the previously recorded high-resolution model candidate boxes, not a fresh model call or verified event recognition."},null,2));
