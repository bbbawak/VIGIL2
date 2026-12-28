import { forAccount } from "@/lib/auth";
import { answerGallery, galleryNext, galleryView, undoGallery } from "@sport-vigil/player-gallery";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
const response = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
async function get(request: Request) {
  const params = new URL(request.url).searchParams, matchId = params.get("matchId"), videoSourceId = params.get("videoSourceId"), playerId = params.get("playerId");
  if (!matchId || !videoSourceId || !playerId) return response({ error: "Match, video and player are required." }, 400);
  try { return response({ gallery: galleryView(matchId, videoSourceId, playerId) }); } catch { return response({ error: "Not available for this video." }, 404); }
}
async function post(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || [body.matchId, body.videoSourceId, body.playerId].some((id) => typeof id !== "string")) return response({ error: "Match, video and player are required." }, 400);
  const where = { matchId: body.matchId as string, videoSourceId: body.videoSourceId as string, playerId: body.playerId as string };
  try {
    if (body.action === "next") return response(await galleryNext({ ...where, from: Number(body.from) || 0, group: typeof body.group === "number" ? body.group : undefined }));
    if (body.action === "answer") answerGallery({ ...where, groups: body.groups, answer: body.answer, not: body.not });
    else if (body.action === "undo") undoGallery(where);
    else return response({ error: "Unknown action." }, 400);
    return response({ gallery: galleryView(where.matchId, where.videoSourceId, where.playerId) });
  } catch (error) { return response({ error: error instanceof Error ? error.message : "That did not work. Try again." }, 409); }
}
export const GET = forAccount(get);
export const POST = forAccount(post);
