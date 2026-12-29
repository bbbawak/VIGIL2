import { it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { GET, POST } from "../src/app/api/sport/astra-review/route";
import { familySession, sessionValue } from "../src/lib/auth";
import { createInvite, useCode } from "./accounts";
import { OWNER } from "./family";
import { getSportState, mutateSport } from "./store";

it("private operator pilot refuses families, cross-origin, missing consent, mismatched video; real decoder plus mock API leaves ledger unchanged", async () => {
  const dir = mkdtempSync(path.join(tmpdir(),"vigil-astra-route-"));
  const saved = {...process.env}, oldFetch = globalThis.fetch;
  try {
    Object.assign(process.env,{SPORT_VIGIL_DATA_FILE:path.join(dir,"state.json"),VIGIL_OPERATOR_TOKEN:"test-operator-token-12345678901234567890",SPORT_VIGIL_PRIVATE_PILOT:"enabled",OPENAI_API_KEY:"mock-never-sent"});
    delete process.env.SPORT_VIGIL_PUBLIC_ORIGIN; delete process.env.SPORT_VIGIL_PUBLIC_RELEASE; delete process.env.VIGIL2_ASTRA_VIDEO;
    const owner="vigil_op="+sessionValue();
    const family=useCode({code:createInvite({familyId:OWNER}),email:"astra-family@example.com",name:"Test family",password:"correct horse family",consent:true});
    const familyCookie="vigil_op="+familySession(family);
    const get=(cookie:string)=>new Request("http://localhost/api/sport/astra-review",{headers:{cookie}});
    const post=(body:unknown,cookie=owner,origin="http://localhost")=>new Request("http://localhost/api/sport/astra-review",{method:"POST",headers:{cookie,origin,host:"localhost","Content-Type":"application/json"},body:JSON.stringify(body)});
    const valid={matchId:"m",videoSourceId:"v",startSec:0,durationSec:2,authorizedAdultFootage:true};
    assert.equal((await GET(get(""))).status,401);
    assert.equal((await (await GET(get(owner))).json()).enabled,false);
    assert.equal((await POST(post(valid))).status,403);
    process.env.VIGIL2_ASTRA_VIDEO="enabled";
    assert.equal((await (await GET(get(familyCookie))).json()).enabled,false);
    assert.equal((await POST(post(valid,familyCookie))).status,403);
    assert.equal((await POST(post(valid,owner,"https://elsewhere.example"))).status,403);
    assert.equal((await POST(post({...valid,authorizedAdultFootage:false}))).status,400);
    assert.equal((await POST(post(valid))).status,404);
    const source=path.join(dir,"clip.mp4");
    execFileSync("ffmpeg",["-y","-v","error","-f","lavfi","-i","color=c=green:s=320x240:r=10","-t","2","-c:v","mpeg4",source]);
    mutateSport(s=>{s.videoSources.push({id:"v",matchId:"m",label:"fixture",storagePath:source} as never);});
    const before=JSON.stringify(getSportState());
    let calls=0;
    globalThis.fetch=async (url,init)=>{
      assert.equal(url,"https://api.openai.com/v1/responses");
      const body=JSON.parse(String(init?.body));
      assert.ok(!JSON.stringify(body).includes(source));
      const videoId=body.input[0].content[0].video_id;
      if (calls++===0) return Response.json({output:[{type:"video_read_call",video_id:videoId,call_id:"read",start_seconds:0,end_seconds:1,modalities:["frames"],frames:{fps:2,size:{width:128,height:96}}}]});
      const frames=body.input.at(-1).output.frames;
      assert.equal(frames.length,2);
      assert.match(frames[0].image_url,/^data:image\/jpeg;base64,/);
      return Response.json({status:"completed",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify({candidates:[],limitations:["Synthetic non-soccer fixture."]})}]}]});
    };
    const result=await POST(post(valid));
    assert.equal(result.status,200);
    assert.equal((await result.json()).report.status,"UNVERIFIED");
    assert.equal(calls,2);
    assert.equal(JSON.stringify(getSportState()),before);
  } finally {
    globalThis.fetch=oldFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env,saved);
    rmSync(dir,{recursive:true,force:true});
  }
});
