/**
 * Runs beside the detector and watches every person between two samples (scripts/pixel-follower.py).
 * It only ever adds evidence. When it is missing, slow or broken, samples simply have no movements
 * and people are linked by where they were expected to be.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { keepAwakeWhile } from "./keep-awake";
import type { Move } from "./link-people";

type Box = [number, number, number, number];
type Pair = [number, number] | null;
/** `to`: the people of the sample before, into this one. `from`: this sample's people, out of the one before. */
export type SampleMoves = { to: Pair[]; from: Pair[] };
type Waiting = { index: number; before: number; now: number; save: (index: number, moves: SampleMoves) => void };

const PASSED = ["PATH", "HOME", "TMPDIR", "LANG"];
const STALL_MS = 60_000, IDLE_MS = 30_000;
let open: Follower | undefined;

class Follower {
  private child: ChildProcess;
  private waiting: Waiting[] = []; private text = ""; private wake: (() => void)[] = [];
  private stall?: ReturnType<typeof setTimeout>; private idle?: ReturnType<typeof setTimeout>;
  over = false; next: number; private people = 0;
  constructor(readonly key: string, python: string, source: string, step: number, first: number) {
    this.next = first;
    this.child = spawn(python, ["-u", path.join(process.cwd(), "scripts", "pixel-follower.py"), source, String(step), String(first)], { stdio: ["pipe", "pipe", "ignore"], env: { ...Object.fromEntries(PASSED.map((k) => [k, process.env[k]])), PYTHONDONTWRITEBYTECODE: "1" } as unknown as NodeJS.ProcessEnv });
    keepAwakeWhile(this.child.pid);
    this.child.on("error", () => this.close()); this.child.on("exit", () => this.close()); this.child.stdin!.on("error", () => this.close());
    this.child.stdout!.setEncoding("utf8"); this.child.stdout!.on("data", (chunk: string) => {
      this.text += chunk; const lines = this.text.split("\n"); this.text = lines.pop()!;
      for (const line of lines) this.take(line);
    });
  }
  private take(line: string) {
    const job = this.waiting.shift(); if (!job || this.over) return this.close();
    try {
      const moves = JSON.parse(line) as SampleMoves;
      if (!sound(moves.to, job.before) || !sound(moves.from, job.now)) throw new Error("Unexpected answer");
      job.save(job.index, moves);
    } catch { return this.close(); }
    this.watch(); this.tell();
  }
  private watch() {
    if (this.stall) clearTimeout(this.stall); if (this.idle) clearTimeout(this.idle);
    if (this.waiting.length) this.stall = setTimeout(() => this.close(), STALL_MS);
    else { this.idle = setTimeout(() => this.close(), IDLE_MS); this.idle.unref(); }
  }
  private tell() { const all = this.wake; this.wake = []; for (const go of all) go(); }
  give(boxes: Box[], save: Waiting["save"]) {
    this.waiting.push({ index: this.next++, before: this.people, now: boxes.length, save }); this.people = boxes.length;
    this.child.stdin!.write(JSON.stringify(boxes) + "\n"); this.watch();
  }
  async settle(most: number) { while (!this.over && this.waiting.length > most) await new Promise<void>((resolve) => this.wake.push(resolve)); }
  close() {
    if (this.over) return; this.over = true;
    if (this.stall) clearTimeout(this.stall); if (this.idle) clearTimeout(this.idle);
    this.waiting = []; this.child.kill("SIGKILL"); this.tell();
  }
}

function sound(rows: unknown, count: number): rows is Pair[] {
  return Array.isArray(rows) && rows.length === count && rows.every((r) => r === null || (Array.isArray(r) && r.length === 2 && r.every((n) => Number.isFinite(n) && Math.abs(n) <= 2)));
}

/** Hands over one sample's people. `earlier` are the people of the sample before, needed only when starting afresh. */
export function watchPeople(input: { source: string; version: string; step: number; index: number; boxes: Box[]; earlier?: Box[]; save: Waiting["save"] }) {
  const python = process.env.SPORT_VIGIL_PYTHON;
  if (!python || !path.isAbsolute(python) || !existsSync(python)) return;
  const key = `${input.version}|${input.step}|${input.source}`;
  // A program that stopped is not started again for the same video: it would most likely stop again.
  if (open?.key === key && open.over && input.index === open.next) { open.next++; return; }
  if (open?.key !== key || open.next !== input.index) {
    open?.close();
    const lead = input.index > 0 && input.earlier;
    open = new Follower(key, python, input.source, input.step, lead ? input.index - 1 : input.index);
    if (lead) open.give(lead, () => undefined);
  }
  open.give(input.boxes, input.save);
}
/** Waits until at most `most` samples are still being watched. */
export async function settlePeople(most = 0) { await open?.settle(most); }
export function closePixelFollower() { open?.close(); open = undefined; }

/** One movement for each person, from the answers of each sample. */
export function joinMoves(people: { sample: number; place: number }[], counts: Map<number, number>, answers: Map<number, SampleMoves>): (Move | undefined)[] {
  return people.map(({ sample, place }) => {
    const mine = answers.get(sample), later = answers.get(sample + 1), count = counts.get(sample);
    const from = mine && mine.from.length === count ? mine.from[place] : null, to = later && later.to.length === count ? later.to[place] : null;
    return from || to ? { from, to } : undefined;
  });
}
