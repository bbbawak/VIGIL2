/** Two families on a phone-sized screen: invite, join, add a player, stay apart, delete everything.
 * node scripts/families-browser.mjs [SCREENSHOT_DIR]   Uses throwaway state and made-up people. */
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {existsSync,mkdirSync,mkdtempSync,readdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn} from "node:child_process";
import {chromium} from "@playwright/test";
const shots=process.argv[2],root=mkdtempSync(path.join(tmpdir(),"vigil2-families-browser-")),token=randomBytes(32).toString("hex");
if(shots)mkdirSync(shots,{recursive:true});
const env={...process.env,SPORT_VIGIL_PRIVATE_PILOT:"enabled",VIGIL_OPERATOR_TOKEN:token,VIGIL_WORKER_TOKEN:randomBytes(32).toString("hex"),SPORT_VIGIL_DATA_FILE:path.join(root,"state.json"),SPORT_VIGIL_UPLOAD_DIR:path.join(root,"uploads"),SPORT_VIGIL_JOB_DIR:path.join(root,"jobs"),SPORT_VIGIL_FRAME_DIR:path.join(root,"frames"),SPORT_VIGIL_PUBLIC_RELEASE:"disabled"};
delete env.SPORT_VIGIL_PUBLIC_ORIGIN;
const port=await new Promise((ok,no)=>{const s=net.createServer();s.on("error",no);s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>ok(p))})}),base="http://127.0.0.1:"+port;
let server,browser,page,step="starting";
try{
 server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:"ignore"});
 for(let i=0;;i++){try{if((await fetch(base+"/login")).ok)break}catch{}if(i>80)throw Error("Next did not start");await new Promise(r=>setTimeout(r,250));}
 const chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
 browser=await chromium.launch({headless:true,...(existsSync(chrome)?{executablePath:chrome}:{})});
 const errors=[],open=async()=>{const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});const p=await context.newPage();p.setDefaultTimeout(15_000);p.on("pageerror",e=>errors.push(e.message));p.on("dialog",d=>d.accept());return p;};
 const fits=async p=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1&&window.innerWidth<=391),true,"Wider than a phone while "+step);
 const shot=(p,name)=>shots?p.screenshot({path:path.join(shots,name),fullPage:true}):undefined;
 step="owner signing in";const owner=page=await open();await owner.goto(base+"/login");await fits(owner);await shot(owner,"1-login.png");
 await owner.getByLabel("Operator access token").fill(token);await owner.getByRole("button",{name:"Sign in",exact:true}).click();await owner.waitForURL("**/sport/film");
 const invite=async()=>{await owner.goto(base+"/sport/account");await owner.getByRole("button",{name:"Invite a family"}).click();return (await owner.locator("code").textContent()).trim();};
 const join=async(name)=>{step=name+" joining";const code=await invite();const p=page=await open();await p.goto(base+"/join");await fits(p);await p.getByLabel("Invite or reset code").fill(code);await p.getByLabel(/^Your name/).fill(name);await p.getByLabel("Email").fill(name.toLowerCase()+"@example.com");await p.getByLabel(/^New password/).fill("test password "+name);await p.getByLabel(/I am 18 or older/).check();await p.getByRole("button",{name:"Save and open VIGIL2"}).click();await p.waitForURL("**/sport/film");
  await p.getByRole("link",{name:"Add a player"}).click();await p.getByPlaceholder("Player name").fill(name+" Junior");await p.getByRole("button",{name:"Add player"}).click();await p.locator("#players").getByText(name+" Junior").waitFor();await fits(p);return p;};
 const ann=await join("Ann"),bob=await join("Bob");
 step="checking families stay apart";const text=async p=>JSON.stringify(await (await p.context().request.get(base+"/api/sport")).json());
 assert.match(await text(ann),/Ann Junior/);assert.doesNotMatch(await text(ann),/Bob Junior/);assert.doesNotMatch(await text(bob),/Ann Junior/);assert.doesNotMatch(await text(owner),/Junior/);
 step="signing in again";await ann.getByRole("button",{name:"Sign out"}).click();await ann.waitForURL("**/login");await ann.getByLabel("Email").fill("ann@example.com");await ann.getByLabel("Password",{exact:true}).fill("wrong password");await ann.getByRole("button",{name:"Continue"}).click();await ann.locator('.login-card [role="alert"]').waitFor();await ann.getByLabel("Password",{exact:true}).fill("test password Ann");await ann.getByRole("button",{name:"Continue"}).click();await ann.waitForURL("**/sport/film");
 step="reading the account page";page=ann;await ann.goto(base+"/sport/account");await ann.getByText("Ann Junior").waitFor();await fits(ann);await shot(ann,"2-account.png");
 step="deleting a player";await ann.getByRole("button",{name:"Delete player Ann Junior"}).click();await ann.getByText("Ann Junior was deleted.").waitFor();assert.doesNotMatch(await text(ann),/Ann Junior/);
 step="deleting a family";assert.equal(readdirSync(path.join(root,"families")).length,2);await ann.getByLabel("Type DELETE to confirm").fill("DELETE");await ann.getByRole("button",{name:"Delete everything"}).click();await ann.waitForURL("**/login");
 assert.equal((await ann.context().request.get(base+"/api/sport")).status(),401);assert.equal(readdirSync(path.join(root,"families")).length,1);assert.match(await text(bob),/Bob Junior/);
 step="owner reading families";page=owner;await owner.goto(base+"/sport/account");await owner.getByText("Bob's family").waitFor();assert.equal(await owner.getByText("ann@example.com").count(),0);await shot(owner,"3-owner.png");
 assert.deepEqual(errors,[]);console.log(JSON.stringify({result:"PASS",families:2,phoneWidth:390}));
}catch(error){console.error("Error while "+step+": "+(error instanceof Error?error.message:error));if(shots)await page?.screenshot({path:path.join(shots,"failed.png"),fullPage:true}).catch(()=>{});process.exitCode=1;}finally{
 await browser?.close();if(server&&server.exitCode===null){server.kill("SIGTERM");await new Promise(r=>{server.once("exit",r);setTimeout(r,2000).unref()})}
 rmSync(root,{recursive:true,force:true});
}
