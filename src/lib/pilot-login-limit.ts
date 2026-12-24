import {existsSync,readFileSync} from "node:fs";
import path from "node:path";
import {atomicJson,withLocalFileLock} from "@sport-vigil/atomic-files";
import {sportDataFile} from "@sport-vigil/store";
const MAX_FAILURES=5,WINDOW_MS=5*60*1000;
export function tryPilotLogin(valid:boolean,now=Date.now()):"accepted"|"invalid"|"limited"{
 const file=path.join(path.dirname(sportDataFile()),"operator-login-rate.json");
 return withLocalFileLock(file,()=>{
  let state={since:now,failures:0};
  if(existsSync(file)){const raw=JSON.parse(readFileSync(file,"utf8"));if(!Number.isFinite(raw.since)||!Number.isInteger(raw.failures)||raw.failures<0)throw Error("Login limiter unavailable");if(raw.since<=now&&now-raw.since<WINDOW_MS)state=raw;}
  if(state.failures>=MAX_FAILURES)return "limited";
  if(valid){if(state.failures)atomicJson(file,{since:now,failures:0});return "accepted";}
  state.failures++;atomicJson(file,state);return "invalid";
 });
}
