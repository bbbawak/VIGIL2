import {NextResponse} from "next/server";
import {signIn} from "@sport-vigil/accounts";
import {logAccess} from "@sport-vigil/access-log";
import {OWNER} from "@sport-vigil/family";
import {familySession,isValidOperatorSecret,SESSION_COOKIE,sessionValue,sessionCookieOptions} from "@/lib/auth";
import {pilotConfigured} from "@/lib/private-pilot";
import {tryPilotLogin} from "@/lib/pilot-login-limit";
import {isSameOrigin} from "@/lib/same-origin";
export const runtime="nodejs";
export async function POST(request:Request){
 const reply=(body:unknown,status:number)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
 if(!pilotConfigured())return reply({error:"Private operator access is not configured."},503);
 if(!isSameOrigin(request.headers))return reply({error:"Cross-site request refused."},403);
 const body=await request.json().catch(()=>null);
 const limited=()=>Response.json({error:"Too many attempts; wait five minutes."},{status:429,headers:{"Retry-After":"300","Cache-Control":"no-store"}});
 const enter=(value:string)=>{const res=NextResponse.json({ok:true},{headers:{"Cache-Control":"no-store"}});res.cookies.set(SESSION_COOKIE,value,sessionCookieOptions(request));return res;};
 if(body&&typeof body.email==="string"&&typeof body.password==="string"){
  if(body.email.length>200||body.password.length>200)return reply({error:"Email or password is wrong."},401);
  try{
   const account=signIn(body.email,body.password);
   if(account==="limited")return limited();
   if(account==="invalid")return reply({error:"Email or password is wrong."},401);
   logAccess("SIGN_IN",undefined,{familyId:account.familyId,accountId:account.id});return enter(familySession(account));
  }catch{return reply({error:"Login temporarily unavailable."},503);}
 }
 let decision;try{decision=tryPilotLogin(Boolean(body&&typeof body.token==="string"&&body.token.length<=1024&&isValidOperatorSecret(body.token)));}catch{return reply({error:"Login temporarily unavailable."},503);}
 if(decision==="limited")return limited();
 if(decision!=="accepted")return reply({error:"Invalid token"},401);
 logAccess("SIGN_IN",undefined,{familyId:OWNER,accountId:OWNER});return enter(sessionValue());
}
