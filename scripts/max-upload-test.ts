import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync,readFileSync,rmSync,statfsSync,statSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {GET as raw_workspace} from "../src/app/api/sport/route";
import {POST as raw_route,PUT as raw_put,GET as raw_status} from "../src/app/api/sport/resumable-upload/route";
import {GET as raw_media} from "../src/app/api/sport/media/[id]/route";
import {writeSyntheticPitchClip} from "../sport-vigil/decode";
import {getSportState} from "../sport-vigil/store";
import {CHUNK_BYTES,MAX_RESUMABLE_BYTES} from "../sport-vigil/resumable-upload";
import {asOwner} from "./signed-routes";
const workspace=asOwner(raw_workspace),route=asOwner(raw_route),put=asOwner(raw_put),status=asOwner(raw_status),media=asOwner(raw_media);
const digest=(b:Buffer)=>createHash("sha256").update(b).digest("hex");
const base="http://localhost/api/sport/resumable-upload";
const post=(body:unknown)=>route(new Request(base,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}));
async function main(){
 const dir=mkdtempSync(path.join(tmpdir(),"vigil-max-upload-"));
 const fs=statfsSync(dir);if(fs.bavail*fs.bsize<12*1024**3){rmSync(dir,{recursive:true,force:true});throw Error("Need 12 GiB temporary free space for this explicit boundary test");}
 Object.assign(process.env,{SPORT_VIGIL_DATA_FILE:path.join(dir,"state.json"),SPORT_VIGIL_UPLOAD_DIR:path.join(dir,"uploads"),SPORT_VIGIL_JOB_DIR:path.join(dir,"jobs")});
 const start=Date.now();
 try{
  const snapshot=await(await workspace()).json();const matchId=snapshot.state.matches[0].id;
  const original=path.join(dir,"tiny.mp4");assert.equal(writeSyntheticPitchClip(original,3).ok,true);
  const clip=readFileSync(original);
  assert.ok(clip.length+8<CHUNK_BYTES);
  const first=Buffer.alloc(CHUNK_BYTES);clip.copy(first);first.writeUInt32BE(MAX_RESUMABLE_BYTES-clip.length,clip.length);first.write("free",clip.length+4);
  const zero=Buffer.alloc(CHUNK_BYTES),hashZero=digest(zero),hashFirst=digest(first);
  const begin={action:"begin",matchId,name:"boundary.mp4",recordingConsent:true};
  assert.equal((await post({...begin,size:MAX_RESUMABLE_BYTES+1})).status,409);
  const opened=await post({...begin,size:MAX_RESUMABLE_BYTES});assert.equal(opened.status,201);const session=(await opened.json()).session;assert.equal(session.chunks,512);
  const upload=async (index:number)=>{const body=index===0?first:zero;const hash=index===0?hashFirst:hashZero;return put(new Request(base+`?id=${session.id}&index=${index}`,{method:"PUT",headers:{"x-chunk-sha256":hash},body:new Uint8Array(body)}));};
  for(let i=0;i<session.chunks;i++){
   const response=await upload(i);assert.equal(response.status,200,(await response.json()).error);
   if(i===255){const checkpoint=await(await status(new Request(base+"?id="+session.id))).json();assert.equal(checkpoint.session.received.length,256);assert.equal((await post({action:"finish",id:session.id})).status,409);assert.equal((await upload(255)).status,200);console.error("Halfway: 2 GiB persisted, incomplete finish refused, duplicate accepted.");}
   if((i+1)%64===0)console.error("Chunks persisted:",i+1);
  }
  const finished=await post({action:"finish",id:session.id});assert.equal(finished.status,200);const done=(await finished.json()).session;assert.equal(done.status,"COMPLETE");
  const video=getSportState().videoSources.find(v=>v.id===done.videoId)!;assert.equal(statSync(video.storagePath!).size,MAX_RESUMABLE_BYTES);
  const result=await media(new Request("http://localhost/api/sport/media/"+video.id,{headers:{range:"bytes=0-99"}}),{params:Promise.resolve({id:video.id})});assert.equal(result.status,206);assert.deepEqual(Buffer.from(await result.arrayBuffer()),clip.subarray(0,100));
  const tail=await media(new Request("http://localhost/api/sport/media/"+video.id,{headers:{range:`bytes=${MAX_RESUMABLE_BYTES-64}-`}}),{params:Promise.resolve({id:video.id})});assert.equal(tail.status,206);assert.deepEqual(Buffer.from(await tail.arrayBuffer()),Buffer.alloc(64));
  assert.equal((await(await post({action:"finish",id:session.id})).json()).session.videoId,video.id);
  console.log(JSON.stringify({status:"PASS",bytes:MAX_RESUMABLE_BYTES,chunks:session.chunks,clipDurationSec:video.durationSec,wallTimeSec:Math.round((Date.now()-start)/100)/10,checks:["above-boundary rejection","actual 512 chunks persisted and checksummed","midpoint checkpoint and duplicate","incomplete finalization rejection","4 GiB assembled and ffprobe registered","exact byte-range reads at start and end","idempotent finish"],fixture:"Synthetic three-second video padded with valid MP4 free atom, not 4 GiB of continuous camera footage. Direct server route calls."},null,2));
 }finally{rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
