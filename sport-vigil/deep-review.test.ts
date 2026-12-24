import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { cancelDeepReview, checkObservations, getDeepReview, queuedDeepReviews, runDeepReview, startDeepReview, validBox, type DeepObservation, type DeepRunner } from "./deep-review";
import { writeSyntheticPitchClip } from "./decode";
import { getSportState, mutateSport } from "./store";

const dir = mkdtempSync(path.join(tmpdir(), "vigil2-deep-test-"));
const clip = path.join(dir, "clip.mp4");
const box: [number, number, number, number] = [0.4, 0.4, 0.45, 0.55];
const saved = { ...process.env };
const rows = (n: number, start: number): DeepObservation[] => Array.from({ length: n }, (_, i) => ({ t: start + i * 0.25, state: "FOUND", box }));
const good: DeepRunner = async (r, progress) => { progress(1, 4); return { observations: rows(4, r.startSec), stoppedAtSec: null, elapsedSec: 1 }; };

before(() => {
  Object.assign(process.env, { SPORT_VIGIL_DATA_FILE: path.join(dir, "sport-vigil.json"), SPORT_VIGIL_JOB_DIR: path.join(dir, "jobs"), VIGIL2_DEEP_REVIEW: "enabled", VIGIL2_SAM_DIR: dir, SPORT_VIGIL_PYTHON: process.execPath });
  assert.equal(writeSyntheticPitchClip(clip, 4).ok, true);
  mutateSport((state) => { state.videoSources.push({ id: "v1", matchId: "m1", label: "clip", storagePath: clip } as never); });
});
after(() => { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => { process.env.VIGIL2_DEEP_REVIEW = "enabled"; rmSync(path.join(dir, "jobs"), { recursive: true, force: true }); });

describe("Deep review", () => {
  it("is off unless turned on, and rejects unknown videos and bad marks", () => {
    assert.throws(() => startDeepReview("m1", "nope", 1, box), /not found/);
    assert.throws(() => startDeepReview("other", "v1", 1, box), /not found/);
    assert.throws(() => startDeepReview("m1", "v1", 1, [0, 0, 1, 1]), /closely/);
    assert.throws(() => startDeepReview("m1", "v1", Number.NaN, box), /moment/);
    assert.throws(() => startDeepReview("m1", "v1", 3.9, box), /half a second/);
    assert.equal(validBox([0.4, 0.4, 0.4, 0.5]), false);
    delete process.env.VIGIL2_DEEP_REVIEW;
    assert.throws(() => startDeepReview("m1", "v1", 1, box), /not turned on/);
    assert.deepEqual(queuedDeepReviews(), []);
  });
  it("publishes a result without exposing file paths or changing match data", async () => {
    const before = JSON.stringify(getSportState());
    const job = startDeepReview("m1", "v1", 1, box);
    assert.throws(() => startDeepReview("m1", "v1", 1, box), /already in progress/);
    assert.deepEqual(queuedDeepReviews(), ["v1"]);
    const done = await runDeepReview("v1", good);
    assert.equal(done?.status, "COMPLETE");
    assert.equal(done?.id, job.id);
    assert.equal(JSON.stringify(getDeepReview("m1", "v1")).includes(dir), false);
    assert.equal(JSON.stringify(getSportState()), before);
    assert.deepEqual(queuedDeepReviews(), []);
  });
  it("never publishes after cancellation", async () => {
    startDeepReview("m1", "v1", 1, box);
    const out = await runDeepReview("v1", async (r, progress) => { cancelDeepReview("m1", "v1"); assert.equal(progress(2, 4), false); return { observations: rows(4, r.startSec), stoppedAtSec: null, elapsedSec: 1 }; });
    assert.equal(out?.status, "CANCELLED");
    assert.equal(out?.observations, undefined);
  });
  it("fails closed on a changed video or invalid model output", async () => {
    startDeepReview("m1", "v1", 1, box);
    const original = readFileSync(clip);
    const changed = await runDeepReview("v1", async (r) => { writeFileSync(clip, Buffer.concat([original, Buffer.from("x")])); return { observations: rows(4, r.startSec), stoppedAtSec: null, elapsedSec: 1 }; });
    writeFileSync(clip, original);
    assert.equal(changed?.status, "FAILED");
    assert.match(changed?.note ?? "", /changed/);
    const job = { startSec: 1, durationSec: 2, total: 8 };
    const lost: DeepObservation = { t: 1.25, state: "NOT_FOUND", box: null };
    assert.throws(() => checkObservations([rows(1, 1)[0], lost, { t: 1.5, state: "FOUND", box }], job), /without confirmation/);
    assert.throws(() => checkObservations([...rows(2, 1), rows(1, 1)[0]], job), /times/);
    assert.throws(() => checkObservations([rows(1, 1)[0], { t: 1.25, state: "FOUND", box: [0, 0, 2, 1] }], job), /box/);
    assert.throws(() => checkObservations([rows(1, 1)[0], { t: 1.25, state: "FOUND", box: null }], job), /state/);
  });
  it("retries an interrupted run once, then asks for a new mark", async () => {
    startDeepReview("m1", "v1", 1, box);
    const file = path.join(dir, "jobs", "deep-review");
    const crash = () => { const f = path.join(file, queuedFile()); const j = JSON.parse(readFileSync(f, "utf8")); j.status = "RUNNING"; j.attempts++; j.lease = { token: "dead", until: 0 }; writeFileSync(f, JSON.stringify(j)); };
    crash(); assert.deepEqual(queuedDeepReviews(), ["v1"]);
    crash(); await runDeepReview("v1", good);
    assert.equal(getDeepReview("m1", "v1")?.status, "FAILED");
    assert.match(getDeepReview("m1", "v1")?.note ?? "", /interrupted twice/);
  });
});
function queuedFile() { return path.join(createKey("v1"), "job.json"); }
function createKey(id: string) { return createHash("sha256").update(id).digest("hex"); }
