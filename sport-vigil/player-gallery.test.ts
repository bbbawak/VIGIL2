import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { writeSyntheticPitchClip } from "./decode";
import { answerGallery, clearest, forgetGallery, galleryInput, galleryNext, galleryView, queuedGalleries, runGallery, stretches, undoGallery, type GalleryRow, type GalleryRunner } from "./player-gallery";
import { getSportState, mutateSport } from "./store";
import { emptySportState } from "./types";

const dir = mkdtempSync(path.join(tmpdir(), "vigil2-gallery-test-")), clip = path.join(dir, "clip.mp4"), saved = { ...process.env };
const where = { matchId: "m1", videoSourceId: "v1", playerId: "kid" };
/** Three people standing apart for 4 seconds. Each breaks into two groups: 0,1 then 10,11 and so on. */
const person = (t: number, who: number) => ({ id: `d${t}-${who}`, matchId: "m1", videoSourceId: "v1", frameIndex: t * 2, tSec: t, bbox: [0.1 + who * 0.3, 0.4, 0.15 + who * 0.3, 0.6], confidence: 0.9, className: "person", role: "PLAYER", trackId: `T${who}`, visibility: "good" });
const groupOf = (row: number[], who: number) => who * 10 + (row[0]! >= 4 ? 1 : 0);
const sorter: GalleryRunner = async ({ input }, progress) => { assert.equal(progress(1, 2), true); return input.people.map((row) => groupOf(row, Math.round((row[1] - 0.1) / 0.3))); };
const nobody = async () => [] as [number, number][];

before(() => { Object.assign(process.env, { SPORT_VIGIL_DATA_FILE: path.join(dir, "s.json"), SPORT_VIGIL_JOB_DIR: path.join(dir, "jobs"), SPORT_VIGIL_PYTHON: process.execPath }); assert.equal(writeSyntheticPitchClip(clip, 4).ok, true); });
after(() => { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  process.env.VIGIL2_LOOKS_DIR = dir; rmSync(path.join(dir, "jobs"), { recursive: true, force: true });
  mutateSport((state) => { Object.assign(state, emptySportState()); state.videoSources = [{ id: "v1", matchId: "m1", label: "clip", storagePath: clip, analysisRunId: "run1", width: 1280, height: 720 } as never]; state.players = [{ id: "kid" }, { id: "friend" }] as never; state.detections = Array.from({ length: 8 }, (_, i) => [0, 1, 2].map((who) => person(i / 2, who))).flat() as never; });
});

describe("Player gallery", () => {
  it("does nothing unless turned on, and sorts each analysis once", async () => {
    delete process.env.VIGIL2_LOOKS_DIR; assert.deepEqual(queuedGalleries(), []); assert.equal(galleryView("m1", "v1", "kid").enabled, false);
    process.env.VIGIL2_LOOKS_DIR = dir; assert.deepEqual(queuedGalleries(), ["v1"]);
    assert.equal((await runGallery("v1", sorter))?.status, "COMPLETE"); assert.deepEqual(queuedGalleries(), []); assert.equal(await runGallery("v1", sorter), undefined);
    mutateSport((state) => { state.videoSources = state.videoSources.map((row) => ({ ...row, analysisRunId: "run2" })); }); assert.deepEqual(queuedGalleries(), ["v1"]);
    assert.equal(galleryView("m1", "v1", "kid").status, "WAITING");
  });

  it("names nobody and changes no match data by itself", async () => {
    const before = JSON.stringify(getSportState()); await runGallery("v1", sorter);
    const seen = await galleryNext(where, nobody); assert.equal(seen.question, false); assert.equal(seen.people.length, 6); assert.match(seen.people[0]!.pictures[0]!.picture, /^data:image\/jpeg/);
    assert.equal(JSON.stringify(getSportState()), before);
  });

  it("counts only a yes, asks about the rest, and can undo", async () => {
    await runGallery("v1", sorter); answerGallery({ ...where, group: 0, answer: "YES" });
    const [film] = getSportState().follows; assert.equal(getSportState().follows.length, 1); assert.deepEqual([film!.playerId, film!.startSec, film!.endSec, film!.path.length], ["kid", 0, 1.5, 4]);
    let asked: unknown; const next = await galleryNext(where, async (_, want) => { asked = want; return [[1, 0.9]]; });
    assert.deepEqual(asked, { mine: [0], no: [], busy: [0, 1, 2, 3] }); assert.equal(next.question, true); assert.equal(next.people[0]!.group, 1); assert.equal(next.people[0]!.pictures.length, 4);
    answerGallery({ ...where, group: 11, answer: "NO" }); answerGallery({ ...where, group: 21, answer: "SKIP" }); assert.equal(getSportState().follows.length, 1);
    await galleryNext(where, async (_, want) => { asked = want; return []; }); assert.deepEqual((asked as { no: number[] }).no, [11, 21]);
    assert.throws(() => answerGallery({ ...where, group: 11, answer: "YES" }), /already answered/);
    undoGallery(where); undoGallery(where); undoGallery(where); assert.equal(getSportState().follows.length, 0); assert.throws(() => undoGallery(where), /nothing to undo/);
  });

  it("refuses two places at once, another player's film, and made-up answers", async () => {
    await runGallery("v1", sorter); answerGallery({ ...where, group: 0, answer: "YES" });
    assert.throws(() => answerGallery({ ...where, group: 10, answer: "YES" }), /somewhere else/);
    assert.throws(() => answerGallery({ ...where, playerId: "friend", group: 0, answer: "YES" }), /another player/);
    assert.throws(() => answerGallery({ ...where, group: 99, answer: "YES" }), /people shown/); assert.throws(() => answerGallery({ ...where, group: 1, answer: "MAYBE" }), /people shown/);
    assert.throws(() => answerGallery({ ...where, playerId: "nobody", group: 1, answer: "YES" }), /Player not found/);
    assert.ok(!(await galleryNext({ ...where, playerId: "friend" }, nobody)).people.some((row) => row.group === 0)); assert.equal(getSportState().follows.length, 1);
  });

  it("one sorting serves several players", async () => {
    await runGallery("v1", sorter); answerGallery({ ...where, group: 0, answer: "YES" }); answerGallery({ ...where, playerId: "friend", group: 10, answer: "YES" });
    assert.deepEqual(getSportState().follows.map((row) => row.playerId), ["kid", "friend"]); assert.equal(galleryView("m1", "v1", "friend").picked, 1); assert.deepEqual(queuedGalleries(), []);
  });

  it("starts from a player marked in the video, and asks again after film is removed", async () => {
    await runGallery("v1", sorter);
    mutateSport((state) => { state.follows = [{ id: "follow:x", matchId: "m1", videoSourceId: "v1", playerId: "kid", startSec: 0, endSec: 1.5, path: [0, 0.5, 1, 1.5].map((t) => [t, 0.1, 0.4, 0.15, 0.6]), createdAt: "" }] as never; }); assert.equal(galleryView("m1", "v1", "kid").picked, 1);
    mutateSport((state) => { state.follows = []; }); answerGallery({ ...where, group: 0, answer: "YES" }); mutateSport((state) => { state.follows = []; });
    answerGallery({ ...where, group: 0, answer: "YES" }); assert.equal(getSportState().follows.length, 1);
  });

  it("gives up after two interruptions, and reports a broken result", async () => {
    assert.match((await runGallery("v1", async () => [1, 2]))!.note!, /incomplete/); forgetGallery("v1");
    // A stop in the middle leaves a job whose time runs out.
    const now = Date.now; for (let i = 0; i < 2; i++) { void runGallery("v1", () => new Promise(() => undefined)); const at = now(); Date.now = () => at + 200_000 * (i + 1); assert.deepEqual(queuedGalleries(), ["v1"]); }
    assert.equal(await runGallery("v1", sorter), undefined); assert.equal(galleryView("m1", "v1", "kid").status, "FAILED"); assert.deepEqual(queuedGalleries(), []); Date.now = now;
  });

  it("leaves nothing behind when the recording is deleted", async () => {
    await runGallery("v1", sorter); answerGallery({ ...where, group: 0, answer: "NO" }); forgetGallery("v1");
    const left = path.join(dir, "jobs", "gallery"); assert.ok(!existsSync(left) || !readdirSync(left).some((name) => existsSync(path.join(left, name, "people.json")) || existsSync(path.join(left, name, "answers.json"))));
  });

  it("splits film at gaps, spreads pictures over time, and numbers samples", () => {
    const rows = [0, 0.5, 1, 5, 5.5, 9].map((t): GalleryRow => [t * 2, t, 0.1, 0.1, 0.2, 0.2 + t / 100, 1]); assert.deepEqual(stretches(rows).map((part) => [part[0]![1], part.at(-1)![1]]), [[0, 1], [5, 5.5]]);
    assert.deepEqual(clearest(rows, 3).map((row) => row[1]), [0.5, 5, 9]);
    const input = galleryInput(getSportState().detections, 16 / 9); assert.equal(input.step, 0.5); assert.deepEqual(input.people.at(-1)!.slice(0, 1), [7]); assert.equal(new Set(input.people.map((row) => row[5])).size, 3);
  });
});
