import { execFileSync } from "child_process";
import { existsSync, mkdirSync, readFileSync } from "fs";
import path from "path";
import { familyPath } from "./family";

export function sportFrameDir() {
  return familyPath("frames", () => process.env.SPORT_VIGIL_FRAME_DIR?.trim() || path.join(process.cwd(), "data", "sport-frames"));
}

export function probeVideo(storagePath: string): {
  durationSec?: number;
  width?: number;
  height?: number;
  frameRate?: number;
  error?: string;
} {
  if (!existsSync(storagePath)) return { error: "file_missing" };
  try {
    const raw = execFileSync(
      "ffprobe",
      ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate,duration", "-show_entries", "format=duration", "-of", "json", storagePath],
      { stdio: ["ignore", "pipe", "pipe"], timeout: 15000, maxBuffer: 1024*1024 },
    ).toString();
    const parsed = JSON.parse(raw) as {
      streams?: Array<{ width?: number; height?: number; r_frame_rate?: string; duration?: string }>;
      format?: { duration?: string };
    };
    const stream = parsed.streams?.[0];
    const streamDuration = Number(stream?.duration);
    const duration = Number.isFinite(streamDuration) && streamDuration > 0 ? streamDuration : Number(parsed.format?.duration);
    const rate = stream?.r_frame_rate?.split("/");
    const frameRate = rate?.length === 2 ? Number(rate[0]) / Number(rate[1]) : undefined;
    return {
      durationSec: Number.isFinite(duration) && duration > 0 ? duration : undefined,
      width: stream?.width,
      height: stream?.height,
      frameRate: Number.isFinite(frameRate) ? frameRate : undefined,
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "ffprobe_failed" };
  }
}

/**
 * A video lasts until its last picture has been shown, so a moment just before the end can have no picture of its own.
 * Then the picture on screen at that moment is the last one. Anywhere else a missing picture stays missing.
 */
function orLastPicture(storagePath: string, atSecond: number, read: (atSecond: number) => string | undefined): string | undefined {
  const found = read(atSecond);
  if (found) return found;
  const end = probeVideo(storagePath).durationSec;
  if (!end || atSecond < end - 0.25 || atSecond >= end) return undefined;
  for (const back of [0.04, 0.08, 0.15, 0.25]) {
    const last = atSecond > back ? read(atSecond - back) : undefined;
    if (last) return last;
  }
  return undefined;
}

export function extractSportFrame(storagePath: string, atSecond: number): string | undefined {
  return orLastPicture(storagePath, atSecond, (t) => sportFrameAt(storagePath, t));
}

function sportFrameAt(storagePath: string, atSecond: number): string | undefined {
  if (!existsSync(storagePath)) return undefined;
  const dir = sportFrameDir();
  mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `${path.basename(storagePath, path.extname(storagePath))}-${Math.round(atSecond * 10)}.jpg`);
  try {
    execFileSync(
      "ffmpeg",
      ["-y", "-ss", String(Math.max(0, atSecond)), "-i", storagePath, "-frames:v", "1", "-q:v", "3", out],
      { stdio: "pipe", timeout: 20000 },
    );
    if (!existsSync(out)) return undefined;
    return `data:image/jpeg;base64,${readFileSync(out).toString("base64")}`;
  } catch {
    return undefined;
  }
}

/** Worker-only extraction through a pipe: no leftover JPEGs of private matches. */
export function extractJobFrame(storagePath: string, atSecond: number): string | undefined {
  return orLastPicture(storagePath, atSecond, (t) => jobFrameAt(storagePath, t));
}

function jobFrameAt(storagePath: string, atSecond: number): string | undefined {
  try {
    const jpeg = execFileSync("ffmpeg", ["-v","error","-ss",String(atSecond),"-i",storagePath,"-frames:v","1","-f","image2pipe","-c:v","mjpeg","-q:v","3","pipe:1"], { timeout: 20000, maxBuffer: 16*1024*1024, stdio:["ignore","pipe","pipe"] });
    return jpeg.length ? `data:image/jpeg;base64,${jpeg.toString("base64")}` : undefined;
  } catch { return undefined; }
}

export function sampleTimes(durationSec: number, everySec: number, maxFrames: number): number[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return [0];
  const step = Math.max(0.25, everySec);
  const times: number[] = [];
  for (let t = 0; t < durationSec && times.length < maxFrames; t += step) times.push(Number(t.toFixed(2)));
  return times;
}

export function writeSyntheticPitchClip(outPath: string, seconds = 6): { ok: true; path: string } | { ok: false; note: string } {
  mkdirSync(path.dirname(outPath), { recursive: true });
  try {
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        `color=c=0x1f5c2e:s=960x540:d=${seconds}`,
        "-f",
        "lavfi",
        "-i",
        `color=c=white:s=18x18:d=${seconds}`,
        "-filter_complex",
        [
          "[0:v]drawbox=x=40:y=40:w=880:h=460:color=white@0.7:t=3,drawbox=x=40:y=230:w=880:h=4:color=white@0.5:t=fill[field]",
          "[1:v]format=rgba,colorchannelmixer=aa=1[ball]",
          "[field][ball]overlay=x='80+80*t':y='250+40*sin(2*PI*t/3)':shortest=1",
        ].join(";"),
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        outPath,
      ],
      { stdio: "pipe" },
    );
    if (!existsSync(outPath)) return { ok: false, note: "ffmpeg wrote no file" };
    return { ok: true, path: outPath };
  } catch (error) {
    return { ok: false, note: error instanceof Error ? error.message : "ffmpeg_failed" };
  }
}
