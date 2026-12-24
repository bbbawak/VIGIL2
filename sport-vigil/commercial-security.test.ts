import assert from "node:assert/strict";
import {it} from "node:test";
import {mkdtempSync,rmSync} from "node:fs";
import path from "node:path";
import {tmpdir} from "node:os";
import {sessionValue,isValidSession,SESSION_MAX_AGE} from "../src/lib/auth";
import {pilotConfigured} from "../src/lib/private-pilot";
import {tryPilotLogin} from "../src/lib/pilot-login-limit";
import {POST as login} from "../src/app/api/auth/login/route";
import {POST as logout} from "../src/app/api/auth/logout/route";
import {proxy} from "../src/proxy";
import {NextRequest} from "next/server";
const request=(token:string)=>new Request("http://localhost/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json","host":"localhost","origin":"http://localhost"},body:JSON.stringify({token})});
it("signed session expires server-side, tamper and future issue rejected, token rotation revokes",()=>{
 const old=process.env.VIGIL_OPERATOR_TOKEN;process.env.VIGIL_OPERATOR_TOKEN="private-test-operator-token-123456789";
 try{const now=100000,one=sessionValue(undefined,now),two=sessionValue(undefined,now);assert.notEqual(one,two);assert.equal(isValidSession(one,now),true);assert.equal(isValidSession(one,now+SESSION_MAX_AGE),false);assert.equal(isValidSession(one,now-1),false);assert.equal(isValidSession(one.slice(0,-1)+(one.endsWith("a")?"b":"a"),now),false);assert.equal(isValidSession("legacy",now),false);process.env.VIGIL_OPERATOR_TOKEN="rotated-private-test-token-123456789";assert.equal(isValidSession(one,now),false);}finally{if(old===undefined)delete process.env.VIGIL_OPERATOR_TOKEN;else process.env.VIGIL_OPERATOR_TOKEN=old;}
});
it("persistent failed login limiter, logout cookie removal and fail-closed public release",async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),"vigil-security-"));
 Object.assign(process.env,{SPORT_VIGIL_DATA_FILE:path.join(dir,"state.json"),SPORT_VIGIL_PRIVATE_PILOT:"enabled",VIGIL_OPERATOR_TOKEN:"private-test-operator-token-123456789"});
 delete process.env.SPORT_VIGIL_PUBLIC_ORIGIN;delete process.env.SPORT_VIGIL_PUBLIC_RELEASE;
 try{
  assert.equal(pilotConfigured(),true);assert.equal((await login(request(process.env.VIGIL_OPERATOR_TOKEN!))).status,200);
  for(let i=0;i<5;i++)assert.equal((await login(request("incorrect"))).status,401);
  assert.equal((await login(request(process.env.VIGIL_OPERATOR_TOKEN!))).status,429);
  assert.equal(tryPilotLogin(true,Date.now()+300001),"accepted");
  const signedOut=await logout(new Request("http://localhost/api/auth/logout",{method:"POST"}));assert.match(signedOut.headers.get("set-cookie")??"",/Max-Age=0/i);
  process.env.SPORT_VIGIL_PUBLIC_RELEASE="enabled";assert.equal(pilotConfigured(),false);assert.equal((await login(request(process.env.VIGIL_OPERATOR_TOKEN!))).status,503);assert.equal(proxy(new NextRequest("http://localhost/api/sport")).status,503);
  delete process.env.SPORT_VIGIL_PUBLIC_RELEASE;process.env.SPORT_VIGIL_PUBLIC_ORIGIN="https://public.example.com";assert.equal(pilotConfigured(),false);
 }finally{for(const key of ["SPORT_VIGIL_DATA_FILE","SPORT_VIGIL_PRIVATE_PILOT","VIGIL_OPERATOR_TOKEN","SPORT_VIGIL_PUBLIC_RELEASE","SPORT_VIGIL_PUBLIC_ORIGIN"])delete process.env[key];rmSync(dir,{recursive:true,force:true});}
});
