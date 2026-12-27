import { randomUUID } from "crypto";
import { mkdirSync, writeFileSync, unlinkSync } from "fs";
import path from "path";
import { familyPath } from "./family";
import { attachVideoSource } from "./match";
import { getSportState } from "./store";
import { probeVideo } from "./decode";
import type { VideoSource } from "./types";

export const MAX_SPORT_VIDEO_BYTES = 180 * 1024 * 1024;

export function sportUploadDir() {
  return familyPath("uploads", () => process.env.SPORT_VIGIL_UPLOAD_DIR?.trim() || path.join(process.cwd(), "data", "sport-uploads"));
}

export function saveMatchVideo(input: {
  matchId: string;
  filename: string;
  bytes: Buffer;
  cameraKind?: VideoSource["cameraKind"];
  label?: string;
}): VideoSource {
  if (!getSportState().matches.some(row=>row.id===input.matchId)) throw new Error("Match not found");
  if (!input.bytes.length || input.bytes.length > MAX_SPORT_VIDEO_BYTES) throw new Error("Upload a video no larger than 180 MB.");
  if (!/\.(mp4|webm|mov|m4v)$/i.test(input.filename)) throw new Error("Use an MP4, WebM or MOV video.");
  const dir = sportUploadDir();
  mkdirSync(dir, { recursive: true, mode:0o700 });
  const extension=path.extname(input.filename).toLowerCase();
  const safe=path.basename(input.filename,extension).replace(/[^\w.\-]+/g,"_").slice(0,80)+extension;
  const stored = `${input.matchId.replace(/[^\w.-]+/g, "_")}-${randomUUID()}-${safe}`;
  const storagePath = path.join(dir, stored);
  writeFileSync(storagePath, input.bytes,{flag:"wx",mode:0o600});
  const probe = probeVideo(storagePath);
  if (probe.error || !probe.width || !probe.height) { unlinkSync(storagePath); throw new Error("The uploaded file is not a readable video."); }
  try{return attachVideoSource({
    matchId: input.matchId,
    label: input.label?.trim() || input.filename,
    cameraKind: input.cameraKind ?? "UNKNOWN",
    storagePath,
    durationSec: probe.durationSec,
    frameRate: probe.frameRate,
    width: probe.width,
    height: probe.height,
  });}catch(error){unlinkSync(storagePath);throw error;}
}
