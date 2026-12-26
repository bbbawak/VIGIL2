import {spawn, type ChildProcessWithoutNullStreams} from "node:child_process";
import path from "node:path";
import {existsSync} from "node:fs";
import {keepAwakeWhile} from "../keep-awake";
type Reply={status:number;body:unknown};
let child:ChildProcessWithoutNullStreams|undefined;
let pending:{resolve:(value:Reply)=>void;reject:(error:Error)=>void;timer:ReturnType<typeof setTimeout>}|undefined;
let buffer="";
let idle:ReturnType<typeof setTimeout>|undefined;
const LIMIT=25*1024*1024;
function stop(c:ChildProcessWithoutNullStreams|undefined=child){
 if(!c)return;if(child===c){child=undefined;buffer="";if(idle)clearTimeout(idle);idle=undefined;if(pending){const p=pending;pending=undefined;clearTimeout(p.timer);p.reject(new Error("Local inference process stopped"));}}if(c.exitCode===null&&c.signalCode===null){c.kill("SIGTERM");const force=setTimeout(()=>{if(c.exitCode===null&&c.signalCode===null)c.kill("SIGKILL");},2000);force.unref();}
}
export function closeWorkerTransport(){stop();}
/** D-FINE when it is set up, otherwise the original detector. Both answer the same requests. */
export function detectorProcess(env:Record<string,string|undefined>=process.env){
 const dfine=env.VIGIL2_DETECTOR==="dfine";
 return {python:dfine?env.VIGIL2_DETECTOR_PYTHON:env.SPORT_VIGIL_PYTHON,script:path.join(process.cwd(),"scripts",dfine?"detector-bridge.py":"cv-bridge.py")};
}
function start(){
 const {python,script}=detectorProcess();
 if(!python||!path.isAbsolute(python)||!existsSync(python)||!existsSync(script))throw new Error("Configure the local Python runtime and bridge.");
 const c=spawn(python,["-u",script],{cwd:process.cwd(),env:{...process.env,PYTHONDONTWRITEBYTECODE:"1",YOLO_AUTOINSTALL:"false"},stdio:["pipe","pipe","pipe"]});
 child=c;buffer="";keepAwakeWhile(c.pid);
 c.stderr.resume(); // Never log model input or uncaught payloads.
 c.on("error",()=>stop(c));c.stdin.on("error",()=>stop(c));c.on("exit",()=>stop(c));
 c.stdout.setEncoding("utf8");c.stdout.on("data",(chunk:string)=>{
  if(child!==c)return;buffer+=chunk;if(buffer.length>LIMIT){stop(c);return;}
  const index=buffer.indexOf("\n");if(index<0)return;
  if(!pending||buffer.slice(index+1).trim()){stop(c);return;}
  let reply:Reply;try{reply=JSON.parse(buffer.slice(0,index));if(!Number.isInteger(reply.status)||!("body" in reply))throw new Error();}catch{stop(c);return;}
  buffer="";const p=pending;pending=undefined;clearTimeout(p.timer);p.resolve(reply);idle=setTimeout(()=>stop(c),15000);idle.unref();
 });
 return c;
}
export function isStdioWorker(){return process.env.SPORT_VIGIL_DETECTOR_TRANSPORT==="stdio";}
export function requestStdio(endpoint:"/detect"|"/sport-reid",body:unknown,timeoutMs=120000):Promise<Reply>{
 if(pending)return Promise.reject(new Error("Local inference process is busy; retry."));
 const line=JSON.stringify({endpoint,body})+"\n";if(Buffer.byteLength(line)>LIMIT)return Promise.reject(new Error("Local inference request too large"));
 if(idle)clearTimeout(idle);const c=child??start();
 return new Promise((resolve,reject)=>{const timer=setTimeout(()=>stop(c),timeoutMs);pending={resolve,reject,timer};c.stdin.write(line,(error)=>{if(error)stop(c);});});
}
