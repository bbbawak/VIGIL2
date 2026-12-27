import { logAccess } from "@sport-vigil/access-log";
import { forAccount } from "@/lib/auth";
import { existsSync, readFileSync } from "fs";
import path from "path";
import { MAX_PHOTO_BYTES, photoDir, savePlayerPhoto } from "@sport-vigil/passport";
import { getSportState } from "@sport-vigil/store";
import { ensureWorkspace, sportSnapshot } from "@sport-vigil/workspace";

export const runtime = "nodejs";
export const maxDuration = 60;

async function post(request: Request) {
  ensureWorkspace();
  const form = await request.formData().catch(()=>null);
  if(!form)return Response.json({error:"Invalid photo upload"},{status:400});
  if(form.get("photoConsent")!=="true")return Response.json({error:"Confirm permission to upload these photos."},{status:403});
  const playerId = String(form.get("playerId") ?? "").trim();
  const view = String(form.get("view") ?? "unknown");
  const files = form.getAll("file").filter((item): item is File => item instanceof File && item.size > 0);
  if (!playerId) return Response.json({ error: "playerId is required." }, { status: 400 });
  if (!files.length) return Response.json({ error: "Add at least one photo." }, { status: 400 });
  try {
    if(files.length>6||files.some(f=>f.size>MAX_PHOTO_BYTES))return Response.json({error:"Upload up to six photos, each at most 12 MB."},{status:413});
    for (const file of files) {
      await savePlayerPhoto({ playerId, bytes: Buffer.from(await file.arrayBuffer()), view });
    }
    logAccess("PHOTO_ADDED", playerId);
    const passport = {stored:0,provider:"UNAVAILABLE",note:"Photos saved privately. Cross-match embeddings are disabled."};
    return Response.json({ passport, snapshot: sportSnapshot() });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Photo upload failed" }, { status: 400 });
  }
}

async function get(request: Request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  const photo = getSportState().playerPhotos.find((row) => row.id === id);
  if (!photo || path.dirname(photo.path) !== photoDir() || !existsSync(photo.path)) {
    return new Response("Photo not found", { status: 404 });
  }
  logAccess("PHOTO_OPENED", id);
  return new Response(readFileSync(photo.path), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store" } });
}

export const POST = forAccount(post);
export const GET = forAccount(get);
