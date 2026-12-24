import { createHmac, timingSafeEqual, randomBytes } from "crypto";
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
