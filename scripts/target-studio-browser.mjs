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
 browser=await chromium.launch({headless:true,args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"],...(existsSync(chrome)?{executablePath:chrome}:{})});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const page=await context.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.goto(base+"/login");await page.getByLabel("Operator access token").fill(token);await page.getByRole("button",{name:"Sign in"}).click();await page.waitForURL("**/sport/film");
 const request=context.request;
 let state=await (await request.get(base+"/api/sport")).json();
 const create=await request.post(base+"/api/sport",{data:{action:"create_match",name:"Synthetic browser test"}});assert.equal(create.status(),200);state=await create.json();const match=state.state.matches.find(x=>x.name==="Synthetic browser test");assert.ok(match);
 const added=await request.post(base+"/api/sport",{data:{action:"add_player",displayName:"Studio seven",jerseyNumber:7}});assert.equal(added.status(),200);const seven=(await added.json()).state.players.find(p=>p.displayName==="Studio seven");const targetUrl=base+"/sport/film?player="+seven.id+"&match="+match.id;
 let targets=0,forceLoss=false;
 await page.route("**/api/sport/preview",async r=>{const d=r.request().postDataJSON();assert.ok(d.imageB64.length>100);await r.fulfill({json:{previewId:"fixture-preview",detections:[{id:"p7",kind:"PLAYER",bbox:[.1,.25,.2,.65],confidence:.95},{id:"b",kind:"BALL",bbox:[.51,.7,.54,.75],confidence:.9}],target:{status:forceLoss?"LOST":"VISIBLE",candidateId:"p7"}}});});
 await page.route("**/api/sport",async r=>{if(r.request().method()==="POST"&&r.request().postDataJSON().action==="set_capture_target"){const t=r.request().postDataJSON();assert.equal(t.playerId,seven.id);assert.equal(t.detectionId,"p7");assert.equal(t.confirmed,true);targets++;return r.fulfill({json:{ok:true}});}return r.continue();});
 await page.goto(targetUrl);await page.getByRole("heading",{name:"Follow Studio seven."}).waitFor();await page.getByLabel("I have permission to record or analyze this match.").check();await page.getByRole("button",{name:"Live camera"}).click();assert.equal(await page.getByRole("button",{name:"Start recording"}).count(),0);
 await page.getByRole("button",{name:"Open camera preview"}).click();await page.getByRole("img",{name:"Detected ball"}).waitFor();await page.getByRole("button",{name:/Select player p7/}).click();await page.getByRole("button",{name:"Confirm player in frame"}).click();await page.getByRole("button",{name:"Start recording"}).click();await page.getByRole("button",{name:"Stop recording"}).waitFor();forceLoss=true;await page.getByText("Is this your player?",{exact:true}).waitFor();forceLoss=false;await page.getByRole("button",{name:/Select player p7/}).click();await page.getByRole("button",{name:"Confirm player in frame"}).click();await page.waitForFunction(()=>document.querySelector("video")?.srcObject?.active);await page.getByRole("button",{name:"Stop recording"}).click();await page.getByRole("link",{name:"Save recording"}).waitFor();assert.equal(await page.locator("video").first().evaluate(v=>v.srcObject),null);await page.getByRole("button",{name:"Discard"}).click();
 await page.setViewportSize({width:1280,height:840});await page.getByRole("button",{name:"Upload match"}).click();await page.getByLabel("Select match video").setInputFiles(fixture);await page.getByRole("img",{name:"Detected ball"}).waitFor();await page.getByRole("button",{name:/Select player p7/}).click();await page.getByRole("button",{name:"Confirm player in frame"}).click();await page.getByRole("button",{name:"Upload privately"}).waitFor();
 const evidence=process.argv[2];if(evidence){mkdirSync(evidence,{recursive:true});await page.screenshot({path:path.join(evidence,"desktop.png"),fullPage:true});await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(evidence,"mobile.png"),fullPage:true});}assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);await page.getByRole("button",{name:"Upload privately"}).click();await page.getByText("Game is in. Next: find the players in the video.",{exact:true}).waitFor();assert.ok(targets>=3);assert.deepEqual(errors,[]);console.log(JSON.stringify({result:"PASS",viewport:"390×844 synthetic mobile",targetConfirmations:targets,fakeCamera:true,lossAndReselection:true,recordingStreamStopped:true,privateUpload:true,previewInferenceMocked:true,physicalDeviceProof:false},null,2));
}finally{
 await browser?.close();
 for(const p of [worker,server]){if(p&&!p.killed){p.kill("SIGTERM");await new Promise(r=>{if(p.exitCode!==null)r();else{p.once("exit",r);setTimeout(r,2000).unref()}})}}
 rmSync(root,{recursive:true,force:true});
}
