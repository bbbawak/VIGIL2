/** Test the actual uploader and missing-detector behavior against a supplied local
 * video. Uses throwaway private state, no external service, no real model calls.
 * Run after npm run build: node scripts/upload-readiness-smoke.mjs /path/to/match.mp4 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, openSync, readSync, closeSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes, createHash } from "node:crypto";
import net from "node:net";

if (!process.argv[2]) throw Error("Provide a local, authorized test recording.");
const input=path.resolve(process.argv[2]), size=statSync(input).size;
const root=mkdtempSync(path.join(tmpdir(),"vigil-upload-readiness-"));
const port=await new Promise((resolve,reject)=>{
  const s=net.createServer();s.once("error",reject);s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>resolve(p));});
});
const base="http://127.0.0.1:"+port, token=randomBytes(32).toString("hex");
const env={...process.env, SPORT_VIGIL_PRIVATE_PILOT:"enabled", SPORT_VIGIL_PUBLIC_RELEASE:"disabled",
 SPORT_VIGIL_EXTERNAL_ANALYSIS:"disabled", VIGIL2_ASTRA_VIDEO:"disabled", VIGIL_OPERATOR_TOKEN:token,
 SPORT_VIGIL_DATA_FILE:path.join(root,"state.json"), SPORT_VIGIL_UPLOAD_DIR:path.join(root,"uploads"),
 SPORT_VIGIL_JOB_DIR:path.join(root,"jobs"), SPORT_VIGIL_FRAME_DIR:path.join(root,"frames")};
for(const key of ["SPORT_VIGIL_PUBLIC_ORIGIN","SPORT_VIGIL_PYTHON","VIGIL2_DETECTOR_DIR","OPENAI_API_KEY"]) delete env[key];
const server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:"ignore"});
let cookie="",fd;
const req=(p,method="GET",body,headers={},auth=true)=>fetch(base+p,{method,headers:{...(auth&&cookie?{cookie}:{}),
 ...(body!==undefined&&!(body instanceof Buffer)?{"content-type":"application/json"}:{}),...headers},
 ...(body!==undefined?{body:body instanceof Buffer?body:JSON.stringify(body)}:{})});
try {
 for(let i=0;i<100;i++){try{if((await req("/login")).ok)break;}catch{}if(i===99)throw Error("Server did not start");await new Promise(r=>setTimeout(r,200));}
 const login=await req("/api/auth/login","POST",{token});assert.equal(login.status,200);cookie=login.headers.get("set-cookie").split(";")[0];
 const created=await req("/api/sport","POST",{action:"create_match",name:"Upload/readiness test"});assert.equal(created.status,200);
 const match=(await created.json()).state.matches.find(m=>m.name==="Upload/readiness test");
 const upload="/api/sport/resumable-upload",payload={action:"begin",matchId:match.id,name:path.basename(input),size};
 assert.equal((await req(upload,"POST",payload)).status,403);
 const begin=await req(upload,"POST",{...payload,recordingConsent:true});assert.equal(begin.status,201);
 const session=(await begin.json()).session;assert.equal((await req(upload,"POST",{action:"finish",id:session.id})).status,409);
 const original=createHash("sha256");fd=openSync(input,"r");let offset=0;
 for(let i=0;i<session.chunks;i++){
  const bytes=Buffer.alloc(Math.min(session.chunkBytes,size-offset));assert.equal(readSync(fd,bytes,0,bytes.length,offset),bytes.length);
  original.update(bytes);const uploaded=await req(upload+"?id="+session.id+"&index="+i,"PUT",bytes,
    {"content-type":"application/octet-stream","x-chunk-sha256":createHash("sha256").update(bytes).digest("hex")});
  assert.equal(uploaded.status,200);offset+=bytes.length;
 }
 const finish=()=>req(upload,"POST",{action:"finish",id:session.id});
 const completed=await finish();assert.equal(completed.status,200);const id=(await completed.json()).session.videoId;
 assert.equal((await(await finish()).json()).session.videoId,id);
 const media="/api/sport/media/"+id;assert.equal((await req(media,"GET",undefined,{},false)).status,401);
 const fetched=await req(media);assert.equal(fetched.status,200);const hash=createHash("sha256");let received=0;
 for await(const chunk of fetched.body){hash.update(chunk);received+=chunk.length;}
 assert.equal(received,size);assert.equal(hash.digest("hex"),original.digest("hex"));
 const range=await req(media,"GET",undefined,{range:"bytes=0-99"});assert.equal(range.status,206);
 const head=Buffer.alloc(100);readSync(fd,head,0,100,0);assert.deepEqual(Buffer.from(await range.arrayBuffer()),head);
 const query=new URLSearchParams({matchId:match.id,videoSourceId:id});const analysis="/api/sport/analysis";
 const before=await(await req(analysis+"?"+query)).json();assert.equal(before.detector.status,"BLOCKED");assert.equal(before.job,null);
 const queued=await req(analysis,"POST",{action:"queue",matchId:match.id,videoSourceId:id,everySec:.5});
 assert.equal(queued.status,503);assert.equal((await queued.json()).detector.status,"BLOCKED");
 const after=await(await req(analysis+"?"+query)).json();assert.equal(after.job,null);
 const state=(await(await req("/api/sport")).json()).state;assert.equal(state.events.filter(e=>e.matchId===match.id).length,0);
 console.log(JSON.stringify({result:"PASS",bytes:size,chunks:session.chunks,byteIdentical:true,privatePlayback:true,missingDetectorBlocked:true,noJobCreated:true,noFakeEvents:true,limits:"No inference or accuracy claim."},null,2));
} finally {
 if(fd!==undefined)closeSync(fd);
 server.kill("SIGTERM");await new Promise(resolve=>{if(server.exitCode!==null)resolve();else{server.once("exit",resolve);setTimeout(resolve,2000).unref();}});
 rmSync(root,{recursive:true,force:true});
}
