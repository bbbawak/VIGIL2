import { createHmac, timingSafeEqual, randomBytes } from "crypto";
import { accountById } from "@sport-vigil/accounts";
import { inFamily, OWNER } from "@sport-vigil/family";
import { isProductionRuntime, operatorToken, workerToken } from "./runtime";

export const SESSION_COOKIE = "vigil_op";
export const WORKER_HEADER = "x-vigil-worker-token";

export function tokensEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (!a.length || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export const SESSION_MAX_AGE=12*60*60;
export function sessionValue(token=operatorToken(), now=Math.floor(Date.now()/1000)) {
  if(!token)return "";
  const body=`v2.${now+SESSION_MAX_AGE}.${randomBytes(16).toString("hex")}`;
  return body+"."+createHmac("sha256",token).update(body).digest("hex");
}
export function isValidSession(cookie?:string|null, now=Math.floor(Date.now()/1000)){
  const token=operatorToken();if(!token||!cookie||cookie.length>150)return false;
  const m=/^(v2)\.(\d{1,12})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(cookie);if(!m)return false;
  const expiry=Number(m[2]);if(!Number.isSafeInteger(expiry)||expiry<=now||expiry>now+SESSION_MAX_AGE)return false;
  const body=`${m[1]}.${m[2]}.${m[3]}`;
  return tokensEqual(m[4]!,createHmac("sha256",token).update(body).digest("hex"));
}

/** A family session names its account and is refused once that account is deleted or signs out everywhere. */
export function familySession(account:{id:string;session:number},now=Math.floor(Date.now()/1000)){
  const token=operatorToken();if(!token)return "";
  const body=`v3.${now+SESSION_MAX_AGE}.${randomBytes(16).toString("hex")}.${account.id}.${account.session}`;
  return body+"."+createHmac("sha256",token).update(body).digest("hex");
}
export function sessionAccount(cookie?:string|null,now=Math.floor(Date.now()/1000)):{familyId:string;accountId:string}|undefined{
  if(isValidSession(cookie,now))return {familyId:OWNER,accountId:OWNER};
  const token=operatorToken();if(!token||!cookie||cookie.length>220)return undefined;
  const m=/^(v3\.(\d{1,12})\.[a-f0-9]{32}\.([a-f0-9-]{36})\.(\d{1,9}))\.([a-f0-9]{64})$/.exec(cookie);if(!m)return undefined;
  if(!tokensEqual(m[5]!,createHmac("sha256",token).update(m[1]!).digest("hex")))return undefined;
  const expiry=Number(m[2]);if(expiry<=now||expiry>now+SESSION_MAX_AGE)return undefined;
  const account=accountById(m[3]!);
  return account&&account.session===Number(m[4])?{familyId:account.familyId,accountId:account.id}:undefined;
}
/** Every data route goes through here, so it can only see the signed-in family's data. */
export function forAccount<A extends unknown[]>(handler:(request:Request,...rest:A)=>Response|Promise<Response>){
  return async(request:Request,...rest:A):Promise<Response>=>{
    const cookie=(request.headers.get("cookie")??"").split(";").map(x=>x.trim()).find(x=>x.startsWith(SESSION_COOKIE+"="))?.slice(SESSION_COOKIE.length+1);
    let who;try{who=sessionAccount(cookie);}catch{return Response.json({error:"Accounts are unavailable."},{status:503});}
    if(!who)return Response.json({error:"Sign in required."},{status:401});
    return inFamily(who,async()=>handler(request,...rest));
  };
}

export function isValidOperatorSecret(secret?: string | null) {
  const expected = operatorToken();
  return Boolean(expected && secret && tokensEqual(secret, expected));
}

export function isValidWorkerSecret(secret?: string | null) {
  const expected = workerToken();
  if (!expected) return !isProductionRuntime();
  return Boolean(secret && tokensEqual(secret, expected));
}

export function workerHeaders(): Record<string, string> {
  const token = workerToken();
  return token ? { [WORKER_HEADER]: token } : {};
}

/** Secure cookies only on HTTPS. `next start` sets NODE_ENV=production even on local HTTP. */
export function sessionCookieSecure(request: Request) {
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwarded === "https") return true;
  if (forwarded === "http") return false;
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return isProductionRuntime();
  }
}

export function sessionCookieOptions(request: Request, maxAge = SESSION_MAX_AGE) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: sessionCookieSecure(request),
    path: "/",
    maxAge,
  };
}
