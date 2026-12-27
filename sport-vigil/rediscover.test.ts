import assert from "node:assert/strict";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { EmbedCropsFn } from "./adapters/reid-client";
import { attachVideoSource, createMatch } from "./match";
import { decideEpisode, rediscoverTarget, MAX_INTERACTIVE_REID_DETECTIONS } from "./rediscover";
import { reidAppearanceSignal } from "./reid";
import { seedAcademyRoster } from "./roster";
import { getSportState, mutateSport, resetSportStoreForTests } from "./store";
import { lockTargetFromCoach, removeTrackIdentity } from "./target-lock";
import { emptySportState, type PlayerDetection } from "./types";

function isolateStore() {
  process.env.SPORT_VIGIL_DATA_FILE = path.join(mkdtempSync(path.join(tmpdir(), "sport-vigil-")), "sport-vigil.json");
  resetSportStoreForTests(emptySportState());
}

const unit = (index: number) => Array.from({ length: 8 }, (_, i) => (i === index ? 1 : 0));
const near = (index: number, other: number, weight: number) =>
  Array.from({ length: 8 }, (_, i) => (i === index ? 1 : i === other ? weight : 0));

/** Crops carry the vector key in their base64 so the fake embedder can answer per body. */
function setup(tracks: Array<{ trackId: string; times: number[]; key: string }>) {
  const seeded = seedAcademyRoster();
  const ten = seeded.players.find((row) => row.jerseyNumber === 10)!;
  const match = createMatch({ organizationId: seeded.organization.id, name: "m", teams: [{ teamId: seeded.team.id, side: "HOME", kit: "TEAM_A" }] });
  const video = attachVideoSource({ matchId: match.id, label: "real.mp4", storagePath: "/tmp/real.mp4", cameraKind: "FIXED_TACTICAL" });
  mutateSport((state) => {
    const row = state.videoSources.find((item) => item.id === video.id)!;
    row.durationSec = 30;
    for (const track of tracks) {
      for (const tSec of track.times) {
        const det: PlayerDetection = {
          id: `${track.trackId}@${tSec}|${track.key}`,
          matchId: match.id,
          videoSourceId: video.id,
          frameIndex: Math.round(tSec * 10),
          tSec,
          bbox: [0.1, 0.1, 0.2, 0.4],
          confidence: 0.8,
          className: "person",
          role: "PLAYER",
          trackId: track.trackId,
          visibility: "usable",
        };
        state.detections.push(det);
      }
    }
  });
  const first = getSportState().detections.find((row) => row.trackId === tracks[0].trackId)!;
  const lock = lockTargetFromCoach({
    matchId: match.id,
    playerId: ten.id,
    videoSourceId: video.id,
    trackId: tracks[0].trackId,
    detectionId: first.id,
    tSec: first.tSec,
  });
  return { lock, video, match, players: seeded.players };
}

const crop = async (detection: PlayerDetection) => detection.id.split("|")[1];

function embedder(vectors: Record<string, number[]>, quality: "usable" | "poor" = "usable"): EmbedCropsFn {
  return async (images) => ({
    provider: "osnet",
    model: "fake-osnet",
    items: images.map((key) => ({ ok: true, quality, vector: vectors[key] })),
  });
}

describe("rediscovery after LOST", () => {
  beforeEach(isolateStore);
  afterEach(() => {
    resetSportStoreForTests(emptySportState());
    delete process.env.SPORT_VIGIL_DATA_FILE;
  });

  it("bounds interactive rediscovery before cropping and preserves coach anchors",async()=>{
    const {lock}=setup([{trackId:"t1",times:[0],key:"a"},{trackId:"t2",times:Array.from({length:MAX_INTERACTIVE_REID_DETECTIONS},(_,i)=>i*.5+1),key:"b"}]);
    let called=false;
    const result=await rediscoverTarget(lock.id,{crop:async()=>{called=true;return "x";},embed:async()=>{throw Error("should not infer");}});
    assert.equal(result.provider,"UNAVAILABLE");assert.equal(called,false);assert.equal(getSportState().targetLocks[0].appearances[0].anchor,true);
  });
  it("stays LOST when person ReID is unavailable, and nobody inherits the name", async () => {
    const { lock } = setup([
      { trackId: "t1", times: [0, 1, 2], key: "a" },
      { trackId: "t2", times: [4, 5], key: "a" },
    ]);
    const result = await rediscoverTarget(lock.id, {
      crop,
      embed: async () => ({ provider: "UNAVAILABLE", reason: "weights_missing", items: [] }),
    });
    assert.equal(result.state, "LOST");
    assert.equal(result.provider, "UNAVAILABLE");
    const after = getSportState().targetLocks[0];
    assert.equal(after.appearances.length, 1);
    assert.deepEqual(after.memoryDetectionIds, [lock.memoryDetectionIds[0]]);
  });

  it("detector features are still refused as ReID", () => {
    assert.equal(reidAppearanceSignal(0.99, "detector_features").state, "NOT_COMPARABLE");
  });

  it("a small-crop match is only poor evidence", () => {
    const signal = reidAppearanceSignal(0.9, "osnet", "poor");
    assert.equal(signal.state, "AGREES");
    assert.equal(signal.quality, "poor");
  });

  it("a sole similar body becomes a possible episode, never LOCKED, and does not teach the profile", async () => {
    const { lock } = setup([
      { trackId: "t1", times: [0, 1, 2], key: "a" },
      { trackId: "t2", times: [4, 5, 6], key: "a2" },
    ]);
    const result = await rediscoverTarget(lock.id, { crop, embed: embedder({ a: unit(0), a2: near(0, 1, 0.2) }, "poor") });
    assert.equal(result.provisional, 1);
    assert.equal(result.locked, 0);
    const after = getSportState().targetLocks[0];
    assert.equal(after.appearances[1].state, "PROVISIONAL");
    assert.equal(after.appearances[1].trackId, "t2");
    assert.deepEqual(after.memoryDetectionIds, [lock.memoryDetectionIds[0]]);
  });

  it("two similar bodies after the loss: neither gets the player", async () => {
    const { lock } = setup([
      { trackId: "t1", times: [0, 1, 2], key: "a" },
      { trackId: "t2", times: [4, 5], key: "a2" },
      { trackId: "t3", times: [4.5, 5.5], key: "a3" },
    ]);
    const result = await rediscoverTarget(lock.id, {
      crop,
      embed: embedder({ a: unit(0), a2: near(0, 1, 0.2), a3: near(0, 2, 0.2) }),
    });
    assert.equal(result.locked + result.provisional, 0);
    assert.equal(getSportState().targetLocks[0].appearances.length, 1);
    assert.equal(result.state, "LOST");
    assert.deepEqual(getSportState().targetLocks[0].reviewHints?.map(h=>h.trackId).sort(),["t2","t3"]);
  });

  it("a dissimilar body is not chosen", async () => {
    const { lock } = setup([
      { trackId: "t1", times: [0, 1, 2], key: "a" },
      { trackId: "t2", times: [4, 5], key: "b" },
    ]);
    const result = await rediscoverTarget(lock.id, { crop, embed: embedder({ a: unit(0), b: unit(3) }) });
    assert.equal(result.state, "LOST");
    assert.equal(getSportState().targetLocks[0].appearances.length, 1);
  });

  it("searches backward from a tap in the middle of the game, not only forward", async () => {
    const { lock } = setup([
      { trackId: "t2", times: [10, 11, 12], key: "a" },
      { trackId: "t1", times: [6, 7, 8], key: "a2" },
    ]);
    const result = await rediscoverTarget(lock.id, { crop, embed: embedder({ a: unit(0), a2: near(0, 1, 0.2) }, "poor") });
    assert.equal(result.backward?.provisional, 1);
    assert.equal(result.forward?.windows, 0);
    const after = getSportState().targetLocks[0];
    assert.equal(after.appearances[0].trackId, "t2");
    assert.deepEqual(
      after.appearances.slice(1).map((row) => [row.trackId, row.state]),
      [["t1", "PROVISIONAL"]],
    );
  });

  it("a body on screen at the same time as the player never competes for the player", async () => {
    const { lock } = setup([
      { trackId: "t1", times: [0, 1, 2, 3], key: "a" },
      { trackId: "t2", times: [2.5, 3.5, 4.5], key: "a2" },
    ]);
    const result = await rediscoverTarget(lock.id, { crop, embed: embedder({ a: unit(0), a2: near(0, 1, 0.1) }) });
    assert.equal(result.locked + result.provisional, 0);
    assert.equal(getSportState().targetLocks[0].appearances.length, 1);
  });

  it("one track belongs to one player: a track identified as someone else never competes or transfers", async () => {
    const { lock, match, video, players } = setup([
      { trackId: "t1", times: [0, 1, 2], key: "a" },
      { trackId: "t2", times: [4, 5, 6], key: "a2" },
    ]);
    const one = players.find((row) => row.jerseyNumber === 1)!;
    const t1 = getSportState().detections.find((row) => row.trackId === "t1")!;
    assert.throws(
      () => lockTargetFromCoach({ matchId: match.id, playerId: one.id, videoSourceId: video.id, trackId: "t1", detectionId: t1.id, tSec: t1.tSec }),
      /already identified as/,
    );

    await rediscoverTarget(lock.id, { crop, embed: embedder({ a: unit(0), a2: near(0, 1, 0.2) }, "poor") });
    assert.equal(getSportState().targetLocks[0].appearances[1].trackId, "t2");

    const t2 = getSportState().detections.find((row) => row.trackId === "t2")!;
    lockTargetFromCoach({ matchId: match.id, playerId: one.id, videoSourceId: video.id, trackId: "t2", detectionId: t2.id, tSec: t2.tSec });
    const ten = getSportState().targetLocks.find((row) => row.id === lock.id)!;
    assert.equal(ten.appearances.some((row) => row.trackId === "t2"), false, "possible claim withdrawn when someone else is identified on it");

    const again = await rediscoverTarget(lock.id, { crop, embed: embedder({ a: unit(0), a2: near(0, 1, 0.2) }, "poor") });
    assert.equal(getSportState().targetLocks.find((row) => row.id === lock.id)!.appearances.some((row) => row.trackId === "t2"), false);
    assert.match(again.notes.join(" "), /belong to other identified players/);
  });

  it("a coach cannot confirm a possible stretch that belongs to another player", async () => {
    const { lock, match, video, players } = setup([
      { trackId: "t1", times: [0, 1, 2], key: "a" },
      { trackId: "t2", times: [4, 5, 6], key: "a2" },
    ]);
    await rediscoverTarget(lock.id, { crop, embed: embedder({ a: unit(0), a2: near(0, 1, 0.2) }, "poor") });
    const one = players.find((row) => row.jerseyNumber === 1)!;
    const t2 = getSportState().detections.find((row) => row.trackId === "t2")!;
    mutateSport((state) => {
      state.targetLocks.push({
        id: "lock:other",
        matchId: match.id,
        playerId: one.id,
        videoSourceId: video.id,
        state: "LOCKED",
        appearances: [{ trackId: "t2", startSec: 4, endSec: 6, state: "LOCKED" }],
        candidates: [],
        memoryDetectionIds: [t2.id],
        note: "",
        createdAt: "",
      });
    });
    assert.throws(() => decideEpisode(lock.id, 1, "CONFIRMED"), /already identified as/);
    decideEpisode(lock.id, 1, "REJECTED");
  });

  it("reruns replace machine episodes but keep coach decisions", async () => {
    const { lock } = setup([
      { trackId: "t1", times: [0, 1, 2], key: "a" },
      { trackId: "t2", times: [4, 5, 6], key: "a2" },
    ]);
    const deps = { crop, embed: embedder({ a: unit(0), a2: near(0, 1, 0.2) }, "poor") };
    await rediscoverTarget(lock.id, deps);
    decideEpisode(lock.id, 1, "CONFIRMED");
    await rediscoverTarget(lock.id, deps);
    const after = getSportState().targetLocks[0];
    assert.equal(after.appearances.filter((row) => row.trackId === "t2").length, 1);
    assert.equal(after.appearances[1].coachDecision, "CONFIRMED");
    assert.throws(() => decideEpisode(lock.id, 0, "CONFIRMED"));
  });

  it("a stretch the coach called 'not them' is never proposed again", async () => {
    const { lock } = setup([
      { trackId: "t1", times: [0, 1, 2], key: "a" },
      { trackId: "t2", times: [4, 5, 6], key: "a2" },
    ]);
    const deps = { crop, embed: embedder({ a: unit(0), a2: near(0, 1, 0.2) }, "poor") };
    await rediscoverTarget(lock.id, deps);
    decideEpisode(lock.id, 1, "REJECTED");
    await rediscoverTarget(lock.id, deps);
    const rows = getSportState().targetLocks[0].appearances.filter((row) => row.trackId === "t2");
    assert.deepEqual(rows.map((row) => row.coachDecision), ["REJECTED"]);
  });

  it("one player can be identified on several tracks; each identification survives a new search", async () => {
    const { lock, match, video } = setup([
      { trackId: "t1", times: [0, 1, 2], key: "a" },
      { trackId: "t2", times: [10, 11, 12], key: "b" },
      { trackId: "t3", times: [1, 2.5], key: "c" },
    ]);
    const t2 = getSportState().detections.find((row) => row.trackId === "t2")!;
    lockTargetFromCoach({ matchId: match.id, playerId: lock.playerId, videoSourceId: video.id, trackId: "t2", detectionId: t2.id, tSec: t2.tSec, mode: "add" });
    await rediscoverTarget(lock.id, { crop, embed: embedder({ a: unit(0), b: unit(1), c: unit(2) }) });
    const after = getSportState().targetLocks[0];
    assert.deepEqual(
      after.appearances.filter((row) => row.anchor).map((row) => row.trackId),
      ["t1", "t2"],
    );
    assert.equal(getSportState().targetLocks.length, 1, "a second track never mints a second player");

    const t3 = getSportState().detections.find((row) => row.trackId === "t3")!;
    assert.throws(
      () => lockTargetFromCoach({ matchId: match.id, playerId: lock.playerId, videoSourceId: video.id, trackId: "t3", detectionId: t3.id, tSec: t3.tSec, mode: "add" }),
      /one body at a time/,
    );
  });

  it("removing an identification drops what was found from it and keeps the other identifications", async () => {
    const { lock, match, video } = setup([
      { trackId: "t1", times: [0, 1, 2], key: "a" },
      { trackId: "t2", times: [4, 5, 6], key: "a2" },
      { trackId: "t5", times: [10, 11, 12], key: "b" },
    ]);
    const t5 = getSportState().detections.find((row) => row.trackId === "t5")!;
    lockTargetFromCoach({ matchId: match.id, playerId: lock.playerId, videoSourceId: video.id, trackId: "t5", detectionId: t5.id, tSec: t5.tSec, mode: "add" });
    await rediscoverTarget(lock.id, { crop, embed: embedder({ a: unit(0), a2: near(0, 1, 0.2), b: unit(3) }, "poor") });
    assert.ok(getSportState().targetLocks[0].appearances.some((row) => row.trackId === "t2"));

    removeTrackIdentity(lock.id, "t1");
    const after = getSportState().targetLocks[0];
    assert.deepEqual(after.appearances.map((row) => row.trackId), ["t5"]);
    assert.ok(after.memoryDetectionIds.every((id) => id.startsWith("t5@")));
    assert.throws(() => removeTrackIdentity(lock.id, "t2"), /person identified/);

    removeTrackIdentity(lock.id, "t5");
    assert.equal(getSportState().targetLocks.length, 0);
  });
});
