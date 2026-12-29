import { forAccount } from "@/lib/auth";
import { isSameOrigin } from "@/lib/same-origin";
import { pilotConfigured } from "@/lib/private-pilot";
import { currentAccount, OWNER } from "@sport-vigil/family";
import { getSportState } from "@sport-vigil/store";
import { probeVideo } from "@sport-vigil/decode";
import { ASTRA_MAX_SECONDS, astraReviewEnabled, makeAstraTransport, readAstraFrame, reviewAstraClip } from "@sport-vigil/adapters/astra-video";
import { statSync } from "node:fs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
let running = false;

async function get() {
  return json({ enabled: currentAccount().familyId === OWNER && pilotConfigured() && astraReviewEnabled(), maxSeconds: ASTRA_MAX_SECONDS });
}
async function post(request: Request) {
  if (!isSameOrigin(request.headers)) return json({ error: "Request origin refused." }, 403);
  if (currentAccount().familyId !== OWNER || !pilotConfigured() || !astraReviewEnabled()) return json({ error: "Astra review is not enabled for this account." }, 403);
  if (running) return json({ error: "An Astra pilot review is already running." }, 409);
  const body = await request.json().catch(() => null);
  if (!body || body.authorizedAdultFootage !== true || typeof body.matchId !== "string" || typeof body.videoSourceId !== "string" ||
    typeof body.startSec !== "number" || !Number.isFinite(body.startSec) || body.startSec < 0 ||
    typeof body.durationSec !== "number" || !Number.isFinite(body.durationSec) || body.durationSec <= 0 || body.durationSec > ASTRA_MAX_SECONDS) {
    return json({ error: "Select a valid interval and confirm that adult footage is authorized for external AI analysis." }, 400);
  }
  const video = getSportState().videoSources.find(v => v.id === body.videoSourceId && v.matchId === body.matchId);
  if (!video?.storagePath) return json({ error: "Match video not found." }, 404);
  const source = video.storagePath;
  running = true;
  try {
    const before = statSync(source);
    const unchanged = () => { const s = statSync(source); return before.ino === s.ino && before.dev === s.dev && before.size === s.size && before.mtimeMs === s.mtimeMs; };
    if (!before.isFile()) return json({ error: "Video unavailable." }, 404);
    const meta = probeVideo(source);
    if (!meta.durationSec || !meta.width || !meta.height || !meta.frameRate || body.startSec >= meta.durationSec) return json({ error: "Video metadata or interval unavailable." }, 400);
    const durationSec = Math.min(body.durationSec, meta.durationSec - body.startSec);
    const report = await reviewAstraClip({ source, startSec: body.startSec, durationSec, width: meta.width, height: meta.height, fps: meta.frameRate },
      makeAstraTransport(process.env.OPENAI_API_KEY!.trim()), async (clip, spec, signal) => {
        if (!unchanged()) throw new Error("Source changed.");
        const frame = await readAstraFrame(clip, spec, signal);
        if (!unchanged()) throw new Error("Source changed.");
        return frame;
      }, request.signal);
    const current = getSportState().videoSources.find(v => v.id === video.id && v.matchId === video.matchId);
    if (!current || current.storagePath !== source || !unchanged()) return json({ error: "Video changed; review discarded." }, 409);
    return json({ report });
  } catch {
    // Do not expose local paths, credentials, remote errors or raw video tool responses.
    return json({ error: "Astra review did not complete. No statistics were changed. Check the pilot configuration and API access." }, 502);
  } finally { running = false; }
}
export const GET = forAccount(get);
export const POST = forAccount(post);
