import { forAccount } from "@/lib/auth";
import { confirmFollow, removeFollow } from "@sport-vigil/follows";
import { cancelDeepReview, deepReviewEnabled, getDeepReview, startDeepReview } from "@sport-vigil/deep-review";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const response = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
async function get(request: Request) {
  const params = new URL(request.url).searchParams;
  const matchId = params.get("matchId"), videoSourceId = params.get("videoSourceId");
  if (!matchId || !videoSourceId) return response({ error: "Match and video are required." }, 400);
  try { return response({ enabled: deepReviewEnabled(), job: getDeepReview(matchId, videoSourceId) ?? null }); }
  catch { return response({ error: "Deep review is not available for this video." }, 404); }
}
async function post(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body.matchId !== "string" || typeof body.videoSourceId !== "string") return response({ error: "Match and video are required." }, 400);
  try {
    if (body.action === "start") return response({ job: startDeepReview(body.matchId, body.videoSourceId, body.startSec, body.box) }, 202);
    if (body.action === "cancel") return response({ job: cancelDeepReview(body.matchId, body.videoSourceId) });
    if (body.action === "confirm") return response({ follow: confirmFollow({ matchId: body.matchId, videoSourceId: body.videoSourceId, playerId: String(body.playerId ?? ""), reviewId: String(body.reviewId ?? ""), untilSec: typeof body.untilSec === "number" ? body.untilSec : undefined }) });
    if (body.action === "remove") { removeFollow(String(body.followId ?? "")); return response({ removed: true }); }
    return response({ error: "Unknown deep review action." }, 400);
  } catch (error) { return response({ error: error instanceof Error ? error.message : "Deep review failed" }, 409); }
}

export const GET = forAccount(get);
export const POST = forAccount(post);
