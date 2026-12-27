import { logAccess } from "@sport-vigil/access-log";
import { forAccount } from "@/lib/auth";
import {beginUpload,saveUploadChunk,uploadStatus,finishUpload,cancelUpload,CHUNK_BYTES} from "@sport-vigil/resumable-upload";
export const runtime="nodejs";
export const maxDuration=300;
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
async function get(req:Request){try{return reply({session:uploadStatus(new URL(req.url).searchParams.get('id')??'')});}catch{return reply({error:"Upload session not found"},404);}}
async function post(req:Request){try{const body=await req.json();if(body.action==='begin'){if(body.recordingConsent!==true)return reply({error:"Confirm upload permission."},403);return reply({session:beginUpload(String(body.matchId??''),String(body.name??''),body.size)},201);}if(body.action==='finish'){const done=finishUpload(String(body.id??''));logAccess("VIDEO_ADDED",done.videoId);return reply({session:done});}if(body.action==='cancel')return reply({session:cancelUpload(String(body.id??''))});return reply({error:"Invalid upload action"},400);}catch(e){return reply({error:e instanceof Error?e.message:"Upload failed"},409);}}
async function put(req:Request){try{const params=new URL(req.url).searchParams;if(!params.has('index')||!req.body)return reply({error:'Missing chunk index or body'},400);const size=Number(req.headers.get('content-length')??0);if(size>CHUNK_BYTES)return reply({error:"Chunk too large"},413);const reader=req.body.getReader();const pieces:Buffer[]=[];let total=0;try{while(true){const r=await reader.read();if(r.done)break;total+=r.value.byteLength;if(total>CHUNK_BYTES){await reader.cancel();return reply({error:"Chunk too large"},413);}pieces.push(Buffer.from(r.value));}}finally{reader.releaseLock();}const data=Buffer.concat(pieces,total);return reply({session:saveUploadChunk(params.get('id')??'',Number(params.get('index')),data,req.headers.get('x-chunk-sha256')??'')});}catch(e){return reply({error:e instanceof Error?e.message:"Chunk failed"},409);}}

export const GET = forAccount(get);
export const POST = forAccount(post);
export const PUT = forAccount(put);
