import { forAccount } from "@/lib/auth";
import { detectorConfiguration } from "@sport-vigil/adapters/detector-readiness";
import { controlAnalysis, getAnalysisJob, queueAnalysis } from "@sport-vigil/analysis-jobs";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const response=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
async function get(request:Request){
  const params=new URL(request.url).searchParams;
  const matchId=params.get("matchId"),videoSourceId=params.get("videoSourceId");
  if(!matchId||!videoSourceId)return response({error:"Match and video are required."},400);
  try{return response({job:getAnalysisJob(matchId,videoSourceId)??null,detector:detectorConfiguration()});}catch{return response({error:"Analysis not available for this video."},404);}
}
async function post(request:Request){
  const body=await request.json().catch(()=>null);
  if(!body||typeof body.matchId!=="string"||typeof body.videoSourceId!=="string")return response({error:"Match and video are required."},400);
  try{
    if(body.action==="queue"||body.action==="resume"){
      getAnalysisJob(body.matchId,body.videoSourceId); // validate the recording belongs to this account first
      const detector=detectorConfiguration();
      if(detector.status==="BLOCKED")return response({error:detector.message,detector},503);
    }
    if(body.action==="queue")return response({job:queueAnalysis(body.matchId,body.videoSourceId,body.everySec??.5,body.trackingMode??"conservative")},202);
    if(["pause","resume","cancel"].includes(body.action))return response({job:controlAnalysis(body.matchId,body.videoSourceId,body.action)});
    return response({error:"Unknown analysis action."},400);
  }catch(error){return response({error:error instanceof Error?error.message:"Analysis request failed"},409);}
}

export const GET = forAccount(get);
export const POST = forAccount(post);
