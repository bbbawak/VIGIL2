import assert from "node:assert/strict";
import {randomBytes,createHash} from "node:crypto";
import {mkdtempSync,mkdirSync,rmSync,readFileSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn,execFileSync} from "node:child_process";
import {chromium} from "@playwright/test";
const root=mkdtempSync(path.join(tmpdir(),"vigil2-browser-"));
const token=randomBytes(32).toString("hex");
const env={...process.env,SPORT_VIGIL_PRIVATE_PILOT:"enabled",VIGIL_OPERATOR_TOKEN:token,VIGIL_WORKER_TOKEN:randomBytes(32).toString("hex"),SPORT_VIGIL_DATA_FILE:path.join(root,"state.json"),SPORT_VIGIL_UPLOAD_DIR:path.join(root,"uploads"),SPORT_VIGIL_JOB_DIR:path.join(root,"jobs"),SPORT_VIGIL_FRAME_DIR:path.join(root,"frames"),YOLO_CONFIG_DIR:path.join(root,"config"),SPORT_VIGIL_PUBLIC_RELEASE:"disabled",SPORT_VIGIL_EXTERNAL_ANALYSIS:"disabled",VIGIL2_INFERENCE_DEVICE:"cpu"};
const port=await new Promise((resolve,reject)=>{const s=net.createServer();s.on("error",reject);s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>resolve(p))})});
const base="http://127.0.0.1:"+port;delete env.SPORT_VIGIL_PUBLIC_ORIGIN; // match start-local.sh
let server,worker,browser;
try {
 mkdirSync(env.YOLO_CONFIG_DIR,{recursive:true,mode:0o700});
 const fixture=path.join(root,"recording.mp4");
 execFileSync("ffmpeg",["-y","-v","error","-f","lavfi","-i","color=c=green:s=320x180:r=10","-t","4","-an","-c:v","libx264","-pix_fmt","yuv420p",fixture],{timeout:30000});
 server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:"ignore"});
 for(let i=0;i<80;i++){try{if((await fetch(base+"/login")).ok)break}catch{}if(i===79)throw Error("Next did not start");await new Promise(r=>setTimeout(r,250));}
 assert.equal((await fetch(base+"/api/sport")).status,401);
 const chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
 browser=await chromium.launch({headless:true,...(existsSync(chrome)?{executablePath:chrome}:{})});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const page=await context.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.goto(base+"/login");await page.getByLabel("Operator access token").fill(token);await page.getByRole("button",{name:"Sign in"}).click();await page.waitForURL("**/sport/film");
 // A new user with an empty roster must have a way forward using only the screen.
 await page.getByRole("link",{name:"Add a player"}).click();await page.waitForURL("**/sport#players");
 await page.getByPlaceholder("Player name").fill("Test Player");await page.getByPlaceholder("#",{exact:true}).fill("7");await page.getByRole("button",{name:"Add player"}).click();
 await page.locator("#players").getByText("#7 Test Player").waitFor();
 await page.goto(base+"/sport/film");await page.getByRole("link",{name:"#7 Test Player"}).click();await page.getByRole("heading",{name:"#7 Test Player"}).waitFor();
 if(process.argv[3])await page.screenshot({path:process.argv[3],fullPage:true});
 const request=context.request;
 let state=await (await request.get(base+"/api/sport")).json();
 const create=await request.post(base+"/api/sport",{data:{action:"create_match",name:"Synthetic browser test"}});assert.equal(create.status(),200);state=await create.json();const match=state.state.matches.find(x=>x.name==="Synthetic browser test");assert.ok(match);
 const api=base+"/api/sport/resumable-upload",bytes=readFileSync(fixture);
 const deny=await request.post(api,{data:{action:"begin",matchId:match.id,name:"synthetic-test.mp4",size:bytes.length}});assert.equal(deny.status(),403);
 const begin=await request.post(api,{data:{action:"begin",matchId:match.id,name:"synthetic-test.mp4",size:bytes.length,recordingConsent:true}});assert.equal(begin.status(),201);
 const session=(await begin.json()).session;
 const finish=()=>request.post(api,{data:{action:"finish",id:session.id}});assert.equal((await finish()).status(),409);
 const chunk=await request.put(api+`?id=${session.id}&index=0`,{data:bytes,headers:{"x-chunk-sha256":createHash("sha256").update(bytes).digest("hex"),"content-type":"application/octet-stream"}});assert.equal(chunk.status(),200);
 const completed=await finish();assert.equal(completed.status(),200);const vid=(await completed.json()).session.videoId;assert.equal((await(await finish()).json()).session.videoId,vid);
 const media=base+"/api/sport/media/"+vid;assert.equal((await fetch(media)).status,401);const partial=await request.get(media,{headers:{range:"bytes=0-99"}});assert.equal(partial.status(),206);assert.deepEqual(await partial.body(),bytes.subarray(0,100));
 const queue=base+"/api/sport/analysis";
 const q=await request.post(queue,{data:{action:"queue",matchId:match.id,videoSourceId:vid,everySec:.5}});assert.equal(q.status(),202);
 const pause=await request.post(queue,{data:{action:"pause",matchId:match.id,videoSourceId:vid}});assert.equal((await pause.json()).job.status,"PAUSED");
 worker=spawn(process.execPath,["--import","tsx","sport-vigil/analysis-worker.ts"],{env,stdio:"ignore"});
 const resumed=await request.post(queue,{data:{action:"resume",matchId:match.id,videoSourceId:vid}});assert.equal((await resumed.json()).job.status,"QUEUED");
 let job;for(let i=0;i<160;i++){const out=await request.get(queue+"?"+new URLSearchParams({matchId:match.id,videoSourceId:vid}));job=(await out.json()).job;if(job?.status==="COMPLETE")break;if(job?.status==="FAILED")throw Error("Local detector job failed: "+job.note);await new Promise(r=>setTimeout(r,500))}
 assert.equal(job?.status,"COMPLETE");assert.equal(job.sampled,job.total);assert.equal(job.result.ballDetections,0);assert.equal(job.result.playerDetections,0);
 state=await (await request.get(base+"/api/sport")).json();assert.equal(state.state.events.filter(x=>x.matchId===match.id).length,0);
 await page.goto(base+"/sport/match/"+encodeURIComponent(match.id));await page.getByRole("heading",{name:"Synthetic browser test"}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);assert.deepEqual(errors,[]);
 await page.waitForFunction(()=>{const v=document.querySelector("video");return !!v&&v.readyState>=2&&v.videoWidth>0;},{},{timeout:15000});
 await page.locator("video").evaluate(async v=>{v.muted=true;await v.play();});
 await page.waitForFunction(()=>document.querySelector("video")?.currentTime>0.2,{},{timeout:10000});
 await page.locator("video").evaluate(v=>v.pause());
 const report=process.argv[2];if(report)await page.screenshot({path:report});
 await page.goto(base+"/sport");await page.getByRole("heading",{name:"Matches"}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);
 await request.post(base+"/api/auth/logout");assert.equal((await request.get(base+"/api/sport")).status(),401);
 console.log(JSON.stringify({result:"PASS",viewport:"390×844 synthetic mobile emulation",authentication:true,newUserPath:true,resumableUpload:true,privateRangePlayback:true,actualBrowserVideoPlayback:true,queuedJob:true,pauseResume:true,actualLocalDetectorFrames:job.sampled,noFabricatedEvents:true,overflow:false,logout:true,limits:"Synthetic blank scene only. No real camera, player identification or soccer accuracy measured."},null,2));
}finally{
 await browser?.close();
 for(const p of [worker,server]){if(p&&!p.killed){p.kill("SIGTERM");await new Promise(r=>{if(p.exitCode!==null)r();else{p.once("exit",r);setTimeout(r,2000).unref()}})}}
 rmSync(root,{recursive:true,force:true});
}
