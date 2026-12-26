"use client";
import {useEffect,useState,useRef} from "react";
import type {JobView,TrackingMode} from "@sport-vigil/analysis-jobs";
const labels:Record<JobView["status"],string>={QUEUED:"Waiting for the analysis worker",RUNNING:"Analyzing match",PAUSED:"Analysis paused",FAILED:"Analysis needs attention",CANCELLED:"Analysis cancelled",COMPLETE:"Match samples analyzed"};
export function AnalysisJobPanel({matchId,videoSourceId,disabled,onComplete}:{matchId:string;videoSourceId:string;disabled?:boolean;onComplete:()=>Promise<unknown>}){
 const [dense,setDense]=useState(false);
 const [trackingMode,setTrackingMode]=useState<TrackingMode>("conservative");
 const [jobState,setJobState]=useState<{key:string;job:JobView|null}>();const jobKey=`${matchId}:${videoSourceId}`;const job=jobState?.key===jobKey?jobState.job:null;
 const [error,setError]=useState("");const [pending,setPending]=useState(false);const delivered=useRef("");const callback=useRef(onComplete);
 useEffect(()=>{callback.current=onComplete;},[onComplete]);
 useEffect(()=>{let alive=true;const controller=new AbortController();let timer:ReturnType<typeof setTimeout>;
   const fetchJob=async()=>{try{const res=await fetch(`/api/sport/analysis?${new URLSearchParams({matchId,videoSourceId})}`,{cache:"no-store",signal:controller.signal});const data=await res.json();if(!res.ok)throw new Error(data.error??"Unable to load analysis");if(!alive)return;setJobState({key:jobKey,job:data.job});setError("");if(data.job?.status==="COMPLETE"&&delivered.current!==data.job.id){delivered.current=data.job.id;await callback.current();}}catch(e){if(alive)setError(e instanceof Error?e.message:"Unable to load analysis");}finally{if(alive)timer=setTimeout(fetchJob,3000);}};
   void fetchJob();return()=>{alive=false;controller.abort();clearTimeout(timer);};},[matchId,videoSourceId,jobKey]);
 async function act(action:string){setPending(true);setError("");try{const res=await fetch("/api/sport/analysis",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,matchId,videoSourceId,everySec:dense?.25:.5,trackingMode})});const data=await res.json();if(!res.ok)throw new Error(data.error??"Analysis request failed");setJobState({key:jobKey,job:data.job});}catch(e){setError(e instanceof Error?e.message:"Analysis request failed");}finally{setPending(false);}}
 const locked=disabled||pending;
 return <div className="sport-card" style={{marginTop:".75rem"}}>
   <h3>Analyze this recording</h3>
   {job?<><p role="status" className="sport-meta">{labels[job.status]} · {job.sampled.toLocaleString()} / {job.total.toLocaleString()} samples</p><progress value={job.sampled} max={job.total} style={{width:"100%",accentColor:"#8df5ba"}} aria-label="Analysis sample progress"/>{job.note?<p className="sport-meta">{job.note}</p>:null}</>:<p className="sport-meta">Analyze every half second, or select dense review for short clips. You can leave this page and return later.</p>}
   <div className="sport-form" style={{marginTop:".6rem"}}>
     {!job||job.status==="CANCELLED"?<label className="sport-meta">Tracking mode <select value={trackingMode} disabled={locked} onChange={e=>setTrackingMode(e.target.value as TrackingMode)}><option value="conservative">Conservative (recommended)</option><option value="motion-review">Experimental motion-assisted review</option></select></label>:null}
     {!job||job.status==="CANCELLED"?<label className="sport-meta"><input type="checkbox" checked={dense} onChange={e=>setDense(e.target.checked)} disabled={locked}/> Dense review (quarter-second sampling, maximum five minutes)</label>:null}
     {!job||job.status==="CANCELLED"?<button type="button" className="sport-btn" disabled={locked} onClick={()=>void act("queue")}>Start analysis</button>:null}
     {job&&["QUEUED","RUNNING"].includes(job.status)?<><button type="button" className="sport-btn" disabled={locked} onClick={()=>void act("pause")}>Pause</button><button type="button" className="sport-btn" disabled={locked} onClick={()=>void act("cancel")}>Cancel</button></>:null}
     {job&&["PAUSED","FAILED"].includes(job.status)?<><button type="button" className="sport-btn" disabled={locked} onClick={()=>void act("resume")}>Resume</button><button type="button" className="sport-btn" disabled={locked} onClick={()=>void act("cancel")}>Cancel</button></>:null}
   </div>{error?<p role="alert" className="sport-meta">{error}</p>:null}
 </div>;
}
