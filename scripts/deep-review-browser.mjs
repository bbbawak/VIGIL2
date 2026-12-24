/** Real end-to-end check: draws a box in a phone-sized browser and runs the local SAM 2.1 model.
 * node scripts/deep-review-browser.mjs CLIP SECOND X1 Y1 X2 Y2 SCREENSHOT --local-authorized-clip
 * Uses throwaway state and credentials. Prints boxes so they can be scored elsewhere. */
import assert from "node:assert/strict";
import {createHash,randomBytes} from "node:crypto";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn} from "node:child_process";
import {chromium} from "@playwright/test";
const [clip,second,x1,y1,x2,y2,shot]=process.argv.slice(2);
if(!process.argv.includes("--local-authorized-clip")||!clip||!shot)throw Error("Provide an authorized local clip, a second, a box and a screenshot path.");
const t=Number(second),box=[x1,y1,x2,y2].map(Number);
const root=mkdtempSync(path.join(tmpdir(),"vigil2-deep-browser-")),token=randomBytes(32).toString("hex");
const env={...process.env,SPORT_VIGIL_PRIVATE_PILOT:"enabled",VIGIL_OPERATOR_TOKEN:token,VIGIL_WORKER_TOKEN:randomBytes(32).toString("hex"),SPORT_VIGIL_DATA_FILE:path.join(root,"state.json"),SPORT_VIGIL_UPLOAD_DIR:path.join(root,"uploads"),SPORT_VIGIL_JOB_DIR:path.join(root,"jobs"),SPORT_VIGIL_FRAME_DIR:path.join(root,"frames"),YOLO_CONFIG_DIR:path.join(root,"config"),SPORT_VIGIL_PUBLIC_RELEASE:"disabled",SPORT_VIGIL_EXTERNAL_ANALYSIS:"disabled",VIGIL2_DEEP_REVIEW:"enabled",VIGIL2_SAM_DIR:process.env.VIGIL2_SAM_DIR??path.resolve("data/models/sam2"),VIGIL2_DEEP_REVIEW_DEVICE:process.env.VIGIL2_DEEP_REVIEW_DEVICE??"mps"};
const port=await new Promise((ok,no)=>{const s=net.createServer();s.on("error",no);s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>ok(p))})});
const base="http://127.0.0.1:"+port;delete env.SPORT_VIGIL_PUBLIC_ORIGIN; // match start-local.sh
let server,worker,browser,step="starting";
// Never hang silently: say where it stopped.
const limit=setTimeout(()=>{console.error("Error: timed out while "+step);for(const p of [worker,server])p?.kill("SIGKILL");process.exit(1);},5*60_000);limit.unref();
try{
 mkdirSync(env.YOLO_CONFIG_DIR,{recursive:true,mode:0o700});
 server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:"ignore"});
 for(let i=0;;i++){try{if((await fetch(base+"/login")).ok)break}catch{}if(i>80)throw Error("Next did not start");await new Promise(r=>setTimeout(r,250));}
 assert.equal((await fetch(base+"/api/sport/deep-review?matchId=a&videoSourceId=b")).status,401);
 assert.equal((await fetch(base+"/api/sport/deep-review",{method:"POST",body:"{}"})).status,401);
 const chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
 step="opening Chrome";browser=await chromium.launch({headless:true,...(existsSync(chrome)?{executablePath:chrome}:{})});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
 const page=await context.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
 step="signing in";await page.goto(base+"/login");await page.getByLabel("Operator access token").fill(token);await page.getByRole("button",{name:"Sign in"}).click();await page.waitForURL("**/sport/film");
 const request=context.request,bytes=readFileSync(clip);
 step="uploading";const made=await (await request.post(base+"/api/sport",{data:{action:"create_match",name:"Deep review test"}})).json();
 const match=made.state.matches.find(m=>m.name==="Deep review test"),up=base+"/api/sport/resumable-upload";
 assert.ok(bytes.length<=8*1024*1024,"Use a clip under 8 MB");
 const session=(await (await request.post(up,{data:{action:"begin",matchId:match.id,name:"clip.mp4",size:bytes.length,recordingConsent:true}})).json()).session;
 assert.equal((await request.put(up+`?id=${session.id}&index=0`,{data:bytes,headers:{"x-chunk-sha256":createHash("sha256").update(bytes).digest("hex"),"content-type":"application/octet-stream"}})).status(),200);
 const vid=(await (await request.post(up,{data:{action:"finish",id:session.id}})).json()).session.videoId;
 const before=JSON.stringify((await (await request.get(base+"/api/sport")).json()).state);
 await page.goto(base+"/sport/match/"+encodeURIComponent(match.id));
 const seek=async s=>{await page.locator("video").evaluate(async(v,s)=>{v.pause();if(v.readyState<1)await new Promise(r=>v.addEventListener("loadedmetadata",r,{once:true}));const d=new Promise(r=>v.addEventListener("seeked",r,{once:true}));v.currentTime=s;await d;},s);await page.waitForTimeout(300);};
 step="marking the player";await seek(t);
 await page.getByRole("button",{name:"Mark a player"}).click();
 await page.locator(".sport-video").scrollIntoViewIfNeeded();
 const r=await page.locator(".deep-draw").boundingBox();
 await page.mouse.move(r.x+box[0]*r.width,r.y+box[1]*r.height);await page.mouse.down();await page.mouse.move(r.x+box[2]*r.width,r.y+box[3]*r.height,{steps:6});await page.mouse.up();
 await page.getByRole("button",{name:"Follow this player"}).click();
 await page.getByText("Waiting for the analysis worker").waitFor();
 step="running the model";worker=spawn(process.execPath,["--import","tsx","sport-vigil/analysis-worker.ts"],{env,stdio:"ignore"});
 const url=base+"/api/sport/deep-review?"+new URLSearchParams({matchId:match.id,videoSourceId:vid});let job;
 for(let i=0;i<300;i++){job=(await (await request.get(url)).json()).job;if(["COMPLETE","FAILED","CANCELLED"].includes(job.status))break;await new Promise(r=>setTimeout(r,1000));}
 assert.equal(job.status,"COMPLETE",job.note);
 step="checking the result";await page.getByText(/Box shown in \d+ of \d+ samples/).waitFor();
 await seek(t+4);await page.locator(".deep-box").waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);
 await page.locator(".sport-video").scrollIntoViewIfNeeded();await page.screenshot({path:shot});
 assert.equal(JSON.stringify((await (await request.get(base+"/api/sport")).json()).state),before,"Deep review must not change match data");
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({result:"PASS",startSec:job.startSec,samples:job.observations.length,found:job.observations.filter(o=>o.state==="FOUND").length,stoppedAtSec:job.stoppedAtSec,elapsedSec:job.elapsedSec,observations:job.observations}));
}catch(error){console.error("Error while "+step+": "+(error instanceof Error?error.message:error));process.exitCode=1;}finally{
 step="closing Chrome";await browser?.close();
 for(const p of [worker,server])if(p&&p.exitCode===null){p.kill("SIGTERM");await new Promise(r=>{p.once("exit",r);setTimeout(r,2000).unref()})}
 rmSync(root,{recursive:true,force:true});
}
