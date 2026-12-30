import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { it } from "node:test";
import { detectorConfiguration } from "./adapters/detector-readiness";
import { GET, POST } from "../src/app/api/sport/analysis/route";
import { sessionValue } from "../src/lib/auth";
import { mutateSport } from "./store";

it("reports missing executable, missing player/ball weights and invalid calibration without disclosing paths", () => {
  const dir=mkdtempSync(path.join(tmpdir(),"private-detector-"));
  const env={SPORT_VIGIL_PYTHON:path.join(dir,"missing"), VIGIL2_DETECTOR_DIR:dir};
  try {
    assert.match(detectorConfiguration({}).message,/not configured/);
    assert.match(detectorConfiguration(env).message,/executable/);
    env.SPORT_VIGIL_PYTHON=process.execPath;
    assert.match(detectorConfiguration(env).message,/player model/);
    for (const name of ["players","ball"]) {
      mkdirSync(path.join(dir,name));
      for (const file of ["config.json","preprocessor_config.json","model.safetensors"]) writeFileSync(path.join(dir,name,file),"fixture only");
      if(name==="players") assert.match(detectorConfiguration(env).message,/ball model/);
    }
    assert.match(detectorConfiguration(env).message,/threshold/);
    for (const invalid of ["not json",'{"score":0}', '{"score":0.5,"average":1}', '{"score":true}']) {
      writeFileSync(path.join(dir,"ball","threshold.json"),invalid);
      const result=detectorConfiguration(env);assert.equal(result.status,"BLOCKED");assert.ok(!result.message.includes(dir));
    }
    writeFileSync(path.join(dir,"ball","threshold.json"),'{"score":0.5,"average":0.2}');
    assert.equal(detectorConfiguration(env).status,"CONFIGURED");
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

it("authenticated missing-model state refuses queue and resume but does not create a fake job", async()=>{
  const dir=mkdtempSync(path.join(tmpdir(),"vigil-config-route-")),saved={...process.env};
  try {
    Object.assign(process.env,{SPORT_VIGIL_DATA_FILE:path.join(dir,"state.json"),SPORT_VIGIL_JOB_DIR:path.join(dir,"jobs"),VIGIL_OPERATOR_TOKEN:"test-operator-token-12345678901234567890",SPORT_VIGIL_PRIVATE_PILOT:"enabled"});
    delete process.env.SPORT_VIGIL_PYTHON;delete process.env.VIGIL2_DETECTOR_DIR;
    mutateSport(s=>{s.videoSources.push({id:"v",matchId:"m",label:"fixture",storagePath:path.join(dir,"clip.mp4")} as never);});
    const url="http://localhost/api/sport/analysis",cookie="vigil_op="+sessionValue();
    const get=()=>new Request(url+"?matchId=m&videoSourceId=v",{headers:{cookie}});
    assert.equal((await GET(new Request(url+"?matchId=m&videoSourceId=v"))).status,401);
    const first=await (await GET(get())).json();assert.equal(first.detector.status,"BLOCKED");assert.equal(first.job,null);
    for(const action of ["queue","resume"]){
      const response=await POST(new Request(url,{method:"POST",headers:{cookie,"Content-Type":"application/json"},body:JSON.stringify({action,matchId:"m",videoSourceId:"v"})}));
      assert.equal(response.status,503);assert.match((await response.json()).error,/not configured/);
    }
    assert.equal((await(await GET(get())).json()).job,null);
  } finally {
    for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];
    Object.assign(process.env,saved);rmSync(dir,{recursive:true,force:true});
  }
});
