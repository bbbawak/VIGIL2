import {NextResponse,type NextRequest} from "next/server";
import {isValidSession,SESSION_COOKIE} from "./lib/auth";
import {pilotConfigured} from "./lib/private-pilot";
import {isSameOrigin} from "./lib/same-origin";
export function proxy(req:NextRequest){const p=req.nextUrl.pathname;if(p==="/login"||p==="/api/auth/login")return NextResponse.next();const api=p.startsWith("/api/");if(!pilotConfigured())return api?NextResponse.json({error:"Private pilot is not configured."},{status:503}):NextResponse.redirect(new URL("/login",req.url));if(!["GET","HEAD","OPTIONS"].includes(req.method)){if(!isSameOrigin(req.headers))return NextResponse.json({error:"Cross-site request refused."},{status:403});}if(!isValidSession(req.cookies.get(SESSION_COOKIE)?.value))return api?NextResponse.json({error:"Sign in required."},{status:401}):NextResponse.redirect(new URL("/login",req.url));return NextResponse.next();}
export const config={matcher:["/((?!_next/static|_next/image|favicon.ico).*)"]};