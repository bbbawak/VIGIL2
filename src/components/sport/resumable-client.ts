"use client";
type UploadSession={id:string;matchId:string;fileSize:number;chunkBytes:number;chunks:number;received:number[];digests:Record<string,string>;status:"OPEN"|"COMPLETE"|"CANCELLED";videoId?:string};
const url="/api/sport/resumable-upload";
async function request(input:RequestInfo|URL, init?:RequestInit):Promise<UploadSession>{const res=await fetch(input,init);const data=await res.json();if(!res.ok)throw new Error(data.error??"Upload failed");return data.session;}
const post=(body:Record<string,unknown>)=>request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
/** Browser resume on same selected file; only session metadata stored, never video contents. */
export async function uploadResumable(file:File,matchId:string,progress:(message:string)=>void){
 const key=`vigil-upload:${matchId}:${file.name}:${file.size}:${file.lastModified}`;let session:UploadSession|undefined;
 try{const existing=sessionStorage.getItem(key);if(existing)session=await request(`${url}?id=${encodeURIComponent(existing)}`);}catch{/* create a new session if old one no longer exists */}
 if(session?.status==='COMPLETE'){try{sessionStorage.removeItem(key);}catch{}return;}
 if(!session||session.status!=='OPEN'||session.fileSize!==file.size||session.matchId!==matchId){session=await post({action:'begin',matchId,name:file.name,size:file.size,recordingConsent:true});try{sessionStorage.setItem(key,session.id);}catch{}}
 const received=new Set(session.received);for(let i=0;i<session.chunks;i++){
   const blob=file.slice(i*session.chunkBytes,Math.min(file.size,(i+1)*session.chunkBytes));const buffer=await blob.arrayBuffer();const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer))).map(b=>b.toString(16).padStart(2,'0')).join('');
   if(received.has(i)&&session.digests?.[i]===hash){progress(`Checking recording · ${Math.floor((i+1)/session.chunks*100)}%`);continue;}
   if(received.has(i)&&session.digests?.[i]&&session.digests[i]!==hash){try{sessionStorage.removeItem(key);}catch{}throw new Error('Selected recording differs from the saved upload. Select it again to start a fresh upload.');}
   let retries=0;while(true){try{await request(`${url}?${new URLSearchParams({id:session.id,index:String(i)})}`,{method:'PUT',headers:{'x-chunk-sha256':hash},body:buffer});break;}catch(e){if(++retries>=3)throw new Error(`${e instanceof Error?e.message:'Network error'}. Select the same file to resume.`);await new Promise(r=>setTimeout(r,retries*500));}}
   received.add(i);progress(`Uploading recording · ${Math.floor(received.size/session.chunks*100)}%`);
 }progress('Verifying the complete recording…');await post({action:'finish',id:session.id});try{sessionStorage.removeItem(key);}catch{}
}
