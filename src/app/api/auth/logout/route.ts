import {NextResponse} from "next/server";
import {SESSION_COOKIE,sessionCookieOptions} from "@/lib/auth";
export const runtime="nodejs";
export async function POST(request:Request){const res=NextResponse.json({ok:true},{headers:{"Cache-Control":"no-store"}});res.cookies.set(SESSION_COOKIE,"",sessionCookieOptions(request,0));return res;}
