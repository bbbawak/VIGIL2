/**
 * Optional, off by default: follow one person-marked player with SAM 2.1 until they are lost.
 * A result identifies nobody and changes no match data until a person confirms it (see follows.ts).
 */
import { keepAwakeWhile } from "./keep-awake";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { atomicJson, withLocalFileLock } from "./atomic-files";
import { probeVideo } from "./decode";
import { familyPath } from "./family";
import { getSportState, sportDataFile } from "./store";

export type DeepBox = [number, number, number, number];
export type DeepObservation = { t: number; state: "FOUND" | "UNCONFIRMED" | "NOT_FOUND"; box: DeepBox | null };
export type DeepReviewStatus = "QUEUED" | "RUNNING" | "COMPLETE" | "FAILED" | "CANCELLED";
export type DeepReviewView = {
  id: string; matchId: string; videoSourceId: string; status: DeepReviewStatus; startSec: number; durationSec: number; box: DeepBox;
  done: number; total: number; updatedAt: string; note?: string; observations?: DeepObservation[]; stoppedAtSec?: number | null; elapsedSec?: number;
};
type Job = DeepReviewView & { source: string; fingerprint: string; attempts: number; lease?: { token: string; until: number } };
export type DeepRunner = (request: { video: string; startSec: number; durationSec: number; box: DeepBox }, onProgress: (done: number, total: number) => boolean) => Promise<{ observations: DeepObservation[]; stoppedAtSec: number | null; elapsedSec: number }>;

export const DEEP_REVIEW_MAX_SEC = 600;
const STEP = 0.25;
const LEASE_MS = 120_000;
const RUN_LIMIT_MS = 60 * 60_000;

export function deepReviewEnabled() {
  return process.env.VIGIL2_DEEP_REVIEW === "enabled" && !!process.env.VIGIL2_SAM_DIR && !!process.env.SPORT_VIGIL_PYTHON;
}
function root() {
  return path.join(familyPath("jobs", () => process.env.SPORT_VIGIL_JOB_DIR?.trim() || path.join(path.dirname(sportDataFile()), "sport-analysis-jobs")), "deep-review");
}
/** Stops and removes any follow of a recording that is being deleted. */
export function forgetDeepReview(videoId: string) {
  const file = jobFile(videoId);
  if (existsSync(path.dirname(file))) withLocalFileLock(file, () => rmSync(path.dirname(file), { recursive: true, force: true }));
}
function jobFile(videoId: string) {
  return path.join(root(), createHash("sha256").update(videoId).digest("hex"), "job.json");
}
function load(file: string): Job | undefined {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Job) : undefined;
}
function save(file: string, job: Job) {
  job.updatedAt = new Date().toISOString();
  atomicJson(file, job);
}
function view(job: Job): DeepReviewView {
  const { source, fingerprint, attempts, lease, ...safe } = job;
  return safe;
}
function sourceOf(matchId: string, videoId: string) {
  const video = getSportState().videoSources.find((row) => row.matchId === matchId && row.id === videoId);
  if (!video?.storagePath) throw new Error("Match video not found");
  return video.storagePath;
}
function fingerprintOf(source: string) {
  const s = statSync(source);
  if (!s.isFile()) throw new Error("Invalid video");
  return `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}`;
}
export function validBox(value: unknown): value is DeepBox {
  return Array.isArray(value) && value.length === 4 && value.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1)
    && value[2] - value[0] >= 0.004 && value[3] - value[1] >= 0.008 && (value[2] - value[0]) * (value[3] - value[1]) <= 0.5;
}

export function getDeepReview(matchId: string, videoId: string): DeepReviewView | undefined {
  sourceOf(matchId, videoId);
  const job = load(jobFile(videoId));
  return job && job.matchId === matchId ? view(job) : undefined;
}

export function startDeepReview(matchId: string, videoId: string, startSec: unknown, box: unknown): DeepReviewView {
  if (!deepReviewEnabled()) throw new Error("Deep review is not turned on for this computer.");
  if (typeof startSec !== "number" || !Number.isFinite(startSec) || startSec < 0) throw new Error("Choose a moment in the video first.");
  if (!validBox(box)) throw new Error("Draw a box closely around one player.");
  const source = sourceOf(matchId, videoId);
  const file = jobFile(videoId);
  return withLocalFileLock(file, () => {
    const previous = load(file);
    if (previous && ["QUEUED", "RUNNING"].includes(previous.status)) throw new Error("A deep review is already in progress. Cancel it to start another.");
    const length = probeVideo(source).durationSec;
    if (!length) throw new Error("Video duration is unavailable.");
    const start = Math.round(startSec * 1000) / 1000;
    const durationSec = Math.min(DEEP_REVIEW_MAX_SEC, Math.floor((length - start) / STEP) * STEP);
    if (durationSec < STEP * 2) throw new Error("Mark the player at least half a second before the video ends.");
    const job: Job = { id: randomUUID(), matchId, videoSourceId: videoId, status: "QUEUED", startSec: start, durationSec, box, done: 0, total: Math.floor(durationSec / STEP), updatedAt: "", source, fingerprint: fingerprintOf(source), attempts: 0 };
    save(file, job);
    return view(job);
  });
}

export function cancelDeepReview(matchId: string, videoId: string): DeepReviewView {
  sourceOf(matchId, videoId);
  const file = jobFile(videoId);
  return withLocalFileLock(file, () => {
    const job = load(file);
    if (!job || job.matchId !== matchId) throw new Error("No deep review to cancel");
    if (["QUEUED", "RUNNING"].includes(job.status)) { job.status = "CANCELLED"; delete job.lease; save(file, job); }
    return view(job);
  });
}

export function queuedDeepReviews(): string[] {
  if (!deepReviewEnabled() || !existsSync(root())) return [];
  return readdirSync(root(), { withFileTypes: true }).filter((e) => e.isDirectory()).flatMap((e) => {
    const job = load(path.join(root(), e.name, "job.json"));
    return job && ["QUEUED", "RUNNING"].includes(job.status) && (!job.lease || job.lease.until <= Date.now()) ? [job.videoSourceId] : [];
  });
}

/** Accept only well-formed, in-range, ordered observations, and nothing FOUND after the engine stopped. */
export function checkObservations(rows: DeepObservation[], job: { startSec: number; durationSec: number; total: number }) {
  let last = -1, stopped = false;
  if (!Array.isArray(rows) || rows.length < 2 || rows.length > job.total) throw new Error("Deep review returned an incomplete result.");
  for (const row of rows) {
    const found = row.state === "FOUND";
    if (!Number.isFinite(row.t) || row.t <= last || row.t < job.startSec - 0.01 || row.t > job.startSec + job.durationSec + 0.01) throw new Error("Deep review returned invalid times.");
    if (!["FOUND", "UNCONFIRMED", "NOT_FOUND"].includes(row.state) || (row.state === "NOT_FOUND") !== (row.box === null)) throw new Error("Deep review returned an invalid state.");
    if (row.box && !(row.box.length === 4 && row.box.every((n) => Number.isFinite(n) && n >= 0 && n <= 1) && row.box[0] < row.box[2] && row.box[1] < row.box[3])) throw new Error("Deep review returned an invalid box.");
    if (found && stopped) throw new Error("Deep review resumed without confirmation.");
    if (!found) stopped = true;
    last = row.t;
  }
  return rows;
}

const children = new Set<ReturnType<typeof spawn>>();
export function stopDeepReviewProcesses() { for (const c of children) c.kill("SIGKILL"); }

export const runLocalModel: DeepRunner = (request, onProgress) => new Promise((resolve, reject) => {
  const python = process.env.SPORT_VIGIL_PYTHON!;
  // The model process gets no operator, worker or provider tokens.
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, VIGIL2_SAM_DIR: process.env.VIGIL2_SAM_DIR, VIGIL2_DEEP_REVIEW_DEVICE: process.env.VIGIL2_DEEP_REVIEW_DEVICE, PYTHONDONTWRITEBYTECODE: "1", PYTORCH_ENABLE_MPS_FALLBACK: "0" } as unknown as NodeJS.ProcessEnv;
  const child = spawn(python, ["-u", path.join(process.cwd(), "scripts", "deep-review.py")], { cwd: process.cwd(), env, stdio: ["pipe", "pipe", "ignore"] });
  children.add(child);
  keepAwakeWhile(child.pid);
  let buffer = "", settled = false;
  const finish = (fn: () => void) => { if (settled) return; settled = true; clearTimeout(timer); fn(); };
  const fail = (message: string) => finish(() => { child.kill("SIGKILL"); reject(new Error(message)); });
  const timer = setTimeout(() => fail("Deep review took too long and was stopped."), RUN_LIMIT_MS);
  child.on("error", () => fail("Deep review could not start."));
  child.on("exit", () => children.delete(child));
  child.on("close", () => fail("Deep review stopped before finishing."));
  child.stdin!.on("error", () => undefined);
  child.stdout!.setEncoding("utf8");
  child.stdout!.on("data", (chunk: string) => {
    buffer += chunk;
    if (buffer.length > 1024 * 1024) return fail("Deep review returned too much data.");
    for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
      const line = buffer.slice(0, at); buffer = buffer.slice(at + 1);
      try {
        const row = JSON.parse(line);
        if (row.type === "progress" && !onProgress(row.done, row.total)) return fail("Deep review cancelled.");
        if (row.type === "error") return fail(String(row.message).slice(0, 200));
        if (row.type === "result") return finish(() => resolve({ observations: row.observations, stoppedAtSec: row.stoppedAtSec, elapsedSec: row.elapsedSec }));
      } catch { return fail("Deep review returned an unreadable result."); }
    }
  });
  child.stdin!.end(JSON.stringify(request));
});

/** Worker only. One job at a time so it cannot compete with match analysis for memory. */
export async function runDeepReview(videoId: string, run: DeepRunner = runLocalModel): Promise<DeepReviewView | undefined> {
  const file = jobFile(videoId), token = randomUUID();
  const job = withLocalFileLock(file, () => {
    const row = load(file);
    if (!row || !["QUEUED", "RUNNING"].includes(row.status) || (row.lease && row.lease.until > Date.now())) return undefined;
    row.attempts++;
    if (row.attempts > 2) { row.status = "FAILED"; row.note = "Deep review was interrupted twice. Mark the player to try again."; delete row.lease; save(file, row); return undefined; }
    row.status = "RUNNING"; row.done = 0; row.lease = { token, until: Date.now() + LEASE_MS };
    save(file, row);
    return row;
  });
  if (!job) return undefined;
  const update = (fn: (row: Job) => void) => withLocalFileLock(file, () => {
    const row = load(file);
    if (!row || row.id !== job.id || row.status !== "RUNNING" || row.lease?.token !== token) return undefined;
    fn(row); save(file, row);
    return row;
  });
  try {
    const unchanged = () => sourceOf(job.matchId, videoId) === job.source && fingerprintOf(job.source) === job.fingerprint;
    if (!unchanged()) throw new Error("Video changed. Mark the player again.");
    const result = await run({ video: job.source, startSec: job.startSec, durationSec: job.durationSec, box: job.box }, (done) => !!update((row) => { row.done = Math.min(row.total, done); row.lease = { token, until: Date.now() + LEASE_MS }; }));
    const observations = checkObservations(result.observations, job);
    if (!unchanged()) throw new Error("Video changed. Mark the player again.");
    update((row) => { row.status = "COMPLETE"; row.done = row.total; row.observations = observations; row.stoppedAtSec = result.stoppedAtSec; row.elapsedSec = result.elapsedSec; delete row.lease; });
  } catch (error) {
    update((row) => { row.status = "FAILED"; row.note = error instanceof Error ? error.message : "Deep review failed"; delete row.lease; });
  }
  const final = load(file);
  return final ? view(final) : undefined;
}
