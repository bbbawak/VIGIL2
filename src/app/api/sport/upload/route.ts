import { logAccess } from "@sport-vigil/access-log";
import { forAccount } from "@/lib/auth";
import { saveMatchVideo, MAX_SPORT_VIDEO_BYTES } from "@sport-vigil/uploads";
import { ensureWorkspace, sportSnapshot } from "@sport-vigil/workspace";
import type { VideoSource } from "@sport-vigil/types";

export const runtime = "nodejs";
export const maxDuration = 120;

async function post(request: Request) {
  ensureWorkspace();
  const length=Number(request.headers.get("content-length")??0);if(length>MAX_SPORT_VIDEO_BYTES+1024*1024)return Response.json({error:"Upload too large."},{status:413});
  const form = await request.formData().catch(()=>null);
  if(!form)return Response.json({error:"Invalid upload."},{status:400});
  if(form.get("recordingConsent")!=="true")return Response.json({error:"Confirm permission to record and analyze the match."},{status:403});
  const file = form.get("file");
  const matchId = String(form.get("matchId") ?? "").trim();
  if (!(file instanceof File) || !file.size) {
    return Response.json({ error: "A video file is required." }, { status: 400 });
  }
  if (!matchId) return Response.json({ error: "matchId is required." }, { status: 400 });
  if (file.size > MAX_SPORT_VIDEO_BYTES) return Response.json({error:"Upload a video no larger than 180 MB."},{status:413});
  try {
  const bytes = Buffer.from(await file.arrayBuffer());
  const video = saveMatchVideo({
    matchId,
    filename: file.name,
    bytes,
    cameraKind: (String(form.get("cameraKind") ?? "UNKNOWN") || "UNKNOWN") as VideoSource["cameraKind"],
    label: String(form.get("label") ?? file.name),
  });
  logAccess("VIDEO_ADDED", video.id);
  return Response.json({ video:{...video,storagePath:"available"}, snapshot: sportSnapshot() });
  } catch (error) { return Response.json({error:error instanceof Error?error.message:"Video upload failed"},{status:400}); }
}

export const POST = forAccount(post);
