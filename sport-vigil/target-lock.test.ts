import assert from "node:assert/strict";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { replayFromCuts } from "./broadcast";
import { attachVideoSource, createMatch } from "./match";
import { reidAppearanceSignal } from "./reid";
import { seedAcademyRoster } from "./roster";
import { getSportState, mutateSport, resetSportStoreForTests } from "./store";
import {
  applyTargetRecovery,
  lockTargetFromCoach,
  MAX_PLAUSIBLE_SPEED_M_S,
  movementSignal,
  recoverTarget,
  sameTrackContinues,
  type GradedSignal,
  type TargetCandidateInput,
  type TargetSignals,
} from "./target-lock";
import { emptySportState, type EvidenceState, type QualityBand } from "./types";

function isolateStore() {
  process.env.SPORT_VIGIL_DATA_FILE = path.join(mkdtempSync(path.join(tmpdir(), "sport-vigil-")), "sport-vigil.json");
  resetSportStoreForTests(emptySportState());
}

function graded(state: EvidenceState, quality: QualityBand = "strong"): GradedSignal {
  return { state, quality };
}

const blank: GradedSignal = graded("NOT_COMPARABLE", "unusable");

const open: TargetSignals = {
  kit: blank,
  jersey: blank,
  reid: blank,
  trajectory: blank,
  field: blank,
  marengo: blank,
  reference: blank,
};

function candidate(id: string, trackId: string, signals: Partial<TargetSignals>): TargetCandidateInput {
  return { id, trackId, startSec: 12.2, endSec: 14, detectionIds: [`det:${id}`], signals: { ...open, ...signals } };
}

describe("target lock", () => {
  beforeEach(isolateStore);
  afterEach(() => {
    resetSportStoreForTests(emptySportState());
    delete process.env.SPORT_VIGIL_DATA_FILE;
  });

  it("does not hand the target to kit, proximity, or the only remaining body", () => {
    const lost = recoverTarget([
      candidate("near", "t19", {
        kit: graded("AGREES"),
        trajectory: graded("AGREES"),
        field: graded("AGREES"),
      }),
    ]);
    assert.equal(lost.state, "LOST");
    assert.equal(lost.chosenId, undefined);
    assert.equal(lost.updateProfile, false);
  });

  it("keeps a weak pair provisional and refuses to teach the profile", () => {
    const weak = recoverTarget([
      candidate("p17", "t17", {
        jersey: graded("AGREES", "poor"),
        reid: graded("AGREES", "poor"),
      }),
    ]);
    assert.equal(weak.state, "PROVISIONAL");
    assert.equal(weak.updateProfile, false);
    assert.equal(weak.chosenId, "p17");
  });

  it("locks only a strong exclusive candidate and vetoes a readable wrong number", () => {
    const locked = recoverTarget([
      candidate("p17", "t17", {
        kit: graded("AGREES"),
        jersey: graded("AGREES", "strong"),
        reid: graded("AGREES", "strong"),
        trajectory: graded("AGREES", "usable"),
      }),
      candidate("wrong-number", "t23", {
        kit: graded("AGREES"),
        jersey: graded("DISAGREES", "strong"),
        reid: graded("AGREES", "strong"),
      }),
      candidate("other-team", "t31", {
        kit: graded("DISAGREES", "strong"),
        reid: graded("AGREES", "strong"),
      }),
    ]);
    assert.equal(locked.state, "LOCKED");
    assert.equal(locked.chosenId, "p17");
    assert.equal(locked.updateProfile, true);
    assert.equal(locked.candidates.find((row) => row.id === "wrong-number")?.eliminated, true);
    assert.equal(locked.candidates.find((row) => row.id === "other-team")?.eliminated, true);
  });

  it("does not lock the stronger of two still-plausible teammates", () => {
    const crossing = recoverTarget([
      candidate("c17", "t17", { jersey: graded("AGREES", "strong"), reid: graded("AGREES", "strong") }),
      candidate("c22", "t22", { jersey: graded("AGREES", "usable"), kit: graded("AGREES") }),
      candidate("c31", "t31", { jersey: graded("DISAGREES", "strong") }),
    ]);
    assert.notEqual(crossing.state, "LOCKED");
    assert.equal(crossing.updateProfile, false);
    assert.equal(crossing.state, "PROVISIONAL");
    assert.equal(crossing.candidates.find((row) => row.id === "c31")?.eliminated, true);

    const tied = recoverTarget([
      candidate("a", "ta", { jersey: graded("AGREES", "strong"), reid: graded("AGREES", "strong") }),
      candidate("b", "tb", { jersey: graded("AGREES", "strong"), reid: graded("AGREES", "usable") }),
      candidate("c", "tc", { kit: graded("AGREES") }),
    ]);
    assert.equal(tied.state, "LOST");
    assert.equal(tied.chosenId, undefined);
    assert.equal(tied.updateProfile, false);
  });

  it("treats a cut, a long gap, and an impossible run as breaks", () => {
    assert.equal(sameTrackContinues({ sameTrackId: true, gapSec: 0.4, cutBetween: false }), true);
    assert.equal(sameTrackContinues({ sameTrackId: true, gapSec: 0.4, cutBetween: true }), false);
    assert.equal(sameTrackContinues({ sameTrackId: false, gapSec: 0.2, cutBetween: false }), false);
    assert.equal(sameTrackContinues({ sameTrackId: true, gapSec: 2, cutBetween: false }), false);
    assert.equal(movementSignal({ gapSec: 0.7, distanceM: 5, metersSupported: true, cutBetween: false }), "AGREES");
    assert.equal(movementSignal({ gapSec: 0.7, distanceM: 45, metersSupported: true, cutBetween: false }), "DISAGREES");
    assert.ok(45 > MAX_PLAUSIBLE_SPEED_M_S * 0.7);
    assert.equal(movementSignal({ gapSec: 0.7, distanceM: 5, metersSupported: false, cutBetween: false }), "NOT_COMPARABLE");
    assert.equal(movementSignal({ gapSec: 0.7, distanceM: 5, metersSupported: true, cutBetween: true }), "NOT_COMPARABLE");
    assert.equal(replayFromCuts().kind, "UNKNOWN");
    const features = reidAppearanceSignal(0.89, "detector_features");
    assert.equal(features.state, "NOT_COMPARABLE");
    const fromDetector = recoverTarget([candidate("p17", "t17", { reid: graded(features.state, "unusable"), kit: graded("AGREES") })]);
    assert.equal(fromDetector.state, "LOST");
    assert.equal(recoverTarget([]).state, "LOST");
  });

  it("stores a coach lock on the clicked track and blocks profile contamination", () => {
    const seeded = seedAcademyRoster();
    const match = createMatch({
      organizationId: seeded.organization.id,
      name: "Saturday",
      teams: [{ teamId: seeded.team.id, side: "HOME", kit: "TEAM_A" }],
    });
    const video = attachVideoSource({ matchId: match.id, label: "phone.mp4", cameraKind: "AMATEUR", storagePath: "/tmp/phone.mp4" });
    const player = seeded.players.find((row) => row.jerseyNumber === 10)!;
    mutateSport((state) => {
      state.detections.push(
        {
          id: "det:clicked",
          matchId: match.id,
          videoSourceId: video.id,
          frameIndex: 1,
          tSec: 12,
          bbox: [0.2, 0.2, 0.3, 0.5],
          confidence: 0.8,
          className: "person",
          role: "PLAYER",
          trackId: "track-004",
          visibility: "usable",
        },
        {
          id: "det:later",
          matchId: match.id,
          videoSourceId: video.id,
          frameIndex: 2,
          tSec: 12.4,
          bbox: [0.22, 0.2, 0.32, 0.5],
          confidence: 0.8,
          className: "person",
          role: "PLAYER",
          trackId: "track-004",
          visibility: "usable",
        },
      );
    });
    const lock = lockTargetFromCoach({
      matchId: match.id,
      playerId: player.id,
      videoSourceId: video.id,
      trackId: "track-004",
      detectionId: "det:clicked",
      tSec: 12,
    });
    assert.equal(lock.state, "LOCKED");
    assert.equal(lock.appearances[0]?.startSec, 12);
    assert.equal(lock.appearances[0]?.endSec, 12.4);
    assert.deepEqual(lock.memoryDetectionIds, ["det:clicked"]);
    assert.equal(getSportState().events.length, 0);
    assert.throws(() =>
      lockTargetFromCoach({
        matchId: match.id,
        playerId: player.id,
        videoSourceId: video.id,
        trackId: "track-019",
        detectionId: "det:clicked",
        tSec: 12,
      }),
    );

    const contested = applyTargetRecovery(lock.id, [
      candidate("c17", "track-017", { jersey: graded("AGREES", "strong"), reid: graded("AGREES", "strong") }),
      candidate("c22", "track-022", { jersey: graded("AGREES", "usable") }),
    ]);
    assert.notEqual(contested.state, "LOCKED");
    assert.deepEqual(contested.memoryDetectionIds, ["det:clicked"]);
    assert.equal(getSportState().events.length, 0);

    const taught = applyTargetRecovery(lock.id, [
      candidate("only", "track-041", {
        jersey: graded("AGREES", "strong"),
        reid: graded("AGREES", "strong"),
      }),
    ]);
    assert.equal(taught.state, "LOCKED");
    assert.ok(taught.memoryDetectionIds.includes("det:only"));
    assert.equal(getSportState().events.length, 0);
  });
});
