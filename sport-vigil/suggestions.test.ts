import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { agree, ballStories, answerSuggestion, guessPlay, rankCandidates, shirtDistance, suggestPlays, whoIsIt } from "./suggestions";
import { getSportState, mutateSport } from "./store";
import type { BallDetection, PlayerDetection, PlayerFollow } from "./types";

const red = [0, 0, 0, 1, 0, 0, 0, 0, 0], blue = [0, 0, 0, 0, 0, 0, 0, 1, 0];
const person = (tSec: number, x: number, id = `${tSec}-${x}`) => ({ id, matchId: "m", videoSourceId: "v", tSec, bbox: [x, 0.4, x + 0.04, 0.6] }) as unknown as PlayerDetection;
const ball = (tSec: number, x: number) => ({ id: `b${tSec}-${x}`, matchId: "m", videoSourceId: "v", tSec, observed: true, predicted: false, bbox: [x, 0.58, x + 0.008, 0.594] }) as unknown as BallDetection;
const follow: PlayerFollow = { id: "f", matchId: "m", videoSourceId: "v", playerId: "p", startSec: 0, endSec: 10, createdAt: "", path: Array.from({ length: 41 }, (_, i) => [i / 4, 0.4, 0.4, 0.44, 0.6]) };

describe("who is it", () => {
  it("puts the same shirt first and uses position only for a few seconds", () => {
    const here = { detectionId: "near-blue", bbox: [0.41, 0.4, 0.45, 0.6] as [number, number, number, number], shirt: blue };
    const mate = { detectionId: "far-red", bbox: [0.8, 0.4, 0.84, 0.6] as [number, number, number, number], shirt: red };
    const close = { detectionId: "near-red", bbox: [0.45, 0.4, 0.49, 0.6] as [number, number, number, number], shirt: red };
    const last = { box: [0.4, 0.4, 0.44, 0.6] as [number, number, number, number], shirt: red };
    assert.deepEqual(rankCandidates([here, mate, close], { ...last, secondsAgo: 0.5 }).map((r) => r.detectionId), ["near-red", "far-red", "near-blue"]);
    assert.equal(rankCandidates([here, mate], { ...last, secondsAgo: 60 })[0]!.detectionId, "far-red");
  });
  it("cannot compare a shirt it could not read", () => {
    assert.equal(shirtDistance(undefined, red), undefined);
    assert.equal(shirtDistance(red, red), 0);
    assert.equal(shirtDistance(red, blue), 1);
  });
});

describe("ball stories", () => {
  it("finds who had the ball just before and just after", () => {
    const people = [1, 2, 3, 4].flatMap((t) => [person(t, 0.4), person(t, 0.1), person(t, 0.8)]);
    const [story, ...rest] = ballStories([follow], [ball(1, 0.115), ball(2, 0.415), ball(3, 0.6), ball(4, 0.815)], people);
    assert.equal(rest.length, 0);
    assert.deepEqual([story!.startSec, story!.from[0]?.bbox[0], story!.to[0]?.bbox[0]], [2, 0.1, 0.8]);
  });
  it("names nobody when two balls are seen at once or it was too long ago", () => {
    const people = [2, 3, 8].flatMap((t) => [person(t, 0.4), person(t, 0.8)]);
    assert.equal(ballStories([follow], [ball(2, 0.415), ball(3, 0.815), ball(3, 0.1)], people)[0]!.to.length, 0);
    assert.equal(ballStories([follow], [ball(2, 0.415), ball(8, 0.815)], people)[0]!.to.length, 0);
  });
  it("needs two sightings that agree before naming a pass or a lost ball", () => {
    assert.deepEqual([agree([]), agree(["OTHER"]), agree(["OTHER", "SAME"]), agree(["SAME", "SAME"])], [undefined, "UNKNOWN", "UNKNOWN", "SAME"]);
  });
  it("only guesses from shirts it could tell apart, and never a shot or a goal", () => {
    assert.equal(guessPlay(undefined, "SAME").result, "COMPLETED");
    assert.equal(guessPlay("SAME", "OTHER").type, "TURNOVER");
    assert.equal(guessPlay("OTHER", undefined).type, "INTERCEPTION");
    const teams = [undefined, "SAME", "OTHER", "UNKNOWN"] as const;
    for (const a of teams) for (const b of teams) assert.ok(!["SHOT", "GOAL"].includes(guessPlay(a, b).type));
    assert.equal(guessPlay("UNKNOWN", "UNKNOWN").type, "TOUCH");
  });
});

describe("answers", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "vigil2-suggest-")), was = process.env.SPORT_VIGIL_DATA_FILE;
  const where = { matchId: "m", videoSourceId: "v", playerId: "p" };
  before(() => {
    process.env.SPORT_VIGIL_DATA_FILE = path.join(dir, "s.json");
    mutateSport((state) => {
      state.matches.push({ id: "m", name: "m", teams: [], videoSourceIds: ["v"] } as never);
      state.videoSources.push({ id: "v", matchId: "m", label: "c", storagePath: "/missing.mp4" } as never);
      state.players.push({ id: "p", displayName: "Sam" } as never);
      state.follows.push(follow);
      state.detections = [2, 6].flatMap((t) => [person(t, 0.4), person(t, 0.8)]);
      state.ballDetections = [ball(2, 0.415), ball(6, 0.415)];
    });
  });
  after(() => { if (was === undefined) delete process.env.SPORT_VIGIL_DATA_FILE; else process.env.SPORT_VIGIL_DATA_FILE = was; rmSync(dir, { recursive: true, force: true }); });
  it("counts nothing until answered, then only what the person chose, and does not ask twice", async () => {
    assert.equal((await suggestPlays(where)).left, 2);
    assert.equal(getSportState().events.length, 0);
    answerSuggestion({ ...where, tSec: 2, play: { type: "PASS", result: "INCOMPLETE" } });
    assert.deepEqual(getSportState().events.map((row) => [row.type, row.result, row.fromPlayerId, row.startSec]), [["PASS", "INCOMPLETE", "p", 2]]);
    answerSuggestion({ ...where, tSec: 6 });
    assert.equal(getSportState().events.length, 1);
    assert.equal((await suggestPlays(where)).left, 0);
    assert.throws(() => answerSuggestion({ ...where, tSec: 6, play: { type: "NONSENSE" as never } }), /Unknown play/);
    assert.throws(() => answerSuggestion({ ...where, playerId: "other", tSec: 6 }), /Player not found/);
  });
  it("says so when nobody is left to show", async () => {
    assert.equal(await whoIsIt({ ...where, fromSec: 11 }), null);
  });
});
