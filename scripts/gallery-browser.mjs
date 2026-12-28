/** Parent path through the player gallery on a phone-sized screen: wait for sorting, pick a player from pictures, check what would be added, tap them again where they are missing, undo.
 * node scripts/gallery-browser.mjs CLIP PEOPLE.json SCREENSHOT_DIR --local-authorized-clip
 * PEOPLE.json holds what an analysis already found: {players:[{t,b,c}], trackOf:[], balls:[{t,b,c}]}. Uses throwaway state and credentials. */
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn} from "node:child_process";
import {chromium} from "@playwright/test";
const [clip,people,shots]=process.argv.slice(2);
if(!process.argv.includes("--local-authorized-clip")||!shots)throw Error("Provide an authorized local clip, its people and a screenshot folder.");
if(!process.env.SPORT_VIGIL_PYTHON||!process.env.VIGIL2_LOOKS_DIR)throw Error("Set SPORT_VIGIL_PYTHON and VIGIL2_LOOKS_DIR.");
const root=mkdtempSync(path.join(tmpdir(),"vigil2-gallery-browser-")),token=randomBytes(32).toString("hex"),file=path.join(root,"state.json");
const env={...process.env,SPORT_VIGIL_PRIVATE_PILOT:"enabled",VIGIL_OPERATOR_TOKEN:token,SPORT_VIGIL_DATA_FILE:file,SPORT_VIGIL_UPLOAD_DIR:path.join(root,"uploads"),SPORT_VIGIL_JOB_DIR:path.join(root,"jobs"),SPORT_VIGIL_FRAME_DIR:path.join(root,"frames"),SPORT_VIGIL_PUBLIC_RELEASE:"disabled",SPORT_VIGIL_EXTERNAL_ANALYSIS:"disabled"};
delete env.SPORT_VIGIL_PUBLIC_ORIGIN;
const port=await new Promise((ok,no)=>{const s=net.createServer();s.on("error",no);s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>ok(p))})}),base="http://127.0.0.1:"+port;
let server,worker,browser,page,step="starting";
const limit=setTimeout(()=>{console.error("Error: timed out while "+step);for(const p of [worker,server])p?.kill("SIGKILL");process.exit(1);},6*60_000);limit.unref();
try{
 mkdirSync(shots,{recursive:true});
 server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:"ignore"});
 for(let i=0;;i++){try{if((await fetch(base+"/login")).ok)break}catch{}if(i>80)throw Error("Next did not start");await new Promise(r=>setTimeout(r,250));}
 assert.equal((await fetch(base+"/api/sport/gallery?matchId=a&videoSourceId=b&playerId=c")).status,401);assert.equal((await fetch(base+"/api/sport/gallery",{method:"POST",body:"{}"})).status,401);
 const chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";browser=await chromium.launch({headless:true,...(existsSync(chrome)?{executablePath:chrome}:{})});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});page=await context.newPage();page.setDefaultTimeout(30_000);const errors=[];page.on("pageerror",e=>errors.push(e.message));
 step="signing in";await page.goto(base+"/login");await page.getByLabel("Operator access token").fill(token);await page.getByRole("button",{name:"Sign in"}).click();await page.waitForURL("**/sport/film");
 step="preparing the match";const api=data=>context.request.post(base+"/api/sport",{data}).then(r=>r.json());await api({action:"add_player",displayName:"Sam"});const made=await api({action:"create_match",name:"Gallery test"}),match=made.state.matches.find(m=>m.name==="Gallery test"),kid=made.state.players.find(p=>p.displayName==="Sam");
 mkdirSync(env.SPORT_VIGIL_UPLOAD_DIR,{recursive:true});const stored=path.join(env.SPORT_VIGIL_UPLOAD_DIR,"clip.mp4");copyFileSync(clip,stored);const found=JSON.parse(readFileSync(people,"utf8")),state=JSON.parse(readFileSync(file,"utf8")),where={matchId:match.id,videoSourceId:"v1"};
 state.videoSources.push({id:"v1",matchId:match.id,label:"clip.mp4",storagePath:stored,analysisRunId:"run1",width:1280,height:720,durationSec:Math.max(...found.players.map(p=>p.t)),createdAt:new Date().toISOString()});
 state.detections=found.players.map((p,i)=>({id:"d"+i,...where,frameIndex:Math.round(p.t*2),tSec:p.t,bbox:p.b,confidence:p.c,className:"person",role:"PLAYER",trackId:found.trackOf[i],visibility:"good"}));
 state.ballDetections=found.balls.map((p,i)=>({id:"b"+i,...where,frameIndex:Math.round(p.t*2),tSec:p.t,bbox:p.b,confidence:p.c,observed:true,predicted:false}));writeFileSync(file,JSON.stringify(state));
 const now=()=>JSON.parse(readFileSync(file,"utf8"));
 step="waiting for sorting";await page.goto(base+`/sport/film?player=${encodeURIComponent(kid.id)}&match=${encodeURIComponent(match.id)}`);const card=page.getByRole("region",{name:"Find your player in pictures"});await card.getByText("Sorting everyone").waitFor();
 const began=Date.now();worker=spawn(process.execPath,["--import","tsx","sport-vigil/analysis-worker.ts"],{env,stdio:"ignore"});await card.getByRole("button",{name:"Show me the people"}).waitFor({timeout:240_000});const sortedSec=Math.round((Date.now()-began)/1000);
 step="showing people";await card.getByRole("button",{name:"Show me the people"}).click();const faces=card.getByRole("button",{name:/This looks like Sam/});await faces.first().waitFor();assert.equal(await faces.count(),12);assert.equal(now().follows.length,0);
 await card.scrollIntoViewIfNeeded();await card.screenshot({path:path.join(shots,"people.png")});await card.getByRole("button",{name:"Show more people"}).click();await card.getByRole("button",{name:"This looks like Sam, person 13"}).waitFor();
 await card.getByRole("button",{name:"This looks like Sam, person 14"}).click();await card.getByText("Is this Sam in every picture?").waitFor();await card.getByRole("button",{name:"Back",exact:true}).click();await faces.first().waitFor();
 step="choosing";await faces.nth(1).click();await card.getByText("Is this Sam in every picture?").waitFor();assert.equal(now().follows.length,0,"Looking must not count");await card.screenshot({path:path.join(shots,"question.png")});
 await card.getByRole("button",{name:"Yes, this is Sam"}).click();await card.getByRole("heading",{name:"Find more of Sam"}).waitFor();const first=now().follows;assert.ok(first.length&&first.every(f=>f.playerId===kid.id));
 step="tapping";const enabled=async b=>{for(let i=0;!(await b.isEnabled())&&i<300;i++)await page.waitForTimeout(100);return b;},ask=card.getByText("Tap Sam."),press=async name=>(await enabled(card.getByRole("button",{name,exact:true}))).click(),settled=()=>enabled(card.getByRole("button",{name:"Undo last answer"}));
 const saved=()=>now().follows.length,answers=async()=>(await context.request.get(base+"/api/sport/gallery?"+new URLSearchParams({...where,playerId:kid.id})).then(r=>r.json())).gallery.answered;
 await ask.waitFor();await settled();assert.ok(await faces.count()<=9);await card.screenshot({path:path.join(shots,"tap.png")});
 await press("Sam is not here");for(let i=0;await answers()!==2&&i<100;i++)await page.waitForTimeout(100);await settled();await press("Not sure, ask another");for(let i=0;await answers()!==3&&i<100;i++)await page.waitForTimeout(100);await settled();assert.equal(saved(),first.length);
 await faces.first().click();await card.getByText("Is this Sam in every picture?").waitFor();assert.equal(saved(),first.length,"A tap alone must not count");
 const extra=card.getByRole("button",{name:/^Sam too, picture/}),offered=await extra.count();if(offered){await extra.first().click();assert.equal(await extra.first().getAttribute("aria-pressed"),"false");}
 await card.screenshot({path:path.join(shots,"check.png")});await press("Yes, this is Sam");await ask.waitFor();await settled();const more=saved();assert.ok(more>first.length);await card.screenshot({path:path.join(shots,"more.png")});
 step="undoing";await press("Undo last answer");await card.getByRole("button",{name:"Find more of Sam"}).waitFor();for(let i=0;now().follows.length!==first.length&&i<40;i++)await page.waitForTimeout(100);assert.equal(now().follows.length,first.length);
 step="checking the page";assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);await page.reload();await card.getByRole("heading",{name:"Find more of Sam"}).waitFor();
 const plays=await page.getByRole("button",{name:/^Yes, count it/}).count();assert.deepEqual(errors,[]);assert.equal(now().events.length,0,"The gallery must not write plays");
 console.log(JSON.stringify({result:"PASS",sortedSec,stretches:first.length,seconds:first.reduce((n,f)=>n+f.endSec-f.startSec,0),offeredTogether:offered,playsOfferedToCheck:plays}));
}catch(error){console.error("Error while "+step+": "+(error instanceof Error?error.message:error));await page?.screenshot({path:path.join(shots,"failed.png")}).catch(()=>{});process.exitCode=1;}
finally{await browser?.close();for(const p of [worker,server])if(p&&p.exitCode===null){p.kill("SIGTERM");await new Promise(r=>{p.once("exit",r);setTimeout(r,4000)});}clearTimeout(limit);rmSync(root,{recursive:true,force:true});}
