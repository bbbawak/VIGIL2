/**
 * Bounded, visual-only GPT-6.3 Astra pilot. The original file stays on the host.
 * No model output is allowed to create ledger events, identities or statistics.
 * https://developers.openai.com/api/docs/guides/tools-video-understanding
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";

const exec = promisify(execFile);
export const ASTRA_MODEL = "gpt-6.3-astra";
export const ASTRA_MAX_SECONDS = 30;
export const ASTRA_MAX_FRAMES = 96;
const MAX_ROUNDS = 10;
const MAX_MEDIA = 20 * 1024 * 1024;
const MAX_FPS = 12;
const deadlineMs = 120_000;
const TOOL = { type: "video_read", execution: "client" };
const KINDS = ["TOUCH", "PASS", "RECEIVE", "SHOT", "GOAL", "SAVE", "CROSS", "TACKLE", "INTERCEPTION", "CLEARANCE", "DRIBBLE", "TURNOVER", "RECOVERY", "DUEL"] as const;
type Kind = typeof KINDS[number];
type Box = { x: number; y: number; width: number; height: number };
type Size = { width: number; height: number };
export type Clip = { source: string; startSec: number; durationSec: number; width: number; height: number; fps: number };
export type Candidate = { kind: Kind; tSec: number; evidenceSeconds: number[]; description: string; quality: "REVIEW_REQUIRED" };
export type AstraReport = { model: typeof ASTRA_MODEL; status: "UNVERIFIED"; startSec: number; endSec: number; coverage: "SAMPLED_ONLY"; sampledSeconds: number[]; candidates: Candidate[]; limitations: string[] };
type ReadSpec = { t: number; size: Size; crop?: Box };
type Reader = (clip: Clip, spec: ReadSpec, signal: AbortSignal) => Promise<string>;
type Transport = (body: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>;
type Obj = Record<string, unknown>;
const object = (v: unknown): Obj => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Obj : {};
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const int = (v: unknown): v is number => num(v) && Number.isSafeInteger(v);
const round = (n: number) => Math.round(n * 1000) / 1000;

export function astraReviewEnabled() {
  return process.env.VIGIL2_ASTRA_VIDEO === "enabled" && Boolean(process.env.OPENAI_API_KEY?.trim());
}

export function validateClip(c: Clip) {
  if (!num(c.startSec) || c.startSec < 0 || !num(c.durationSec) || c.durationSec <= 0 || c.durationSec > ASTRA_MAX_SECONDS ||
      !int(c.width) || !int(c.height) || c.width < 1 || c.height < 1 || !num(c.fps) || c.fps <= 0) throw new Error("Invalid video interval or metadata.");
}

export async function readAstraFrame(clip: Clip, spec: ReadSpec, signal: AbortSignal): Promise<string> {
  const { size, crop, t } = spec;
  const filter = [crop ? `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}` : "", `scale=${size.width}:${size.height}`].filter(Boolean).join(",");
  const { stdout } = await exec("ffmpeg", ["-nostdin", "-v", "error", "-ss", String(clip.startSec + t), "-i", clip.source,
    "-map", "0:v:0", "-an", "-sn", "-frames:v", "1", "-vf", filter, "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "3", "pipe:1"],
    { encoding: "buffer", timeout: 12_000, maxBuffer: 4 * 1024 * 1024, signal, env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, NODE_ENV: process.env.NODE_ENV } });
  if (!stdout.length) throw new Error("Frame unavailable.");
  return "data:image/jpeg;base64," + stdout.toString("base64");
}

export function makeAstraTransport(key: string): Transport {
  return async (body, signal) => {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body), signal,
    });
    if (!response.ok) throw new Error(`Astra video request failed (HTTP ${response.status}).`);
    return response.json();
  };
}

const PROMPT = `Review ONLY the supplied soccer clip. Times are seconds from the start of this clip, not match clock.
Inspect the full interval at a feasible rate, then revisit ambiguous actions at higher detail when needed.
Return only JSON: {"candidates":[{"kind":"PASS","tSec":3.2,"evidenceSeconds":[3,3.5],"description":"Visible action and outcome, if known"}],"limitations":["..."]}.
Allowed kinds: ${KINDS.join(", ")}. Each candidate must cite at least two distinct successfully read frame timestamps within two seconds of the action, bracketing the action time.
If evidence is incomplete, omit the candidate and describe uncertainty in limitations. Do not infer named player identity, exact stats, unseen actions, or use proximity alone as possession. Never treat replay as a live event. No markdown.`;

function outputText(items: Obj[]) {
  return items.flatMap(i => i.type === "message" && Array.isArray(i.content) ? i.content : [])
    .map(object).filter(i => i.type === "output_text" && typeof i.text === "string").map(i => String(i.text)).join("");
}
function planRead(call: Obj, clip: Clip, remaining: number): ReadSpec[] | undefined {
  const a = call.start_seconds, b = call.end_seconds, frames = object(call.frames), fps = frames.fps;
  if (!num(a) || !num(b) || a < 0 || b <= a || b > clip.durationSec + 0.001 || !num(fps) || fps <= 0 || fps > Math.min(MAX_FPS, clip.fps)) return;
  if (!Array.isArray(call.modalities) || !call.modalities.includes("frames")) return;
  const s = object(frames.size);
  const width = s.width, height = s.height;
  if (!int(width) || !int(height) || width < 16 || height < 16 || width > 1920 || height > 1080) return;
  let crop: Box | undefined;
  if (frames.crop !== undefined && frames.crop !== null) {
    const { x, y, width: w, height: h } = object(frames.crop);
    if (!int(x) || !int(y) || !int(w) || !int(h) || x < 0 || y < 0 || w < 2 || h < 2 || x + w > clip.width || y + h > clip.height) return;
    crop = { x, y, width: w, height: h };
  }
  const count = Math.ceil((Math.min(b, clip.durationSec) - a) * fps - 1e-9);
  if (count < 1 || count > remaining) return;
  return Array.from({ length: count }, (_, i) => ({ t: round(a + i / fps), size: { width, height }, crop }))
    .filter(spec => spec.t < Math.min(b, clip.durationSec));
}

export function validateAstraReport(text: string, clip: Clip, samples: number[]): AstraReport {
  const root = object(JSON.parse(text));
  if (!Array.isArray(root.candidates) || !Array.isArray(root.limitations)) throw new Error("Astra returned an invalid review.");
  const sampleSet = new Set(samples.map(round));
  const candidates: Candidate[] = [];
  const seen = new Set<string>();
  let rejected = 0;
  for (const raw of root.candidates.slice(0, 100)) {
    const v = object(raw), t = v.tSec, kind = v.kind, evidence = v.evidenceSeconds;
    if (typeof kind !== "string" || !KINDS.includes(kind as Kind) || !num(t) || t < 0 || t >= clip.durationSec ||
        typeof v.description !== "string" || !v.description.trim() || v.description.length > 500 ||
        !Array.isArray(evidence) || evidence.length < 2 || evidence.length > 12 ||
        !evidence.every(e => num(e) && sampleSet.has(round(e)) && Math.abs(e - t) <= 2) ||
        new Set(evidence.map(round)).size < 2 || Math.min(...evidence) > t || Math.max(...evidence) < t) { rejected++; continue; }
    const key = `${kind}:${round(t)}`;
    if (seen.has(key)) { rejected++; continue; }
    seen.add(key);
    candidates.push({ kind: kind as Kind, tSec: round(clip.startSec + t), evidenceSeconds: evidence.map(e => round(clip.startSec + e)), description: v.description, quality: "REVIEW_REQUIRED" });
  }
  return {
    model: ASTRA_MODEL, status: "UNVERIFIED", startSec: clip.startSec, endSec: round(clip.startSec + clip.durationSec),
    coverage: "SAMPLED_ONLY", sampledSeconds: [...sampleSet].sort((a,b) => a-b).map(t => round(clip.startSec+t)),
    candidates: candidates.sort((a,b) => a.tSec-b.tSec),
    limitations: ["AI suggestions only; sampled frames are not continuous tracking or verified events.",
      ...(!samples.length ? ["No visual frames were successfully inspected."] : []),
      ...(rejected ? [`${rejected} unsupported or duplicate candidate(s) excluded.`] : []),
      ...root.limitations.filter((s): s is string => typeof s === "string").slice(0, 12).map(s => s.slice(0, 500))],
  };
}

export async function reviewAstraClip(clip: Clip, transport: Transport, reader: Reader = readAstraFrame, abort?: AbortSignal): Promise<AstraReport> {
  validateClip(clip);
  const signal = abort ? AbortSignal.any([abort, AbortSignal.timeout(deadlineMs)]) : AbortSignal.timeout(deadlineMs);
  const videoId = randomUUID();
  const history: unknown[] = [{ role: "user", content: [{ type: "input_video_reference", execution: "client", video_id: videoId }, { type: "input_text", text: PROMPT }] }];
  const samples: number[] = [];
  let attempted = 0, media = 0;
  for (let roundNo = 0; roundNo < MAX_ROUNDS; roundNo++) {
    signal.throwIfAborted();
    const response = object(await transport({ model: ASTRA_MODEL, tools: [TOOL], store: false, include: ["reasoning.encrypted_content"], input: history, max_output_tokens: 4096 }, signal));
    if (!Array.isArray(response.output) || !["completed", undefined].includes(response.status as string | undefined)) throw new Error("Astra video review did not complete.");
    const items = response.output.map(object);
    const calls = items.filter(i => i.type === "video_metadata_call" || i.type === "video_read_call");
    if (!calls.length) {
      const answer = outputText(items);
      if (!answer) throw new Error("Astra returned no review.");
      return validateAstraReport(answer, clip, samples);
    }
    if (calls.length > 12) throw new Error("Astra exceeded the pilot read budget.");
    history.push(...response.output);
    for (const call of calls) {
      const id = call.call_id;
      if (typeof id !== "string" || !id) throw new Error("Astra video call is missing an identifier.");
      if (call.type === "video_metadata_call") {
        if (call.video_id !== videoId) throw new Error("Astra requested an unknown video.");
        history.push({ type: "video_metadata_call_output", execution: "client", call_id: id, output: { duration_seconds: clip.durationSec, width: clip.width, height: clip.height, source_fps: clip.fps, has_audio: false } });
        continue;
      }
      if (call.video_id !== videoId) throw new Error("Astra requested an unknown video.");
      const specs = planRead(call, clip, ASTRA_MAX_FRAMES - attempted);
      let output: unknown = "Read unavailable within pilot budget. Request a shorter visual-only interval, supported crop, or fewer frames.";
      if (specs && media < MAX_MEDIA) {
        attempted += specs.length;
        const frames: { timestamp_seconds: number; image_url: string }[] = [];
        try {
          for (const spec of specs) {
            signal.throwIfAborted();
            const image = await reader(clip, spec, signal);
            if (!/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(image) || media + image.length > MAX_MEDIA) throw new Error("Media budget exceeded.");
            media += image.length;
            frames.push({ timestamp_seconds: spec.t, image_url: image });
          }
          if (frames.length === specs.length && frames.length) {
            output = { frames };
            samples.push(...frames.map(f => f.timestamp_seconds));
          }
        } catch { signal.throwIfAborted(); output = "Requested frames could not be decoded within the pilot budget."; }
      }
      history.push({ type: "video_read_call_output", execution: "client", call_id: id, status: "completed", output });
    }
  }
  throw new Error("Astra exceeded the pilot review round limit.");
}
