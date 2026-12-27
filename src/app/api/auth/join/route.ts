import { NextResponse } from "next/server";
import { useCode as redeemCode } from "@sport-vigil/accounts";
import { logAccess } from "@sport-vigil/access-log";
import { familySession, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";
import { pilotConfigured } from "@/lib/private-pilot";
import { isSameOrigin } from "@/lib/same-origin";
export const runtime = "nodejs";
const reply = (body: unknown, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
/** Turns a one-time code into an account, or into a new password for an existing one. */
export async function POST(request: Request) {
  if (!pilotConfigured()) return reply({ error: "Private access is not configured." }, 503);
  if (!isSameOrigin(request.headers)) return reply({ error: "Cross-site request refused." }, 403);
  const body = await request.json().catch(() => null);
  if (!body || !["code", "email", "password"].every((key) => typeof body[key] === "string" && body[key].length <= 200)) return reply({ error: "Fill in every box." }, 400);
  try {
    const account = redeemCode({ code: body.code, email: body.email, password: body.password, name: String(body.name ?? ""), consent: body.consent === true });
    logAccess(account.session > 1 ? "PASSWORD_RESET" : "JOINED", undefined, { familyId: account.familyId, accountId: account.id });
    const res = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    res.cookies.set(SESSION_COOKIE, familySession(account), sessionCookieOptions(request));
    return res;
  } catch (error) { return reply({ error: error instanceof Error ? error.message : "That did not work." }, 400); }
}
