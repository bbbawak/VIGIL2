/** Parent path on the My kid page with a real clip: add a player, upload, tap stats, undo, follow, confirm the follow, analyze, pick a box.
 * node scripts/my-game-browser.mjs CLIP SECOND X1 Y1 X2 Y2 SCREENSHOT_DIR --local-authorized-clip
 * Uses throwaway state and credentials. */
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {cpSync,existsSync,mkdirSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn} from "node:child_process";
import {chromium} from "@playwright/test";
const [clip,second,x1,y1,x2,y2,shots]=process.argv.slice(2);
if(!process.argv.includes("--local-authorized-clip")||!clip||!shots)throw Error("Provide an authorized local clip, a second, a box and a screenshot folder.");
if(!process.env.SPORT_VIGIL_PYTHON)throw Error("Set SPORT_VIGIL_PYTHON.");
const t=Number(second),box=[x1,y1,x2,y2].map(Number);
const root=mkdtempSync(path.join(tmpdir(),"vigil2-my-game-")),token=randomBytes(32).toString("hex");
const env={...process.env,SPORT_VIGIL_PRIVATE_PILOT:"enabled",VIGIL_OPERATOR_TOKEN:token,VIGIL_WORKER_TOKEN:randomBytes(32).toString("hex"),SPORT_VIGIL_DATA_FILE:path.join(root,"state.json"),SPORT_VIGIL_UPLOAD_DIR:path.join(root,"uploads"),SPORT_VIGIL_JOB_DIR:path.join(root,"jobs"),SPORT_VIGIL_FRAME_DIR:path.join(root,"frames"),YOLO_CONFIG_DIR:path.join(root,"config"),SPORT_VIGIL_PUBLIC_RELEASE:"disabled",SPORT_VIGIL_EXTERNAL_ANALYSIS:"disabled",VIGIL2_DEEP_REVIEW:"enabled",VIGIL2_SAM_DIR:process.env.VIGIL2_SAM_DIR??path.resolve("data/models/sam2"),VIGIL2_DEEP_REVIEW_DEVICE:process.env.VIGIL2_DEEP_REVIEW_DEVICE??"mps"};
delete env.SPORT_VIGIL_PUBLIC_ORIGIN; // match start-local.sh
const port=await new Promise((ok,no)=>{const s=net.createServer();s.on("error",no);s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>ok(p))})});
const base="http://127.0.0.1:"+port;
let server,worker,browser,page,step="starting";
const limit=setTimeout(()=>{console.error("Error: timed out while "+step);for(const p of [worker,server])p?.kill("SIGKILL");process.exit(1);},9*60_000);limit.unref();
try{
 mkdirSync(env.YOLO_CONFIG_DIR,{recursive:true,mode:0o700});mkdirSync(shots,{recursive:true});
 server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:"ignore"});
 for(let i=0;;i++){try{if((await fetch(base+"/login")).ok)break}catch{}if(i>80)throw Error("Next did not start");await new Promise(r=>setTimeout(r,250));}
 worker=spawn(process.execPath,["--import","tsx","sport-vigil/analysis-worker.ts"],{env,stdio:"ignore"});
 const chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
 browser=await chromium.launch({headless:true,...(existsSync(chrome)?{executablePath:chrome}:{})});
 const context=await browser.newContext({viewport:{width:1280,height:900}});page=await context.newPage();page.setDefaultTimeout(20_000);
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 const button=name=>page.getByRole("button",{name,exact:true});
 step="signing in";await page.goto(base+"/login");await page.getByLabel("Operator access token").fill(token);await button("Sign in").click();await page.waitForURL("**/sport/film");
 step="adding a player";await page.getByRole("link",{name:"Add a player"}).click();await page.getByPlaceholder("Player name").fill("Sam");await page.getByPlaceholder("#",{exact:true}).fill("4");await button("Add player").click();await page.locator("#players").getByText("#4 Sam").waitFor();
 step="opening My kid";await page.getByRole("link",{name:"My kid"}).click();await page.getByRole("heading",{name:"Follow Sam."}).waitFor(); // the only player is chosen already
 assert.equal(await page.getByLabel("Shirt color").inputValue(),"");
 step="uploading";await page.getByLabel("Shirt color").fill("orange");await page.getByLabel("I have permission to record or analyze this match.").check();await page.getByLabel("Select match video").setInputFiles(clip);
 await page.getByLabel("Seek match preview").fill(String(t));await page.waitForFunction(t=>Math.abs(document.querySelector("video").currentTime-t)<.1,t);await page.waitForTimeout(400);
 const mark=page.getByRole("button",{name:"Mark player in frame"}),m=await mark.boundingBox();await mark.click({position:{x:(box[0]+box[2])/2*m.width,y:(box[1]+box[3])/2*m.height}});
 await button("Confirm player in frame").click();await button("Upload privately").click();await button("Good pass").waitFor({timeout:90_000});
 const video=page.locator(".sport-video video").first(),seek=async s=>{await video.evaluate(async(v,s)=>{v.pause();if(v.readyState<1)await new Promise(r=>v.addEventListener("loadedmetadata",r,{once:true}));if(Math.abs(v.currentTime-s)<.01)return;const d=new Promise(r=>v.addEventListener("seeked",r,{once:true}));v.currentTime=s;await d;},s);await page.waitForTimeout(400);};
 step="tapping stats";const stat=async label=>(await page.locator('[aria-label="Quick stats"] .sport-stat > div',{hasText:label}).first().locator("strong").textContent())?.trim();
 const tap=async name=>{await button(name).click();await page.getByText(name+" saved at").waitFor();};
 await seek(5);await tap("Good pass");await seek(8);await tap("Missed pass");await seek(12);await tap("Goal");await tap("Interception");await tap("Tackle");
 assert.equal(await stat("passes completed"),"1/2");assert.equal(await stat("goals"),"1");assert.equal(await stat("interceptions"),"1");assert.equal(await stat("tackles"),"1");
 step="undoing a tap";await page.getByRole("button",{name:"Remove Goal at 0:12"}).click();await page.getByText("Goal at 0:12 removed.").waitFor();assert.equal(await stat("goals"),"0");
 await page.reload();await button("Good pass").waitFor();assert.equal(await stat("passes completed"),"1/2");
 await page.screenshot({path:path.join(shots,"1-stats.png"),fullPage:true});
 step="following the player";await seek(t);await button("Mark a player").click();await page.locator(".sport-video").first().scrollIntoViewIfNeeded();
 const r=await page.locator(".deep-draw").boundingBox();await page.mouse.move(r.x+box[0]*r.width,r.y+box[1]*r.height);await page.mouse.down();await page.mouse.move(r.x+box[2]*r.width,r.y+box[3]*r.height,{steps:6});await page.mouse.up();
 await button("Follow this player").click();const line=page.getByText(/Box shown in \d+ of \d+ samples/);await line.waitFor({timeout:320_000});const followed=await line.textContent();
 await seek(t+5);await page.locator(".deep-box").waitFor();await page.locator(".sport-video").first().screenshot({path:path.join(shots,"2-following.png")});
 step="confirming the follow";await seek(t+6);await button("Only up to 0:"+String(Math.floor(t+6)).padStart(2,"0")).click();await page.getByRole("heading",{name:"Sam's game"}).waitFor();
 const onFilm=async()=>(await page.locator(".sport-stat > div",{hasText:"confirmed on film"}).locator("strong").textContent())?.trim();const filmed=async ok=>{for(let i=0;i<100;i++){const v=await onFilm().catch(()=>"");if(ok(v))return v;await page.waitForTimeout(100);}throw Error("Confirmed time stayed at "+await onFilm());};await filmed(v=>v==="0:06");
 await seek(t+5);await page.locator(".deep-box").waitFor();assert.equal(await stat("passes completed"),"1/2");
 step="removing and saving the whole follow";await page.getByRole("button",{name:/^Remove 0:\d\d to 0:\d\d$/}).click();await page.getByText("Play it back. Is the box on Sam the whole time?").waitFor();await page.waitForTimeout(800);assert.ok(Math.abs(await page.locator("video").first().evaluate(v=>v.currentTime)-(t+5))<.5,"The video lost its place");await button("Yes, count all of it").click();const followedOnFilm=await filmed(v=>v&&v!=="0:00"&&v!=="0:06");
 step="analyzing";await button("Start analysis").click();await button("Add another stretch").waitFor({timeout:320_000});
 step="confirming the player";await button("Add another stretch").click();await button("Yes, that's Sam").waitFor({state:"detached"});await seek(t);const state=await (await context.request.get(base+"/api/sport")).json();
 const iou=(a,b)=>{const i=Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]))*Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]));return i/((a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-i);};
 const best=state.state.detections.filter(d=>Math.abs(d.tSec-t)<.05).map(d=>({d,i:iou(d.bbox,box)})).sort((a,b)=>b.i-a.i)[0];assert.ok(best?.i>.4,"The detector did not see the player at the marked second");
 await page.locator(`button[title="${best.d.trackId}"]`).click();await button("Yes, that's Sam").click();await page.getByRole("heading",{name:"Sam's game"}).waitFor({timeout:60_000});await page.getByText("confirmed on film").waitFor();
 const confirmed=(await page.locator(".sport-stat > div",{hasText:"confirmed on film"}).locator("strong").textContent())?.trim();
 await seek(t+5);await page.locator(".deep-box").waitFor();assert.equal(await stat("passes completed"),"1/2");await page.screenshot({path:path.join(shots,"3-game.png"),fullPage:true});
await page.waitForTimeout(500);if(process.env.VIGIL2_KEEP_STATE)cpSync(root,process.env.VIGIL2_KEEP_STATE,{recursive:true});step="answering a suggestion";const ask=page.getByRole("region",{name:"Suggested plays"});await ask.scrollIntoViewIfNeeded();const offered=await ask.locator(".play-suggestion").count();
 if(offered){await ask.screenshot({path:path.join(shots,"7-suggestions.png")});const before=await stat("tackles");await ask.locator("select").first().selectOption("Tackle");await page.waitForFunction(n=>document.querySelectorAll(".play-suggestion").length===n,offered-1);assert.equal(Number(await stat("tackles")),Number(before)+1);}
 step="finding the player again";await page.getByRole("button",{name:/^Remove 0:\d\d to 0:\d\d$/}).click();await seek(t+10);await page.getByRole("button",{name:/^Only up to/}).click();await button("Find Sam again").click();await page.getByText("Which one is Sam?").waitFor();const shown=await page.locator(".find-people button").count();assert.ok(shown>=2,"Nobody to pick from");
 await page.locator('[aria-label="Find Sam again"]').screenshot({path:path.join(shots,"6-find-again.png")});await page.locator(".find-people button").first().click();await button("Cancel deep review").waitFor();await button("Cancel deep review").click();await button("Mark a player").waitFor();assert.equal(await stat("passes completed"),"1/2"); // picking alone counts nothing
 step="making a highlight";await seek(30);await button("Tackle").click();await page.getByText("Tackle saved at").waitFor();await page.getByLabel("Reel kind").selectOption("BEST");await button("Make my highlight").click();await page.getByRole("link",{name:"Download"}).waitFor({timeout:90_000});
 step="checking the player page";await page.goto(base+"/sport");await page.getByRole("link",{name:/#4 Sam/}).click();await page.getByText("Passes 1/2").waitFor();
 const together=()=>page.evaluate(()=>{const v=document.querySelector(".sport-video");v.scrollIntoView({block:"start"});const b=[...document.querySelectorAll(".quick-log button")].at(-1).getBoundingClientRect(),r=v.getBoundingClientRect();return r.top>=-1&&b.bottom<=window.innerHeight;});
 step="checking the player can be watched while tapping";await page.goto(base+"/sport/film");await page.getByRole("heading",{name:"Sam's game"}).waitFor();await page.waitForTimeout(800);assert.ok(await together(),"The stat buttons do not fit on screen with the video");await page.screenshot({path:path.join(shots,"5-together.png")});
 step="checking phone size";await page.setViewportSize({width:390,height:844});await page.goto(base+"/sport/film");await button("Good pass").waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true,"The page is wider than a phone");await page.waitForTimeout(800);assert.ok(await together(),"The stat buttons do not fit on a phone with the video");await page.screenshot({path:path.join(shots,"4-phone.png")});
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({result:"PASS",followed,followedOnFilm,confirmedOnFilm:confirmed,shown,offered}));
}catch(error){console.error("Error while "+step+": "+(error instanceof Error?error.message:error));await page?.screenshot({path:path.join(shots,"failed.png"),fullPage:true}).catch(()=>{});process.exitCode=1;}finally{
 await browser?.close();
 for(const p of [worker,server])if(p&&p.exitCode===null){p.kill("SIGTERM");await new Promise(r=>{p.once("exit",r);setTimeout(r,2000).unref()})}
 rmSync(root,{recursive:true,force:true});
}
