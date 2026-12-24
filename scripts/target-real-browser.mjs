import assert from "node:assert/strict";
import {randomBytes,createHash} from "node:crypto";
import {mkdtempSync,mkdirSync,rmSync,readFileSync,existsSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn,execFileSync} from "node:child_process";
import {chromium} from "@playwright/test";
const [clip,flag,mode]=process.argv.slice(2);if(!clip||flag!=="--local-authorized-clip")throw Error("Explicit licensed local clip required");
const root=mkdtempSync(path.join(tmpdir(),"vigil2-browser-"));
const token=randomBytes(32).toString("hex");
const env={...process.env,SPORT_VIGIL_PRIVATE_PILOT:"enabled",VIGIL_OPERATOR_TOKEN:token,VIGIL_WORKER_TOKEN:randomBytes(32).toString("hex"),SPORT_VIGIL_DATA_FILE:path.join(root,"state.json"),SPORT_VIGIL_UPLOAD_DIR:path.join(root,"uploads"),SPORT_VIGIL_JOB_DIR:path.join(root,"jobs"),SPORT_VIGIL_FRAME_DIR:path.join(root,"frames"),YOLO_CONFIG_DIR:path.join(root,"config"),SPORT_VIGIL_PUBLIC_RELEASE:"disabled",SPORT_VIGIL_EXTERNAL_ANALYSIS:"disabled",VIGIL2_INFERENCE_DEVICE:"cpu"};
const port=await new Promise((resolve,reject)=>{const s=net.createServer();s.on("error",reject);s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>resolve(p))})});
const base="http://127.0.0.1:"+port;env.SPORT_VIGIL_PUBLIC_ORIGIN=base;
let server,worker,browser;
try {
 mkdirSync(env.YOLO_CONFIG_DIR,{recursive:true,mode:0o700});
 const fixture=path.join(root,"adult-match.mp4");
 execFileSync("ffmpeg",["-y","-v","error","-i",clip,"-an","-c:v","libx264","-pix_fmt","yuv420p",fixture],{timeout:30000});
 server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:"ignore"});
 worker=spawn(process.execPath,["--import","tsx","sport-vigil/analysis-worker.ts"],{env,stdio:"ignore"});
 for(let i=0;i<80;i++){try{if((await fetch(base+"/login")).ok)break}catch{}if(i===79)throw Error("Next did not start");await new Promise(r=>setTimeout(r,250));}
 assert.equal((await fetch(base+"/api/sport/preview",{method:"POST",body:"{}"})).status,401);
 const chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
 browser=await chromium.launch({headless:true,...(existsSync(chrome)?{executablePath:chrome}:{})});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const page=await context.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.goto(base+"/login");await page.getByLabel("Operator access token").fill(token);await page.getByRole("button",{name:"Sign in"}).click();await page.waitForURL("**/sport/film");
 const request=context.request;const act=async data=>{const r=await request.post(base+"/api/sport",{data});assert.equal(r.status(),200);return r.json();};
 const state=await act({action:"create_match",name:"Adult clip review"});const match=state.state.matches.find(x=>x.name==="Adult clip review");
 const roster=await act({action:"add_player",displayName:"White shirt target"});const target=roster.state.players.find(p=>p.displayName==="White shirt target");
 await page.goto(base+"/sport/film?player="+target.id+"&match="+match.id);await page.getByRole("heading",{name:"Follow White shirt target."}).waitFor();await page.getByLabel("I have permission to record or analyze this match.").check();await page.getByLabel("Shirt color").fill("white");await page.getByLabel("Select match video").setInputFiles(fixture);await page.getByLabel("Seek match preview").waitFor();
 const range=page.getByLabel("Seek match preview");await range.fill("1");await page.waitForFunction(()=>Math.abs(document.querySelector("video").currentTime-1)<.1);
 await page.getByRole("button",{name:/Select player .* at 1\.0 seconds/}).first().waitFor({timeout:60000});const marks=await page.getByRole("button",{name:/Select player .* at 1\.0 seconds/}).evaluateAll(nodes=>nodes.map(n=>{const a=n.getAttribute("aria-label").split(" ");const x=parseFloat(n.style.left)/100,y=parseFloat(n.style.top)/100;return {kind:"PLAYER",id:a[2],bbox:[x,y,x+parseFloat(n.style.width)/100,y+parseFloat(n.style.height)/100]}}));const data={detections:marks};const truth=[.471,.418,.485,.481];
 function iou(a,b){const i=Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]))*Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]));return i/((a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-i);}
 const ranked=data.detections.filter(d=>d.kind==="PLAYER").map(d=>({d,iou:iou(d.bbox,truth)})).sort((a,b)=>b.iou-a.iou);assert.ok(ranked[0]?.iou>.5,"Real sampled preview did not detect target");await page.getByRole("button",{name:new RegExp("Select player "+ranked[0].d.id)}).click();await page.getByRole("button",{name:"Confirm player in frame"}).click();await page.getByRole("button",{name:"Upload privately"}).waitFor();await page.getByRole("button",{name:"Upload privately"}).click();await page.getByRole("button",{name:"Start analysis"}).waitFor({timeout:60000});if(mode==="--dense-review")await page.getByLabel(/Dense review/).check();await page.getByRole("button",{name:"Start analysis"}).click();await page.getByText(/Match samples analyzed/).waitFor({timeout:120000});
 const after=await (await request.get(base+"/api/sport")).json();const video=after.state.videoSources.find(v=>v.matchId===match.id);assert.ok(video.captureTarget.playerId===target.id);const source=after.state.detections.filter(d=>d.videoSourceId===video.id&&d.tSec===1).map(d=>({d,iou:iou(d.bbox,truth)})).sort((a,b)=>b.iou-a.iou)[0];assert.ok(source.iou>.5);await page.locator("video").evaluate(v=>{v.currentTime=1});await page.waitForFunction(()=>Math.abs(document.querySelector("video").currentTime-1)<.1);await page.locator(`button[title="${source.d.trackId}"]`).click();await page.getByRole("button",{name:"Yes, that's White shirt target"}).click();await page.getByRole("button",{name:"Review tracked samples"}).click();await page.getByText(/observed player frames/).waitFor();assert.ok(await page.getByText(/Proximity alone does not establish possession/).isVisible());const analysis=(await (await request.post(base+"/api/sport",{data:{action:"target_analysis",matchId:match.id,playerId:target.id}})).json()).analysis;assert.equal(analysis.coverage.sampledFrames,mode==="--dense-review"?56:28);assert.equal(analysis.ballProximity.possession,"UNKNOWN");assert.deepEqual(errors,[]);console.log(JSON.stringify({scope:"Local browser real licensed footage upload, preview, worker and player evidence; no physical camera certification",previewIou:ranked[0].iou,anchorIou:source.iou,coverage:analysis.coverage,ballProximity:analysis.ballProximity,position:analysis.position},null,2));
}finally{
 await browser?.close();
 for(const p of [worker,server]){if(p&&!p.killed){p.kill("SIGTERM");await new Promise(r=>{if(p.exitCode!==null)r();else{p.once("exit",r);setTimeout(r,2000).unref()}})}}
 rmSync(root,{recursive:true,force:true});
}
