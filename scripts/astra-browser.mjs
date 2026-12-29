/** Local UI integration smoke test. Uses a synthetic clip and intercepts the paid API route. */
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";
import { chromium } from "@playwright/test";

const root = mkdtempSync(path.join(tmpdir(), "vigil-astra-browser-"));
const token = randomBytes(32).toString("hex");
const env = { ...process.env, VIGIL_OPERATOR_TOKEN: token, SPORT_VIGIL_PRIVATE_PILOT: "enabled", SPORT_VIGIL_PUBLIC_RELEASE: "disabled",
  SPORT_VIGIL_DATA_FILE: path.join(root,"state.json"), SPORT_VIGIL_UPLOAD_DIR: path.join(root,"uploads"),
  SPORT_VIGIL_JOB_DIR: path.join(root,"jobs"), SPORT_VIGIL_FRAME_DIR: path.join(root,"frames"), VIGIL2_ASTRA_VIDEO: "enabled", OPENAI_API_KEY: "local-test-no-paid-call" };
delete env.SPORT_VIGIL_PUBLIC_ORIGIN;
const port = await new Promise((resolve,reject)=>{const s=net.createServer();s.on("error",reject);s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>resolve(p));});});
const base = "http://127.0.0.1:"+port;
let server,browser;
try {
  const file=path.join(root,"synthetic.mp4");
  execFileSync("ffmpeg",["-y","-v","error","-f","lavfi","-i","color=c=green:s=320x180:r=10","-t","4","-an","-c:v","libx264","-pix_fmt","yuv420p",file]);
  server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:"ignore"});
  for(let i=0;i<80;i++){try{if((await fetch(base+"/login")).ok) break;}catch{} if(i===79)throw Error("Server failed");await new Promise(r=>setTimeout(r,250));}
  const executablePath = process.env.VIGIL_TEST_CHROMIUM || ["/usr/lib/chromium/chromium","/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(existsSync);
  browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{}),args:["--no-sandbox"]});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,acceptDownloads:true});
  const page=await context.newPage();
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto(base+"/login");await page.getByLabel("Operator access token").fill(token);await page.getByRole("button",{name:"Sign in"}).click();await page.waitForURL("**/sport/film");
  const req=context.request;
  const created=await req.post(base+"/api/sport",{data:{action:"create_match",name:"Astra UI fixture"}});assert.equal(created.status(),200);
  const match=(await created.json()).state.matches.find(x=>x.name==="Astra UI fixture");
  const upload=base+"/api/sport/resumable-upload",bytes=readFileSync(file);
  const begin=await req.post(upload,{data:{action:"begin",matchId:match.id,name:"synthetic.mp4",size:bytes.length,recordingConsent:true}});assert.equal(begin.status(),201);
  const session=(await begin.json()).session;
  assert.equal((await req.put(upload+"?id="+session.id+"&index=0",{data:bytes,headers:{"x-chunk-sha256":createHash("sha256").update(bytes).digest("hex"),"content-type":"application/octet-stream"}})).status(),200);
  const finished=await req.post(upload,{data:{action:"finish",id:session.id}});assert.equal(finished.status(),200);
  let mocked=0;
  await page.route("**/api/sport/astra-review",async route=>{
    if(route.request().method()==="GET")return route.continue();
    mocked++;
    const body=route.request().postDataJSON();
    assert.equal(body.authorizedAdultFootage,true);
    assert.equal(body.matchId,match.id);
    await route.fulfill({json:{report:{model:"gpt-6.3-astra",status:"UNVERIFIED",coverage:"SAMPLED_ONLY",startSec:0,endSec:4,
      sampledSeconds:[1,1.5,2],limitations:["Synthetic mock; no soccer accuracy measured."],
      candidates:[{kind:"PASS",tSec:1.5,evidenceSeconds:[1,2],description:"Mock event for UI only.",quality:"REVIEW_REQUIRED"}]}}});
  });
  await page.goto(base+"/sport/match/"+encodeURIComponent(match.id));
  await page.getByRole("heading",{name:"Astra visual review (private pilot)"}).waitFor();
  const action=page.getByRole("button",{name:"Review this interval"});
  assert.equal(await action.isDisabled(),true);
  await page.getByLabel(/I confirm this is adult footage/).check();
  assert.equal(await action.isEnabled(),true);
  await action.click();await page.getByText("Mock event for UI only.").waitFor();assert.equal(mocked,1);
  const download=page.waitForEvent("download");await page.getByRole("button",{name:"Download review JSON"}).click();assert.equal((await download).suggestedFilename(),"vigil-astra-review.json");
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);
  const state=await (await req.get(base+"/api/sport")).json();
  assert.equal(state.state.events.filter(x=>x.matchId===match.id).length,0);
  assert.deepEqual(errors,[]);
  console.log("PASS: mobile-width pilot panel, explicit consent, mocked review result, JSON export, no ledger writes. No live AI request.");
}finally{
  await browser?.close();if(server){server.kill("SIGTERM");await new Promise(r=>{if(server.exitCode!==null)r();else{server.once("exit",r);setTimeout(r,2000).unref();}});}
  rmSync(root,{recursive:true,force:true});
}
