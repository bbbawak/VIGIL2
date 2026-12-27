import { execFileSync } from "child_process";
import { existsSync, mkdirSync } from "fs";
import path from "path";
import sharp from "sharp";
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

/** VIGIL2 ships no body-matching model: the only one tried had research-only weights and was removed. A caller gets "not available", never a weak match. */
export const embedCrops: EmbedCropsFn = async () => ({ provider: "UNAVAILABLE", reason: "no_matching_model", items: [] });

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
