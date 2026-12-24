import assert from "node:assert/strict";
import {randomBytes,createHash} from "node:crypto";
import {mkdtempSync,mkdirSync,rmSync,readFileSync,existsSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn,execFileSync} from "node:child_process";
import {chromium} from "@playwright/test";
const interactive=process.argv.includes("--interactive");
const root=mkdtempSync(path.join(tmpdir(),"vigil2-browser-"));
const token=randomBytes(32).toString("hex");
const env={...process.env,SPORT_VIGIL_PRIVATE_PILOT:"enabled",VIGIL_OPERATOR_TOKEN:token,VIGIL_WORKER_TOKEN:randomBytes(32).toString("hex"),SPORT_VIGIL_DATA_FILE:path.join(root,"state.json"),SPORT_VIGIL_UPLOAD_DIR:path.join(root,"uploads"),SPORT_VIGIL_JOB_DIR:path.join(root,"jobs"),SPORT_VIGIL_FRAME_DIR:path.join(root,"frames"),YOLO_CONFIG_DIR:path.join(root,"config"),SPORT_VIGIL_PUBLIC_RELEASE:"disabled",SPORT_VIGIL_EXTERNAL_ANALYSIS:"disabled",VIGIL2_INFERENCE_DEVICE:"cpu"};
const port=await new Promise((resolve,reject)=>{const s=net.createServer();s.on("error",reject);s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>resolve(p))})});
const base="http://127.0.0.1:"+port;env.SPORT_VIGIL_PUBLIC_ORIGIN=base;
let server,worker,browser;
try {
 mkdirSync(env.YOLO_CONFIG_DIR,{recursive:true,mode:0o700});
 const fixture=path.join(root,"recording.mp4");
 // Synthetic 8-frame pitch: visually labeled jersey 7 disappears at samples 3 and 4.
 for(let i=0;i<8;i++){const pix=Buffer.alloc(320*180*3);const fill=(x0,y0,x1,y1,c)=>{for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){const j=(y*320+x)*3;pix[j]=c[0];pix[j+1]=c[1];pix[j+2]=c[2];}};fill(0,0,320,180,[22,100,55]);fill(159,0,161,180,[200,220,200]);if(i!==3&&i!==4){fill(32,45,64,117,[20,70,220]);fill(40,53,57,58,[255,255,255]);fill(52,58,57,82,[255,255,255]);}fill(112,45,144,117,[20,70,220]);fill(224,45,256,117,[200,35,45]);fill(163,126,173,135,[250,250,250]);writeFileSync(path.join(root,`frame-${i}.ppm`),Buffer.concat([Buffer.from('P6\n320 180\n255\n'),pix]));}
 execFileSync("ffmpeg",["-y","-v","error","-framerate","2","-i",path.join(root,"frame-%d.ppm"),"-t","4","-an","-c:v","libx264","-pix_fmt","yuv420p",fixture],{timeout:30000});
 server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:"ignore"});
 for(let i=0;i<80;i++){try{if((await fetch(base+"/login")).ok)break}catch{}if(i===79)throw Error("Next did not start");await new Promise(r=>setTimeout(r,250));}
 assert.equal((await fetch(base+"/api/sport")).status,401);
 const chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
 browser=await chromium.launch({headless:!interactive,...(existsSync(chrome)?{executablePath:chrome}:{})});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const page=await context.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.goto(base+"/login");await page.getByLabel("Operator access token").fill(token);await page.getByRole("button",{name:"Sign in"}).click();await page.waitForURL("**/sport/film");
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
 const fixtureReceipt=JSON.parse(execFileSync(process.execPath,["--import","tsx","scripts/jersey-fixture.ts",match.id,vid],{env,encoding:"utf8",timeout:60000}));
 // Remove fixture anchors and confirm again through the actual UI. Synthetic ledger stays unchanged.
 const fixtureState=(await(await request.get(base+"/api/sport")).json()).state;const syntheticPlayer=fixtureState.players.find(p=>p.displayName==="Blue seven");const syntheticLock=fixtureState.targetLocks.find(l=>l.playerId===syntheticPlayer.id);for(const a of syntheticLock.appearances){const removal=await request.post(base+"/api/sport",{data:{action:"remove_identity",lockId:syntheticLock.id,trackId:a.trackId}});assert.equal(removal.status(),200);}
 await page.goto(base+"/sport/match/"+encodeURIComponent(match.id));await page.getByRole("heading",{name:"Synthetic browser test"}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);assert.deepEqual(errors,[]);
 await page.waitForFunction(()=>{const v=document.querySelector("video");return !!v&&v.readyState>=2&&v.videoWidth>0;},{},{timeout:15000});
 await page.locator("video").evaluate(async v=>{v.muted=true;await v.play();});
 await page.waitForFunction(()=>document.querySelector("video")?.currentTime>0.2,{},{timeout:10000});
 await page.locator("video").evaluate(v=>v.pause());
 // A spoken/transcribed jersey command without an anchor asks for a visual check.
 await page.getByLabel("Track command").fill("follow number seven");await page.getByRole("button",{name:"Go",exact:true}).click();await page.getByText("tap the visible player in the video",{exact:false}).waitFor();
 for(const at of [0,2.5]){await page.locator("video").evaluate((v,t)=>{v.currentTime=t;},at);await page.waitForTimeout(300);const targetBox=page.locator('button.sport-box').filter({hasText:/P/}).first();await targetBox.waitFor();const actualBox=page.locator('button.sport-box[style*="left: 10%"]');await actualBox.click();await page.getByLabel("Who is this player").selectOption(syntheticPlayer.id);await page.getByRole("button",{name:"Confirm",exact:true}).click();await page.getByText("Track confirmed from the visible player",{exact:false}).waitFor();}
 await page.getByLabel("Track command").fill("follow number seven");await page.getByRole("button",{name:"Go",exact:true}).click();await page.getByText("Following jersey #7 through visually confirmed tracks.",{exact:false}).waitFor();await page.getByLabel("Jersey review").getByText("Review the recorded turnover",{exact:false}).waitFor();await page.getByLabel("Jersey review").getByText("6 confirmed player samples",{exact:false}).waitFor();const review=page.getByLabel("Jersey review");await review.scrollIntoViewIfNeeded();const report=process.argv.slice(2).find(x=>!x.startsWith("--"));if(report)await page.screenshot({path:report});
 if(process.argv.includes("--cpu-benchmark")){const labels=path.join(root,"labels.json");writeFileSync(labels,JSON.stringify({frames:Array.from({length:8},(_,i)=>({t:i*.5,players:[...(i===3||i===4?[]:[{id:"seven",box:[.1,.25,.2,.65]}]),{id:"eight",box:[.35,.25,.45,.65]},{id:"four",box:[.7,.25,.8,.65]}],balls:[{id:"ball",box:[.51,.7,.54,.75]}]})),events:[]}));const local=JSON.parse(execFileSync(process.execPath,["--import","tsx","scripts/benchmark-local-clip.ts",fixture,labels,"--local-authorized-labels"],{env,encoding:"utf8",timeout:600000}));fixtureReceipt.actualCpuVisionOnDrawnFixture=local;}
 if(interactive){console.log("Private synthetic jersey test is open in Chrome; press Control-C to stop and remove the temporary workspace.");console.log(JSON.stringify({fixtureReceipt},null,2));await new Promise(resolve=>{process.once("SIGINT",resolve);process.once("SIGTERM",resolve);browser.once("disconnected",resolve);});}else{
 await page.goto(base+"/sport");await page.getByRole("heading",{name:"Matches"}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);
 await request.post(base+"/api/auth/logout");assert.equal((await request.get(base+"/api/sport")).status(),401);
 console.log(JSON.stringify({result:"PASS",viewport:"390×844 synthetic mobile",followSpokenText:true,visualConfirmationUi:true,privatePlayback:true,evidenceRecommendation:true,fixtureReceipt,noOverflow:true,logout:true},null,2));
 }
}finally{
 await browser?.close();
 for(const p of [worker,server]){if(p&&!p.killed){p.kill("SIGTERM");await new Promise(r=>{if(p.exitCode!==null)r();else{p.once("exit",r);setTimeout(r,2000).unref()}})}}
 rmSync(root,{recursive:true,force:true});
}
