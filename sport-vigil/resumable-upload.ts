import {randomUUID,createHash} from "node:crypto";
import {existsSync,readFileSync,statSync,statfsSync,mkdirSync,writeFileSync,renameSync,openSync,closeSync,readSync,writeSync,fsyncSync,rmSync} from "node:fs";
import path from "node:path";
import {atomicJson,withLocalFileLock} from "./atomic-files";
import {sportUploadDir} from "./uploads";
import {getSportState} from "./store";
import {probeVideo} from "./decode";
import {attachVideoSource} from "./match";
import {currentAccount,OWNER} from "./family";
import {storageUsed} from "./privacy";
export const CHUNK_BYTES=8*1024*1024;
export const MAX_RESUMABLE_BYTES=4*1024*1024*1024;
type Session={id:string;matchId:string;name:string;extension:string;size:number;chunks:number;received:number[];digests:Record<string,string>;createdAt:number;status:"OPEN"|"COMPLETE"|"CANCELLED";videoId?:string};
const view=(s:Session)=>({id:s.id,matchId:s.matchId,fileSize:s.size,chunkBytes:CHUNK_BYTES,chunks:s.chunks,received:s.received,digests:s.digests??{},status:s.status,videoId:s.videoId});
function root(){return path.join(sportUploadDir(),".resumable");}
function sessionFile(id:string){if(!/^[a-f0-9-]{36}$/.test(id))throw new Error("Invalid upload session");return path.join(root(),id,"session.json");}
function session(id:string){const file=sessionFile(id);if(!existsSync(file))throw new Error("Upload session not found");return JSON.parse(readFileSync(file,"utf8")) as Session;}
function chunk(id:string,index:number){return path.join(path.dirname(sessionFile(id)),`${index}.part`);}
function needOpen(s:Session){if(s.status!=="OPEN")throw new Error("Upload is no longer open");}
export function beginUpload(matchId:string,name:string,size:number){
 if(!getSportState().matches.some(m=>m.id===matchId))throw new Error("Match not found");
 if(!Number.isSafeInteger(size)||size<1||size>MAX_RESUMABLE_BYTES)throw new Error("Choose a recording no larger than 4 GiB.");
 const extension=path.extname(name).toLowerCase();if(![".mp4",".webm",".mov",".m4v"].includes(extension))throw new Error("Unsupported video format");
 const allowed=Number(process.env.VIGIL2_FAMILY_STORAGE_GB??20)*1024**3;if(currentAccount().familyId!==OWNER&&storageUsed()+size>allowed)throw new Error("Your family's storage is full. Delete an old game first.");
 mkdirSync(root(),{recursive:true,mode:0o700});const fs=statfsSync(root());if(fs.bavail*fs.bsize<2*size+128*1024*1024)throw new Error("Insufficient local disk space for this upload.");
 const id=randomUUID(),s:Session={id,matchId,name:path.basename(name).slice(0,160),extension,size,chunks:Math.ceil(size/CHUNK_BYTES),received:[],digests:{},createdAt:Date.now(),status:"OPEN"};atomicJson(sessionFile(id),s);return view(s);
}
export function uploadStatus(id:string){return view(session(id));}
export function saveUploadChunk(id:string,index:number,data:Buffer,digest:string){const file=sessionFile(id);return withLocalFileLock(file,()=>{const s=session(id);needOpen(s);if(!Number.isInteger(index)||index<0||index>=s.chunks)throw new Error("Invalid chunk index");const size=Math.min(CHUNK_BYTES,s.size-index*CHUNK_BYTES);if(data.length!==size||createHash("sha256").update(data).digest("hex")!==digest)throw new Error("Chunk checksum or size mismatch");const dst=chunk(id,index);
 if(existsSync(dst)){if(createHash("sha256").update(readFileSync(dst)).digest("hex")!==digest)throw new Error("Chunk conflicts with a previous upload");}else{const tmp=dst+"."+randomUUID()+".tmp";try{const fd=openSync(tmp,"wx",0o600);try{writeFileSync(fd,data);fsyncSync(fd);}finally{closeSync(fd);}renameSync(tmp,dst);}finally{rmSync(tmp,{force:true});}}
 s.digests??={};s.digests[index]=digest;if(!s.received.includes(index)){s.received.push(index);s.received.sort((a,b)=>a-b);}atomicJson(file,s);return view(s);});}
export function cancelUpload(id:string){const file=sessionFile(id);return withLocalFileLock(file,()=>{const s=session(id);needOpen(s);s.status="CANCELLED";atomicJson(file,s);for(const i of s.received)rmSync(chunk(id,i),{force:true});return view(s);});}
export function finishUpload(id:string){const file=sessionFile(id);return withLocalFileLock(file,()=>{const s=session(id);if(s.status==="COMPLETE")return view(s);needOpen(s);if(s.received.length!==s.chunks)throw new Error("Upload is incomplete");const dst=path.join(sportUploadDir(),`resumable-${id}${s.extension}`);const prior=getSportState().videoSources.find(v=>v.storagePath===dst&&v.matchId===s.matchId);
 if(prior){s.status="COMPLETE";s.videoId=prior.id;atomicJson(file,s);for(let i=0;i<s.chunks;i++)rmSync(chunk(id,i),{force:true});return view(s);}
 const tmp=dst+".assembling";rmSync(tmp,{force:true});const out=openSync(tmp,"wx",0o600);try{let bytes=0;const buffer=Buffer.allocUnsafe(1024*1024);for(let i=0;i<s.chunks;i++){const part=chunk(id,i);const expected=Math.min(CHUNK_BYTES,s.size-i*CHUNK_BYTES);if(statSync(part).size!==expected)throw new Error("Upload chunk incomplete");const fd=openSync(part,"r");const hash=createHash("sha256");try{let n;while((n=readSync(fd,buffer,0,buffer.length,null))>0){hash.update(buffer.subarray(0,n));let offset=0;while(offset<n)offset+=writeSync(out,buffer,offset,n-offset);bytes+=n;}if(hash.digest("hex")!==s.digests?.[i])throw new Error("Stored chunk failed checksum verification");}finally{closeSync(fd);}}if(bytes!==s.size)throw new Error("Incorrect final upload size");fsyncSync(out);}catch(error){rmSync(tmp,{force:true});throw error;}finally{closeSync(out);}
 const probe=probeVideo(tmp);if(probe.error||!probe.width||!probe.height||!probe.durationSec){rmSync(tmp,{force:true});throw new Error("Uploaded recording is not a readable, duration-known video");}
 renameSync(tmp,dst);const video=attachVideoSource({matchId:s.matchId,label:s.name,storagePath:dst,durationSec:probe.durationSec,width:probe.width,height:probe.height,frameRate:probe.frameRate});s.status="COMPLETE";s.videoId=video.id;atomicJson(file,s);for(let i=0;i<s.chunks;i++)rmSync(chunk(id,i),{force:true});return view(s);});}
