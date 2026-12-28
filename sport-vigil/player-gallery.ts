/**
 * After a whole match is analysed, sorts everybody in it into people to choose from (scripts/player-gallery.py).
 * It never names anyone: a parent picks their player from pictures, then taps them again at moments where they are missing.
 * Only a yes is kept, as a follow (see follows.ts), so everything built on follows works and can be undone.
 * Off unless VIGIL2_LOOKS_DIR is set; nothing else changes without it.
 */
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { atomicJson, withLocalFileLock } from "./atomic-files";
import { familyPath } from "./family";
import { keepAwakeWhile } from "./keep-awake";
import { linkPeople } from "./link-people";
import { getSportState, mutateSport, sportDataFile } from "./store";
import { cropOf, frameAt, sourceFor } from "./suggestions";
import { boxIou } from "./tracks";
import type { PlayerDetection, PlayerFollow } from "./types";

type Box = [number, number, number, number];
/** sample number, seconds, box, group */
export type GalleryRow = [number, number, number, number, number, number, number];
type Person = [number, number, number, number, number, number, number];
export type GalleryInput = { step: number; aspect: number; people: Person[] };
type Status = "RUNNING" | "COMPLETE" | "FAILED";
type Job = { id: string; runId: string; status: Status; done: number; total: number; attempts: number; note?: string; lease?: { token: string; until: number } };
type Answer = { playerId: string; groups: number[]; answer: "YES" | "NO" | "SKIP"; not?: number[] };
export type GalleryRunner = (request: { video: string; out: string; input: GalleryInput }, onProgress: (done: number, total: number) => boolean) => Promise<number[]>;
/** Finds people halfway between the samples, a slice at a time. True when every slice is done. */
export type Looker = (request: { video: string; out: string; step: number; count: number }, onProgress: (done: number, total: number) => boolean) => Promise<boolean>;
export type Asker = (state: string, want: { mine: number[]; no: number[]; quiet: number[]; busy: number[]; show: number; pick?: number }) => Promise<{ at?: number | null; next?: [number, number][]; sure?: number[] }>;

/** Pictures looked at in one go: about five minutes, so one long match does not hold up other work. */
const SLICE = 1000;
const LEASE_MS = 120_000, RUN_LIMIT_MS = 60 * 60_000, ASK_LIMIT_MS = 60_000;
/** Boxes of one person closer than this belong to one stretch of film. */
const STRETCH_GAP_SEC = 1.6;
export const PEOPLE_SHOWN = 12;
/** At one moment, the likeliest people. */
export const TAP_SHOWN = 9;

/** Looking twice as often keeps people apart better, but takes as long as a second player search. VIGIL2_LOOKS_BETWEEN=off goes back. */
const looksBetween = (step: number) => !!process.env.VIGIL2_DETECTOR_DIR && process.env.VIGIL2_LOOKS_BETWEEN !== "off" && Math.abs(step - 0.5) < 0.01;
export function galleryEnabled() { return !!process.env.VIGIL2_LOOKS_DIR && !!process.env.SPORT_VIGIL_PYTHON; }
function folder(videoId: string) {
  return path.join(familyPath("jobs", () => process.env.SPORT_VIGIL_JOB_DIR?.trim() || path.join(path.dirname(sportDataFile()), "sport-analysis-jobs")), "gallery", createHash("sha256").update(videoId).digest("hex"));
}
const files = (videoId: string) => { const dir = folder(videoId); return { dir, job: path.join(dir, "job.json"), rows: path.join(dir, "people.json"), numbers: path.join(dir, "looks.npz"), between: path.join(dir, "between.jsonl"), answers: path.join(dir, "answers.json") }; };
const read = <T>(file: string): T | undefined => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : undefined);
export function forgetGallery(videoId: string) {
  const { dir, job } = files(videoId);
  if (existsSync(dir)) withLocalFileLock(job, () => rmSync(dir, { recursive: true, force: true }));
}

/** Analysed videos whose people are not sorted yet. */
export function queuedGalleries(): string[] {
  if (!galleryEnabled()) return [];
  return getSportState().videoSources.filter((video) => {
    if (!video.analysisRunId || !video.storagePath) return false;
    const job = read<Job>(files(video.id).job);
    return !job || job.runId !== video.analysisRunId || (job.status === "RUNNING" && (job.lease?.until ?? 0) <= Date.now());
  }).map((video) => video.id);
}

/** Short tracks that hold one person almost always, plus the longer ones used to steady the picture. */
function stepBetween(rows: PlayerDetection[]) {
  const times = [...new Set(rows.map((row) => row.tSec))].sort((a, b) => a - b);
  const step = times.slice(1).reduce((least, t, i) => Math.min(least, t - times[i]!), Infinity);
  if (!Number.isFinite(step) || step <= 0) throw new Error("Not enough of the video was analysed.");
  return step;
}
/** `between`: people halfway after each sample, box and score. They help follow everybody, and are left out of the result. */
export function galleryInput(rows: PlayerDetection[], aspect: number, between: number[][][] = []): GalleryInput {
  const step = stepBetween(rows), fine = between.length ? step / 2 : step;
  const seen = rows.map((row, from) => ({ from, frameIndex: Math.round(row.tSec / fine), tSec: row.tSec, bbox: row.bbox, confidence: row.confidence, className: row.className, role: row.role }));
  const extra = between.flatMap((people, i) => people.map((p) => ({ from: -1, frameIndex: i * 2 + 1, tSec: (i + 0.5) * step, bbox: p.slice(0, 4) as Box, confidence: p[4]!, className: "person", role: "PLAYER" as const })));
  const all = extra.length ? [...seen, ...extra].sort((a, b) => a.frameIndex - b.frameIndex) : seen, linked = linkPeople(all.map(({ from: _, ...row }) => row), { aspect }).labeled;
  const short: { trackId: string }[] = []; all.forEach((row, i) => { if (row.from >= 0) short[row.from] = linked[i]!; });
  const number = (ids: string[]) => { const seen = new Map<string, number>(); return ids.map((id) => seen.get(id) ?? (seen.set(id, seen.size), seen.size - 1)); };
  const a = number(short.map((row) => row.trackId)), b = number(rows.map((row, i) => row.trackId ?? `alone-${i}`));
  return { step, aspect, people: rows.map((row, i) => [Math.round(row.tSec / step), ...row.bbox, a[i]!, b[i]!]) };
}

const children = new Set<ReturnType<typeof spawn>>();
export function stopGalleryProcesses() { for (const child of children) child.kill("SIGKILL"); }
/** One run of the helper: JSON in, JSON lines out. It gets no sign-in secrets. */
function helper(args: string[], input: unknown, limit: number, onLine: (row: Record<string, unknown>) => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, VIGIL2_LOOKS_DIR: process.env.VIGIL2_LOOKS_DIR, VIGIL2_DETECTOR_DEVICE: process.env.VIGIL2_DETECTOR_DEVICE, VIGIL2_DETECTOR_DIR: process.env.VIGIL2_DETECTOR_DIR, PYTHONDONTWRITEBYTECODE: "1", HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1" } as unknown as NodeJS.ProcessEnv;
    const child = spawn(process.env.SPORT_VIGIL_PYTHON!, ["-u", path.join(process.cwd(), "scripts", "player-gallery.py"), ...args], { cwd: process.cwd(), env, stdio: ["pipe", "pipe", "ignore"] });
    children.add(child); keepAwakeWhile(child.pid);
    let text = "", failed = "";
    const stop = (why: string) => { failed ||= why; child.kill("SIGKILL"); };
    const timer = setTimeout(() => stop("Sorting people took too long and was stopped."), limit);
    child.on("error", () => { failed ||= "Sorting people could not start."; });
    child.on("close", (code) => { children.delete(child); clearTimeout(timer); if (failed || code !== 0) reject(new Error(failed || "Sorting people stopped before finishing.")); else resolve(); });
    child.stdin!.on("error", () => undefined);
    child.stdout!.setEncoding("utf8");
    child.stdout!.on("data", (chunk: string) => {
      text += chunk; const lines = text.split("\n"); text = lines.pop()!;
      for (const line of lines) try { if (!onLine(JSON.parse(line))) stop("Sorting people was stopped."); } catch { stop("Sorting people returned an unreadable result."); }
    });
    child.stdin!.end(JSON.stringify(input));
  });
}
const runLocal: GalleryRunner = async ({ video, out, input }, onProgress) => {
  let groups: number[] | undefined;
  await helper(["prepare", video, out], input, RUN_LIMIT_MS, (row) => { if (Array.isArray(row.groups)) groups = row.groups as number[]; return typeof row.done === "number" ? onProgress(row.done, Number(row.total)) : true; });
  if (!groups) throw new Error("Sorting people returned nothing.");
  return groups;
};
const lookLocal: Looker = async ({ video, out, step, count }, onProgress) => {
  let ready = false;
  await helper(["between", video, out], { step, count, most: SLICE }, RUN_LIMIT_MS, (row) => { if (row.ready === true) ready = true; return onProgress(Number(row.done), Number(row.total)); });
  return ready;
};
const askLocal: Asker = async (state, want) => {
  let found: Awaited<ReturnType<Asker>> = {};
  await helper(["ask", state], want, ASK_LIMIT_MS, (row) => { found = row as typeof found; return true; });
  return found;
};

/** Worker only. */
export async function runGallery(videoId: string, run: GalleryRunner = runLocal, look: Looker = lookLocal): Promise<Pick<Job, "id" | "status" | "note"> | undefined> {
  const video = getSportState().videoSources.find((row) => row.id === videoId);
  if (!video?.storagePath || !video.analysisRunId) return undefined;
  const at = files(videoId), token = randomUUID(), runId = video.analysisRunId;
  mkdirSync(at.dir, { recursive: true, mode: 0o700 });
  const job = withLocalFileLock(at.job, () => {
    const old = read<Job>(at.job), same = old?.runId === runId ? old : undefined;
    if (same && (same.status !== "RUNNING" || (same.lease?.until ?? 0) > Date.now())) return undefined;
    const next: Job = { id: same?.id ?? randomUUID(), runId, status: "RUNNING", done: same?.done ?? 0, total: same?.total ?? 1, attempts: (same?.attempts ?? 0) + 1, lease: { token, until: Date.now() + LEASE_MS } };
    if (next.attempts > 2) { next.status = "FAILED"; next.note = "Sorting people was interrupted twice. You can still mark your player in the video."; delete next.lease; }
    if (!same) for (const file of [at.rows, at.numbers, at.answers, at.between]) rmSync(file, { force: true });
    atomicJson(at.job, next);
    return next.status === "RUNNING" ? next : undefined;
  });
  if (!job) return undefined;
  const update = (fn: (row: Job) => void) => existsSync(at.dir) && withLocalFileLock(at.job, () => {
    const row = read<Job>(at.job);
    if (!row || row.lease?.token !== token) return false;
    fn(row); atomicJson(at.job, row);
    return true;
  });
  try {
    const rows = getSportState().detections.filter((row) => row.videoSourceId === videoId).sort((a, b) => a.tSec - b.tSec);
    if (rows.length < 20) throw new Error("Too few people were found in this video to sort.");
    const step = stepBetween(rows), count = Math.round(rows.at(-1)!.tSec / step), extra = looksBetween(step);
    const progress = (from: number) => (done: number, total: number) => !!update((row) => { row.done = from * total + done; row.total = (extra ? 2 : 1) * total; row.lease = { token, until: Date.now() + LEASE_MS }; });
    if (extra && !(await look({ video: video.storagePath, out: at.between, step, count }, progress(0)))) {
      // More slices to go. Handing back lets other work in; a slice that finished clears the count of interruptions.
      update((row) => { row.attempts = 0; delete row.lease; });
      return { id: job.id, status: "RUNNING" };
    }
    const between = extra && existsSync(at.between) ? readFileSync(at.between, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as number[][]) : [];
    const input = galleryInput(rows, video.width && video.height ? video.width / video.height : 16 / 9, between);
    const groups = await run({ video: video.storagePath, out: at.numbers, input }, progress(extra ? 1 : 0));
    if (groups.length !== rows.length || !groups.every((g) => Number.isInteger(g) && g >= 0)) throw new Error("Sorting people returned an incomplete result.");
    update((row) => {
      atomicJson(at.rows, rows.map((person, i): GalleryRow => [input.people[i]![0], person.tSec, ...person.bbox, groups[i]!]));
      row.status = "COMPLETE"; row.done = row.total; delete row.lease;
    });
    rmSync(at.between, { force: true });
  } catch (error) {
    update((row) => { row.status = "FAILED"; row.note = error instanceof Error ? error.message : "Sorting people failed"; delete row.lease; });
  }
  const last = read<Job>(at.job);
  return last && { id: last.id, status: last.status, note: last.note };
}

let kept: { key: string; groups: Map<number, GalleryRow[]> } | undefined;
function open(matchId: string, videoSourceId: string, playerId: string) {
  const { state, video, follows } = sourceFor(matchId, videoSourceId, playerId), at = files(videoSourceId), job = galleryEnabled() ? read<Job>(at.job) : undefined;
  if (!job || job.status !== "COMPLETE" || job.runId !== video.analysisRunId) return { state, video, follows, at, job };
  const key = `${at.rows}|${job.id}`;
  if (kept?.key !== key) {
    const groups = new Map<number, GalleryRow[]>();
    for (const row of read<GalleryRow[]>(at.rows)!) { const list = groups.get(row[6]); if (list) list.push(row); else groups.set(row[6], [row]); }
    kept = { key, groups };
  }
  return { state, video, follows, at, job, groups: kept.groups };
}
const boxOf = (row: GalleryRow): Box => [row[2], row[3], row[4], row[5]];
const idFor = (job: Job, group: number) => `follow:pick:${job.id}:${group}:`;

/** Groups a person already gave this player: picked here, or followed in the video by marking them once. */
export function groupsOf(groups: Map<number, GalleryRow[]>, follows: PlayerFollow[], prefix: string): number[] {
  const out = new Set<number>();
  for (const follow of follows) if (follow.id.startsWith(prefix)) out.add(Number(follow.id.slice(prefix.length).split(":")[0]));
  const marked = follows.filter((row) => !row.id.startsWith("follow:pick:"));
  if (marked.length) for (const [group, rows] of groups) {
    let inside = 0, same = 0;
    for (const row of rows) for (const follow of marked) {
      if (row[1] < follow.startSec || row[1] > follow.endSec) continue;
      const near = follow.path.reduce((best, p) => (Math.abs(p[0] - row[1]) < Math.abs(best[0] - row[1]) ? p : best));
      inside++; if (Math.abs(near[0] - row[1]) <= 0.15 && boxIou(boxOf(row), [near[1], near[2], near[3], near[4]]) >= 0.5) same++;
    }
    if (same >= 2 && same >= inside * 0.8) out.add(group);
  }
  return [...out].sort((a, b) => a - b);
}

export type GalleryView = { enabled: boolean; status: Status | "WAITING"; done: number; total: number; note?: string; picked: number; foundSec: number; answered: number };
export function galleryView(matchId: string, videoSourceId: string, playerId: string): GalleryView {
  const { follows, at, job, groups, video } = open(matchId, videoSourceId, playerId);
  const current = job?.runId === video.analysisRunId ? job : undefined;
  return {
    enabled: galleryEnabled() && !!video.analysisRunId, status: current?.status ?? "WAITING", done: current?.done ?? 0, total: current?.total ?? 1, note: current?.note,
    picked: groups && job ? groupsOf(groups, follows, `follow:pick:${job.id}:`).length : 0,
    foundSec: follows.reduce((sum, row) => sum + row.endSec - row.startSec, 0),
    answered: (read<Answer[]>(at.answers) ?? []).filter((row) => row.playerId === playerId).length,
  };
}

export type GalleryPerson = { group: number; pictures: { tSec: number; picture: string }[]; seconds: number };
/** The clearest picture from each part of the group's time, so a mixed-up group shows itself. */
export function clearest(rows: GalleryRow[], count: number): GalleryRow[] {
  const size = (row: GalleryRow) => (row[4] - row[2]) * (row[5] - row[3]);
  return Array.from({ length: Math.min(count, rows.length) }, (_, i, all = Math.min(count, rows.length)) => rows.slice(Math.floor((i * rows.length) / all), Math.floor(((i + 1) * rows.length) / all)).reduce((best, row) => (size(row) > size(best) ? row : best)));
}

/** People to choose from. Once somebody was chosen: who was there at the moment most worth asking about. With `group`: that person at several moments, then others who clearly are the same person, for the parent to check. */
export async function galleryNext(input: { matchId: string; videoSourceId: string; playerId: string; from?: number; group?: number }, ask: Asker = askLocal): Promise<{ people: GalleryPerson[]; more: boolean; question: boolean; atSec?: number }> {
  const { state, video, follows, at, job, groups } = open(input.matchId, input.videoSourceId, input.playerId);
  if (!groups || !job) throw new Error("People are not sorted yet.");
  const said = (answer: Answer["answer"]) => (read<Answer[]>(at.answers) ?? []).filter((row) => row.playerId === input.playerId && (row.answer === answer || (answer === "NO" && row.not))).flatMap((row) => (row.answer === answer ? row.groups : row.not!));
  const mine = groupsOf(groups, follows, `follow:pick:${job.id}:`), no = said("NO");
  // Somebody else's player is not offered.
  const others = state.follows.filter((row) => row.videoSourceId === video.id && row.playerId !== input.playerId), taken = groupsOf(groups, others, `follow:pick:${job.id}:`);
  let ids: number[], more = false, atSec: number | undefined, wanted: { group: number; row: GalleryRow }[];
  const question = input.group !== undefined;
  const samples = new Set([...groups.values()].flatMap((rows) => rows.filter((row) => follows.some((f) => row[1] >= f.startSec && row[1] <= f.endSec)).map((row) => row[0])));
  const known = { mine, no: [...no, ...taken], quiet: said("SKIP"), busy: [...samples], show: TAP_SHOWN };
  if (input.group !== undefined) {
    const pick = input.group;
    if (!groups.has(pick)) throw new Error("Choose one of the people shown.");
    const sure = mine.includes(pick) ? [] : (await ask(at.numbers, { ...known, pick })).sure ?? [];
    ids = [pick, ...sure.filter((group) => group !== pick && groups.has(group) && stretches(groups.get(group)!).length)].slice(0, PEOPLE_SHOWN);
    wanted = ids.flatMap((group, i) => clearest(groups.get(group)!, i ? 1 : 4).map((row) => ({ group, row })));
  } else if (mine.length) {
    const found = await ask(at.numbers, known);
    wanted = (found.next ?? []).flatMap(([group]) => { const row = groups.get(group)?.find((item) => item[0] === found.at); return row ? [{ group, row }] : []; });
    ids = wanted.map((item) => item.group); atSec = wanted[0]?.row[1];
  } else {
    const from = Math.max(0, Math.floor(input.from ?? 0)), all = [...groups].filter(([group, rows]) => rows.length >= 4 && !no.includes(group) && !taken.includes(group)).sort((a, b) => b[1].length - a[1].length).map(([group]) => group);
    ids = all.slice(from, from + PEOPLE_SHOWN); more = all.length > from + PEOPLE_SHOWN;
    wanted = ids.flatMap((group) => clearest(groups.get(group)!, 1).map((row) => ({ group, row })));
  }
  const frames = new Map<number, ReturnType<typeof frameAt>>(), done: ({ tSec: number; picture: string } | undefined)[] = [];
  for (let i = 0; i < wanted.length; i += 4) done.push(...await Promise.all(wanted.slice(i, i + 4).map(async ({ row }) => {
    if (!frames.has(row[1])) frames.set(row[1], frameAt(video.storagePath, row[1]));
    const image = await frames.get(row[1])!, picture = image && await cropOf(image, boxOf(row));
    return picture ? { tSec: row[1], picture } : undefined;
  })));
  const people = ids.map((group) => ({ group, seconds: groups.get(group)!.length * (groups.get(group)!.length > 1 ? stepOf(groups.get(group)!) : 0.5), pictures: wanted.flatMap((w, i) => (w.group === group && done[i] ? [done[i]!] : [])) }));
  return { people: people.filter((row) => row.pictures.length), more, question, atSec };
}
const stepOf = (rows: GalleryRow[]) => { const a = rows[0]!, b = rows.at(-1)!; return b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) : 0.5; };

export function stretches(rows: GalleryRow[]): GalleryRow[][] {
  const out: GalleryRow[][] = [];
  for (const row of [...rows].sort((a, b) => a[1] - b[1])) { const last = out.at(-1); if (last && row[1] - last.at(-1)![1] <= STRETCH_GAP_SEC) last.push(row); else out.push([row]); }
  return out.filter((list) => list.length >= 2);
}

/** Yes counts these groups' moments for the player; `not` holds the ones the parent took out while checking. No rules out everybody shown. Not sure counts nothing and asks about somebody else next. */
export function answerGallery(input: { matchId: string; videoSourceId: string; playerId: string; groups: unknown; answer: unknown; not?: unknown }) {
  const { follows, job, groups, at } = open(input.matchId, input.videoSourceId, input.playerId), { groups: chosen, answer, not = [] } = input;
  if (!groups || !job) throw new Error("People are not sorted yet.");
  const listed = (list: unknown): list is number[] => Array.isArray(list) && list.length <= PEOPLE_SHOWN && new Set(list).size === list.length && list.every((group) => typeof group === "number" && groups.has(group));
  if (!listed(chosen) || !chosen.length || !listed(not) || not.some((group) => chosen.includes(group)) || (answer !== "YES" && answer !== "NO" && answer !== "SKIP")) throw new Error("Choose one of the people shown.");
  withLocalFileLock(at.job, () => {
    // A yes whose film was removed from the list since then may be asked again.
    const mine = groupsOf(groups, follows, `follow:pick:${job.id}:`), answers = (read<Answer[]>(at.answers) ?? []).filter((row) => row.playerId !== input.playerId || row.answer !== "YES" || row.groups.some((group) => mine.includes(group)));
    if (chosen.some((group) => mine.includes(group) || answers.some((row) => row.playerId === input.playerId && (row.answer === "NO" ? row.groups : row.not ?? []).includes(group)))) throw new Error("That one was already answered.");
    if (answer === "YES") {
      const rows = chosen.flatMap((group) => groups.get(group)!), parts = chosen.flatMap((group) => stretches(groups.get(group)!).map((part, i) => ({ id: `${idFor(job, group)}${i}`, part })));
      if (!parts.length) throw new Error("These moments are too short to count.");
      if (new Set(rows.map((row) => row[0])).size !== rows.length) throw new Error("Two of these are in the picture at the same time, so they cannot be the same person.");
      if (follows.some((f) => rows.some((row) => { const p = f.path.find((x) => Math.abs(x[0] - row[1]) <= 0.05); return p && boxIou(boxOf(row), [p[1], p[2], p[3], p[4]]) < 0.1; }))) throw new Error("Your player is already somewhere else in the picture at that time. Undo one of them first.");
      mutateSport((state) => {
        const theirs = state.follows.filter((row) => row.videoSourceId === input.videoSourceId && row.playerId !== input.playerId);
        if (theirs.some((f) => rows.some((row) => { const p = f.path.find((x) => Math.abs(x[0] - row[1]) <= 0.05); return p && boxIou(boxOf(row), [p[1], p[2], p[3], p[4]]) >= 0.5; }))) throw new Error("This was already saved for another player. Remove it there first.");
        state.follows = [...state.follows, ...parts.map(({ id, part }): PlayerFollow => ({ id, matchId: input.matchId, videoSourceId: input.videoSourceId, playerId: input.playerId, startSec: part[0]![1], endSec: part.at(-1)![1], path: part.map((row) => [row[1], ...boxOf(row)]), createdAt: new Date().toISOString() }))];
      });
    }
    atomicJson(at.answers, [...answers, { playerId: input.playerId, groups: chosen, answer, ...(not.length ? { not } : {}) } satisfies Answer]);
  });
}

/** Takes back this player's last answer, and the film it added. */
export function undoGallery(input: { matchId: string; videoSourceId: string; playerId: string }) {
  const { job, groups, at } = open(input.matchId, input.videoSourceId, input.playerId);
  if (!groups || !job) throw new Error("People are not sorted yet.");
  withLocalFileLock(at.job, () => {
    const answers = read<Answer[]>(at.answers) ?? [], i = answers.findLastIndex((row) => row.playerId === input.playerId);
    if (i < 0) throw new Error("There is nothing to undo.");
    const [last] = answers.splice(i, 1);
    if (last!.answer === "YES") mutateSport((state) => { state.follows = state.follows.filter((row) => row.playerId !== input.playerId || !last!.groups.some((group) => row.id.startsWith(idFor(job, group)))); });
    atomicJson(at.answers, answers);
  });
}
