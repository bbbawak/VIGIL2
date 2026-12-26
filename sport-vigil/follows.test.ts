import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { ballNearPlayer, confirmFollow, removeFollow } from "./follows";
import { buildPlayerGame } from "./player-game";
import { planReelFrom } from "./reel";
import { recordCoachEvent } from "./events";
import { getSportState, mutateSport } from "./store";
import type { PlayerFollow } from "./types";

const dir = mkdtempSync(path.join(tmpdir(), "vigil2-follow-"));
const saved = { ...process.env };
const review = { matchId: "m1", videoSourceId: "v1", reviewId: "job-1" };
function writeJob(id: string, status = "COMPLETE") {
  const folder = path.join(dir, "jobs", "deep-review", createHash("sha256").update("v1").digest("hex"));
  mkdirSync(folder, { recursive: true });
  const observations = Array.from({ length: 81 }, (_, i) => (i < 80 ? { t: 10 + i / 4, state: "FOUND", box: [0.4, 0.4, 0.44, 0.6] } : { t: 30, state: "NOT_FOUND", box: null }));
  writeFileSync(path.join(folder, "job.json"), JSON.stringify({ id, matchId: "m1", videoSourceId: "v1", status, startSec: 10, observations }));
}
before(() => {
  Object.assign(process.env, { SPORT_VIGIL_DATA_FILE: path.join(dir, "sport-vigil.json"), SPORT_VIGIL_JOB_DIR: path.join(dir, "jobs") });
  mutateSport((state) => {
    state.matches.push({ id: "m1", name: "m", teams: [], videoSourceIds: ["v1"] } as never);
    state.videoSources.push({ id: "v1", matchId: "m1", label: "clip", storagePath: "/clip.mp4", durationSec: 100 } as never);
    state.players.push({ id: "p1", displayName: "Sam" } as never, { id: "p2", displayName: "Lee" } as never);
  });
});
after(() => { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); rmSync(dir, { recursive: true, force: true }); });

describe("confirmed follows", () => {
  it("counts nothing until a person confirms, then only the part they confirmed", () => {
    writeJob("job-1");
    assert.equal(buildPlayerGame("m1", "p1").counts.lockedSeconds, 0);
    assert.throws(() => confirmFollow({ ...review, playerId: "p1", reviewId: "old" }), /no longer/);
    assert.throws(() => confirmFollow({ ...review, playerId: "nobody" }), /Player not found/);
    assert.throws(() => confirmFollow({ ...review, playerId: "p1", untilSec: 9 }), /nothing to save/);
    confirmFollow({ ...review, playerId: "p1", untilSec: 15 });
    assert.equal(buildPlayerGame("m1", "p1").counts.lockedSeconds, 5);
    confirmFollow({ ...review, playerId: "p1" });
    const game = buildPlayerGame("m1", "p1");
    assert.equal(getSportState().follows.length, 1);
    assert.deepEqual([game.counts.lockedSeconds, game.stretches[0].startSec, game.stretches[0].endSec, game.stretches[0].coachConfirmed], [19.8, 10, 29.75, true]);
    assert.throws(() => confirmFollow({ ...review, playerId: "p2" }), /another player/);
    assert.equal(buildPlayerGame("m1", "p2").counts.lockedSeconds, 0);
  });
  it("refuses a review that has not finished", () => {
    writeJob("job-2", "RUNNING");
    assert.throws(() => confirmFollow({ ...review, playerId: "p1", reviewId: "job-2" }), /no longer/);
  });
  it("puts followed film and tapped plays in highlights, and removal takes the film out", () => {
    recordCoachEvent({ matchId: "m1", type: "SHOT", result: "GOAL", fromPlayerId: "p1", startSec: 60 });
    recordCoachEvent({ matchId: "m1", type: "PASS", result: "INCOMPLETE", fromPlayerId: "p1", startSec: 80 });
    const clips = (kind: "GAME_REEL" | "BEST") => planReelFrom(buildPlayerGame("m1", "p1"), kind).clips.map((row) => [row.startSec, row.endSec, row.caption]);
    assert.deepEqual(clips("BEST"), [[55, 62, "Goal"]]);
    assert.deepEqual(clips("GAME_REEL"), [[10, 29.75, undefined], [55, 62, "Goal"]]);
    removeFollow("follow:job-1");
    assert.deepEqual(clips("GAME_REEL"), [[55, 62, "Goal"]]);
    assert.throws(() => removeFollow("follow:job-1"), /already removed/);
  });
  it("suggests a ball check only when the seen ball is at this player's feet and nobody is closer", () => {
    const follow = { videoSourceId: "v1", startSec: 0, endSec: 9, path: Array.from({ length: 37 }, (_, i) => [i / 4, 0.4, 0.4, 0.44, 0.6]) } as PlayerFollow;
    const ball = (tSec: number, x: number, extra = {}) => ({ videoSourceId: "v1", tSec, bbox: [x, 0.59, x + 0.01, 0.6], observed: true, predicted: false, ...extra }) as never;
    const rival = { videoSourceId: "v1", tSec: 8, bbox: [0.46, 0.4, 0.5, 0.6] } as never;
    const out = ballNearPlayer([follow], [ball(1, 0.43), ball(1.5, 0.44), ball(3, 0.8), ball(5, 0.43, { predicted: true }), ball(6, 0.43, { videoSourceId: "v2" }), ball(8, 0.475)], [rival]);
    assert.deepEqual(out, [{ startSec: 1, endSec: 1.5 }]);
  });
});
