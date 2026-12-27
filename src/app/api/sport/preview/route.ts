import { forAccount } from "@/lib/auth";
import {runPreview} from "@sport-vigil/preview-target";
export const runtime="nodejs";
export const maxDuration=30;
async function post(request:Request){
  if(Number(request.headers.get("content-length")??0)>1_500_000)return Response.json({error:"Preview frame too large"},{status:413});
  try{const text=await request.text();if(text.length>1_500_000)return Response.json({error:"Preview frame too large"},{status:413});const body=JSON.parse(text);return Response.json(await runPreview({matchId:String(body.matchId??""),imageB64:body.imageB64,previousPreviewId:body.previousPreviewId===undefined?undefined:String(body.previousPreviewId)}));}
  catch(error){return Response.json({error:error instanceof Error?error.message:"Preview unavailable"},{status:400});}
}

export const POST = forAccount(post);
