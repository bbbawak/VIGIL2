import {NextResponse} from "next/server";
import {isValidOperatorSecret,SESSION_COOKIE,sessionValue,sessionCookieOptions} from "@/lib/auth";
import {pilotConfigured} from "@/lib/private-pilot";
import {tryPilotLogin} from "@/lib/pilot-login-limit";
export const runtime="nodejs";
export async function POST(request:Request){
 const reply=(body:unknown,status:number)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
 if(!pilotConfigured())return reply({error:"Private operator access is not configured."},503);
 const origin=request.headers.get("origin");if(request.headers.get("sec-fetch-site")==="cross-site"||(origin&&origin!==(process.env.SPORT_VIGIL_PUBLIC_ORIGIN??new URL(request.url).origin)))return reply({error:"Cross-site request refused."},403);
 const body=await request.json().catch(()=>null);
 let decision;try{decision=tryPilotLogin(Boolean(body&&typeof body.token==="string"&&body.token.length<=1024&&isValidOperatorSecret(body.token)));}catch{return reply({error:"Login temporarily unavailable."},503);}
 if(decision==="limited")return Response.json({error:"Too many attempts; wait five minutes."},{status:429,headers:{"Retry-After":"300","Cache-Control":"no-store"}});
 if(decision!=="accepted")return reply({error:"Invalid token"},401);
 const res=NextResponse.json({ok:true},{headers:{"Cache-Control":"no-store"}});res.cookies.set(SESSION_COOKIE,sessionValue(),sessionCookieOptions(request));return res;
}
