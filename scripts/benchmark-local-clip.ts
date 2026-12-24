import {readFileSync,statSync} from 'node:fs';
import {scoreBenchmark,type BenchmarkInput,type Frame} from '../sport-vigil/benchmark';
import {extractJobFrame,probeVideo} from '../sport-vigil/decode';
import {detectLocalFrameAtResolution} from '../sport-vigil/adapters/local-detector';
import {closeWorkerTransport} from '../sport-vigil/adapters/worker-transport';
import {mapDetectorFrame} from '../sport-vigil/perception';
import {associatePlayerTracks,type FrameDetection} from '../sport-vigil/tracks';
async function main(){
 const [clip,labels,flag,mode,resolution]=process.argv.slice(2);if(!clip||!labels||flag!=='--local-authorized-labels')throw Error('Use only a local authorized clip and independent labels; explicit --local-authorized-labels required.');
 if(!statSync(clip).isFile()||!statSync(labels).isFile()||statSync(labels).size>8*1024*1024)throw Error('Invalid local inputs');
 const truth:BenchmarkInput=JSON.parse(readFileSync(labels,'utf8'));scoreBenchmark(truth,{frames:[],events:[]});if(!truth.frames.length||truth.frames.length>600)throw Error('Select 1–600 independently labeled frames per run');
 process.env.SPORT_VIGIL_DETECTOR_TRANSPORT='stdio';delete process.env.SPORT_VIGIL_ALLOW_REMOTE_WORKER;
 const imgsz=resolution===undefined?640:resolution==="--imgsz-1280"?1280:undefined;if(!imgsz)throw Error("Unknown resolution option");
 const duration=probeVideo(clip).durationSec;if(!duration||truth.frames.some(f=>f.t>=duration))throw Error('Label timestamps outside verified video duration');
 const frames:Frame[]=[];const rows:FrameDetection[]=[];const started=Date.now();const times=new Set(truth.frames.map(f=>f.t));if(mode){const step=mode==="--full-half-second"?.5:mode==="--full-quarter-second"?.25:undefined;if(!step)throw Error("Unknown sampling mode");for(let t=0;t<duration-.05;t+=step){times.add(t);if(times.size>600)throw Error("Full-clip sampling limited to 600 frames");}}const ordered=[...times].sort((a,b)=>a-b).map(t=>({t}));
 for(const [index,f] of ordered.entries()){if(Date.now()-started>600000)throw Error('Local benchmark exceeded ten minutes');const image=extractJobFrame(clip,f.t);if(!image)throw Error('Cannot decode a labeled frame');const result=await detectLocalFrameAtResolution({imageB64:image,atSecond:f.t},imgsz);if(!Array.isArray(result))throw Error('Inference unavailable; partial score withheld');const mapped=mapDetectorFrame({tSec:f.t,frameIndex:index,boxes:result});rows.push(...mapped.players.map(p=>({...p,frameIndex:index})));frames.push({t:f.t,players:[],balls:mapped.balls.map((b,i)=>({id:`ball-${i}`,box:b.bbox!}))});}
 const run=(motionAware:boolean)=>{const associated=associatePlayerTracks(rows,{motionAware});const predictions=frames.map(f=>({...f,players:[] as Frame["players"]}));for(const row of associated.labeled)predictions[row.frameIndex]!.players.push({id:row.trackId!,box:row.bbox});return {trackFragments:new Set(associated.labeled.map(r=>r.trackId)).size,ambiguousCount:associated.ambiguousCount,report:scoreBenchmark(truth,{frames:predictions,events:[]})};};const baseline=run(false);const motionReview=run(true);
 console.log(JSON.stringify({scope:'local labeled-frame inference; no uploads; nonbiometric track IDs',elapsedMs:Date.now()-started,imgsz,inferredFrames:frames.length,detectedPersonBoxes:rows.length,detectedBallBoxes:frames.reduce((n,f)=>n+f.balls.length,0),baseline,motionReview,report:baseline.report,eventInference:'not implemented; event labels are scored as missed; do not infer event accuracy beyond no predictions'},null,2));
}
main().catch(()=>{console.error('Local benchmark failed; no private file names or frame data emitted.');process.exitCode=1;}).finally(closeWorkerTransport);
