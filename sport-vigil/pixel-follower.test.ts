import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { linkPeople } from "./link-people";
import { closePixelFollower, joinMoves, settlePeople, watchPeople, type SampleMoves } from "./pixel-follower";
import type { FrameDetection } from "./tracks";

type Box = [number, number, number, number];
const box = (x: number, y = 0.5): Box => [x, y - 0.06, x + 0.02, y];
/** Stands in for the Python program: writes down how it was started, then runs `script` for each line. */
async function withProgram(script: string, check: (dir: string) => Promise<void>) {
  const dir = mkdtempSync(path.join(tmpdir(), "vigil-pixels-")), before = process.env.SPORT_VIGIL_PYTHON;
  try {
    const program = path.join(dir, "python");
    writeFileSync(program, `#!${process.execPath}\nconst fs=require("node:fs");fs.appendFileSync(${JSON.stringify(path.join(dir, "starts"))},JSON.stringify({args:process.argv.slice(4),env:process.env})+"\\n");let last=0;
require("node:readline").createInterface({input:process.stdin}).on("line",(line)=>{const n=JSON.parse(line).length;${script};last=n;});`);
    chmodSync(program, 0o700); process.env.SPORT_VIGIL_PYTHON = program;
    await check(dir);
  } finally {
    closePixelFollower(); if (before === undefined) delete process.env.SPORT_VIGIL_PYTHON; else process.env.SPORT_VIGIL_PYTHON = before;
    rmSync(dir, { recursive: true, force: true });
  }
}
const starts = (dir: string) => readFileSync(path.join(dir, "starts"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; env: Record<string, string> });
const GOOD = `console.log(JSON.stringify({to:Array(last).fill([0.01,0]),from:Array(n).fill([-0.01,0])}))`;
const give = (index: number, count: number, got: Map<number, SampleMoves>, earlier?: Box[], version = "v") =>
  watchPeople({ source: "/a/video.mp4", version, step: 0.5, index, boxes: Array.from({ length: count }, (_, i) => box(i / 10)), earlier, save: (i, m) => got.set(i, m) });

test("one program watches a whole video, and answers go to the right samples", () => withProgram(GOOD, async (dir) => {
  const got = new Map<number, SampleMoves>();
  give(0, 2, got); give(1, 3, got, [box(0), box(0.1)]); give(2, 1, got, [box(0)]);
  await settlePeople();
  assert.deepEqual([...got].map(([i, m]) => [i, m.to.length, m.from.length]), [[0, 0, 2], [1, 2, 3], [2, 3, 1]]);
  assert.equal(starts(dir).length, 1); assert.deepEqual(starts(dir)[0]!.args, ["/a/video.mp4", "0.5", "0"]);
}));
test("the program is never told the sign-in code", () => withProgram(GOOD, async (dir) => {
  process.env.VIGIL_OPERATOR_TOKEN = "never-pass-this";
  try { give(0, 1, new Map()); await settlePeople(); assert.ok(!JSON.stringify(starts(dir)).includes("never-pass-this")); } finally { delete process.env.VIGIL_OPERATOR_TOKEN; }
}));
test("after a restart it begins one sample earlier, so no movement is lost", () => withProgram(GOOD, async (dir) => {
  const got = new Map<number, SampleMoves>();
  give(7, 2, got, [box(0), box(0.1), box(0.2)]); await settlePeople();
  assert.equal(starts(dir)[0]!.args[2], "6"); assert.deepEqual([...got.keys()], [7]); assert.equal(got.get(7)!.to.length, 3);
}));
for (const [name, script] of [["stops", "process.exit(1)"], ["talks nonsense", "console.log('hello')"], ["answers for the wrong number of people", "console.log(JSON.stringify({to:[],from:[[0,0],[0,0],[0,0]]}))"], ["gives impossible movements", "console.log(JSON.stringify({to:[],from:[[1e9,0]]}))"]] as const)
  test(`the analysis carries on when the program ${name}`, () => withProgram(script, async (dir) => {
    const got = new Map<number, SampleMoves>();
    give(0, 1, got); await settlePeople(); give(1, 1, got, [box(0)]); give(2, 1, got, [box(0)]); await settlePeople();
    assert.equal(got.size, 0); assert.equal(starts(dir).length, 1, "it is not started again and again");
  }));
test("without Python nothing is started and nothing waits", async () => {
  const before = process.env.SPORT_VIGIL_PYTHON; delete process.env.SPORT_VIGIL_PYTHON;
  try { give(0, 1, new Map()); await settlePeople(); } finally { if (before !== undefined) process.env.SPORT_VIGIL_PYTHON = before; }
  assert.ok(existsSync(path.join(process.cwd(), "scripts", "pixel-follower.py")));
});
test("answers that do not fit the people in a sample are left out", () => {
  const people = [{ sample: 0, place: 0 }, { sample: 0, place: 1 }, { sample: 1, place: 0 }];
  const counts = new Map([[0, 2], [1, 1]]);
  assert.deepEqual(joinMoves(people, counts, new Map([[1, { to: [[0.1, 0], null], from: [[-0.1, 0]] }]])), [{ from: null, to: [0.1, 0] }, undefined, { from: [-0.1, 0], to: null }]);
  assert.deepEqual(joinMoves(people, counts, new Map([[1, { to: [[0.1, 0]], from: [] }]])), [undefined, undefined, undefined]);
});

test("two players who swap places keep their own tracks when their pixels were watched", () => {
  const H = 0.06, W = 0.018, others = [[0.12, 0.3], [0.25, 0.62], [0.67, 0.58], [0.79, 0.45], [0.9, 0.71]];
  const at = (f: number, x: number, y: number): FrameDetection => ({ frameIndex: f, tSec: f / 2, bbox: [x - W / 2, y - H, x + W / 2, y], confidence: 0.9, className: "person", role: "PLAYER" });
  const rows = [0, 1].flatMap((f) => [at(f, f ? 0.48 : 0.45, 0.4), at(f, f ? 0.45 : 0.48, 0.4), ...others.map(([x, y]) => at(f, x!, y!))]);
  const n = others.length + 2, still = others.map(() => [0, 0] as [number, number]);
  const to = [[0.03, 0], [-0.03, 0], ...still] as [number, number][], from = [[-0.03, 0], [0.03, 0], ...still] as [number, number][];
  const blind = linkPeople(rows).labeled, seen = linkPeople(rows, { moves: rows.map((_, i) => (i < n ? { to: to[i] } : { from: from[i - n] })) }).labeled;
  assert.notEqual(blind[0]!.trackId, blind[n]!.trackId);
  for (let i = 0; i < n; i += 1) assert.equal(seen[i]!.trackId, seen[n + i]!.trackId);
});
