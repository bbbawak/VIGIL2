import { execFileSync } from "child_process";
import { existsSync, mkdirSync } from "fs";
import path from "path";
import sharp from "sharp";
import {isStdioWorker,requestStdio} from "./worker-transport";
import { privateWorkerUrl } from "./local-detector";
import { sportFrameDir } from "../decode";
import type { QualityBand } from "../types";

export type ReidItem = {
  ok: boolean;
  quality?: QualityBand;
  reason?: string | null;
  width?: number;
  height?: number;
  vector?: number[];
};

export type ReidResponse =
  | { provider: "osnet"; model: string; items: ReidItem[] }
  | { provider: "UNAVAILABLE"; reason: string; items: [] };

export type EmbedCropsFn = (imagesB64: string[]) => Promise<ReidResponse>;

function workerUrl() {
  return privateWorkerUrl().href.replace(/\/$/, "");
}

/** Sport person ReID on the worker. Never VIGIL /embed. A missing model is UNAVAILABLE, not a weak match. */
export const embedCropsOnWorker: EmbedCropsFn = async (imagesB64) => {
  try {
    let status:number;let response:unknown;
    if(isStdioWorker()){const reply=await requestStdio("/sport-reid",{images_b64:imagesB64});status=reply.status;response=reply.body;}else{
    const token = process.env.VIGIL_WORKER_TOKEN?.trim();
    const res = await fetch(`${workerUrl()}/sport-reid`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { "x-vigil-worker-token": token } : {}) },
      body: JSON.stringify({ images_b64: imagesB64 }),
      signal: AbortSignal.timeout(60_000), redirect:"error",
    });
    status=res.status;response=await res.json();}
    if(status<200||status>=300)return {provider:"UNAVAILABLE",reason:`worker_status_${status}`,items:[]};
    const data = response as { ok?: boolean; provider?: string; model?: string; reason?: string; items?: ReidItem[] };
    if (!data.ok || data.provider !== "osnet") {
      return { provider: "UNAVAILABLE", reason: data.reason ?? "not_osnet", items: [] };
    }
    return { provider: "osnet", model: data.model ?? "osnet", items: data.items ?? [] };
  } catch (error) {
    return { provider: "UNAVAILABLE", reason: error instanceof Error ? error.message : "worker_unreachable", items: [] };
  }
};

/** Full-resolution frame on disk. Cached by time so many crops of one frame decode once. */
export function frameFile(storagePath: string, tSec: number): string | undefined {
  if (!existsSync(storagePath)) return undefined;
  const dir = path.join(sportFrameDir(), "reid");
  mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `${path.basename(storagePath, path.extname(storagePath))}-${Math.round(tSec * 100)}.png`);
  if (existsSync(out)) return out;
  try {
    execFileSync("ffmpeg", ["-y", "-ss", String(Math.max(0, tSec)), "-i", storagePath, "-frames:v", "1", out], { stdio: "pipe", timeout: 20000 });
    return existsSync(out) ? out : undefined;
  } catch {
    return undefined;
  }
}

/** Crop a normalized xyxy box. Returns base64 JPEG, or undefined when the box is empty. */
export async function cropBox(frame: string, bbox: [number, number, number, number]): Promise<string | undefined> {
  const image = sharp(frame);
  const meta = await image.metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (!width || !height) return undefined;
  const left = Math.max(0, Math.floor(bbox[0] * width));
  const top = Math.max(0, Math.floor(bbox[1] * height));
  const right = Math.min(width, Math.ceil(bbox[2] * width));
  const bottom = Math.min(height, Math.ceil(bbox[3] * height));
  if (right - left < 2 || bottom - top < 2) return undefined;
  const buffer = await sharp(frame).extract({ left, top, width: right - left, height: bottom - top }).jpeg({ quality: 92 }).toBuffer();
  return buffer.toString("base64");
}
