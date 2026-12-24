import assert from "node:assert/strict";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { buildBallTrajectory, predictBallDuringGap } from "./ball";
import { compareDevelopment } from "./development";
import {
  PITCH_LANDMARKS,
  estimateHomography,
  imageToPitch,
  observedPathLengthM,
  qualityFromLandmarks,
  recordFieldCalibration,
} from "./field";
import { attachVideoSource, createMatch } from "./match";
import { seedAcademyRoster } from "./roster";
import { resetSportStoreForTests } from "./store";
import { classifyKits } from "./team";
import { associatePlayerTracks } from "./tracks";
import { detectionScores, protectTruth, writeTruthLabel, type TruthBox } from "./truth";
import { emptySportState } from "./types";

function isolateStore() {
  process.env.SPORT_VIGIL_DATA_FILE = path.join(mkdtempSync(path.join(tmpdir(), "sport-vigil-")), "sport-vigil.json");
  resetSportStoreForTests(emptySportState());
}

function project(h: number[], x: number, y: number): [number, number] {
  const denom = h[6] * x + h[7] * y + h[8];
  return [(h[0] * x + h[1] * y + h[2]) / denom, (h[3] * x + h[4] * y + h[5]) / denom];
}

const PITCH_TO_IMAGE = [0.8, 0.15, 40, 0.02, 0.9, 30, 0.0004, 0.0006, 1];

function pair(name: keyof typeof PITCH_LANDMARKS) {
  const pitch = PITCH_LANDMARKS[name];
  return { landmark: name, pitch: [pitch[0], pitch[1]] as [number, number], image: project(PITCH_TO_IMAGE, pitch[0], pitch[1]) };
}

describe("pitch homography", () => {
  beforeEach(isolateStore);
  afterEach(() => {
    resetSportStoreForTests(emptySportState());
    delete process.env.SPORT_VIGIL_DATA_FILE;
  });

  it("recovers pitch coordinates from a known camera plane", () => {
    const names = ["corner_bl", "corner_br", "corner_tl", "corner_tr", "center", "penalty_spot_left"] as const;
    const estimate = estimateHomography(names.map(pair));
    assert.equal(estimate.quality, "strong");
    assert.ok((estimate.reprojectionRmseM ?? 99) < 0.2);
    const seeded = seedAcademyRoster();
    const match = createMatch({ organizationId: seeded.organization.id, name: "geometry", teams: [{ teamId: seeded.team.id, side: "HOME", kit: "TEAM_A" }] });
    const video = attachVideoSource({ matchId: match.id, label: "tactical", cameraKind: "FIXED_TACTICAL" });
    const saved = recordFieldCalibration({ matchId: match.id, videoSourceId: video.id, pairs: names.map(pair) });
    const center = pair("center").image;
    const mapped = imageToPitch(saved, center[0], center[1]);
    assert.ok(mapped);
    assert.ok(Math.abs(mapped[0] - PITCH_LANDMARKS.center[0]) < 0.2);
    assert.ok(Math.abs(mapped[1] - PITCH_LANDMARKS.center[1]) < 0.2);
  });

  it("does not unlock meters from four local or collinear landmarks", () => {
    assert.equal(qualityFromLandmarks(8), "poor");
    const collinear = estimateHomography([
      { image: [0, 0], pitch: [10, 34] },
      { image: [10, 0], pitch: [30, 34] },
      { image: [20, 0], pitch: [50, 34] },
      { image: [30, 0], pitch: [70, 34] },
    ]);
    assert.equal(collinear.quality, "unusable");
    assert.equal(collinear.homography, undefined);
    const local = estimateHomography([
      { image: [0, 0], pitch: [0, 13.84] },
      { image: [40, 0], pitch: [16.5, 13.84] },
      { image: [0, 80], pitch: [0, 54.16] },
      { image: [40, 80], pitch: [16.5, 54.16] },
    ]);
    assert.equal(local.quality, "poor");
    assert.equal(local.homography, undefined);
  });

  it("does not sum distance across an unobserved gap", () => {
    const names = ["corner_bl", "corner_br", "corner_tl", "corner_tr", "center", "halfway_top"] as const;
    const seeded = seedAcademyRoster();
    const match = createMatch({ organizationId: seeded.organization.id, name: "distance", teams: [{ teamId: seeded.team.id, side: "HOME", kit: "TEAM_A" }] });
    const video = attachVideoSource({ matchId: match.id, label: "tactical", cameraKind: "FIXED_TACTICAL" });
    const saved = recordFieldCalibration({ matchId: match.id, videoSourceId: video.id, pairs: names.map(pair) });
    const gap = observedPathLengthM(saved, [
      { tSec: 0, observed: true, xy: [10, 34] },
      { tSec: 2, observed: true, xy: [20, 34] },
    ]);
    assert.equal(gap.meters, undefined);
    assert.match(gap.note, /gap/i);
    const covered = observedPathLengthM(saved, [
      { tSec: 0, observed: true, xy: [10, 34] },
      { tSec: 0.4, observed: true, xy: [16, 34] },
    ]);
    assert.ok(Math.abs((covered.meters ?? 0) - 6) < 1e-6);
  });
});

describe("ball trajectory", () => {
  it("keeps occlusion unknown and marks only a short fill as predicted", () => {
    const trajectory = buildBallTrajectory([
      { tSec: 0, bbox: [0, 0, 2, 2], observed: true, predicted: false },
      { tSec: 1, bbox: [10, 0, 12, 2], observed: false, predicted: true },
      { tSec: 2, bbox: [20, 0, 22, 2], observed: true, predicted: false },
    ]);
    const gap = trajectory.find((point) => point.gap);
    assert.ok(gap);
    assert.equal(gap?.xy, undefined);
    assert.equal(gap?.predicted, false);
    const hidden = predictBallDuringGap(trajectory, 1);
    assert.equal(hidden.predicted, false);
    assert.equal(hidden.xy, undefined);
    const short = buildBallTrajectory([
      { tSec: 0, bbox: [0, 0, 2, 2], observed: true, predicted: false },
      { tSec: 0.2, bbox: [4, 0, 6, 2], observed: true, predicted: false },
    ]);
    const filled = predictBallDuringGap(short, 0.1);
    assert.equal(filled.observed, false);
    assert.equal(filled.predicted, true);
    assert.ok(filled.xy);
  });
});

describe("team kit", () => {
  const red: [number, number, number] = [180, 20, 20];
  const blue: [number, number, number] = [20, 40, 180];
  const yellow: [number, number, number] = [230, 210, 40];

  it("refuses a single frame, similar kits, and a goalkeeper in the opponent color", () => {
    const once = classifyKits([{ trackId: "a", tSec: 1, rgb: red, role: "PLAYER" }]);
    assert.equal(once[0]?.kit, "UNKNOWN");
    const separated = classifyKits([
      ...[0, 1, 2, 3].map((tSec) => ({ trackId: "red", tSec, rgb: red, role: "PLAYER" as const })),
      ...[0, 1, 2, 3].map((tSec) => ({ trackId: "blue", tSec, rgb: blue, role: "PLAYER" as const })),
      ...[0, 1, 2, 3].map((tSec) => ({ trackId: "gk", tSec, rgb: blue, role: "GOALKEEPER" as const })),
      ...[0, 1, 2, 3].map((tSec) => ({ trackId: "ref", tSec, rgb: yellow, role: "REFEREE" as const })),
    ]);
    const byId = Object.fromEntries(separated.map((row) => [row.trackId, row.kit]));
    assert.notEqual(byId.red, byId.blue);
    assert.ok(byId.red === "TEAM_A" || byId.red === "TEAM_B");
    assert.equal(byId.gk, "UNKNOWN");
    assert.equal(byId.ref, "REFEREE");
    const alike = classifyKits([
      ...[0, 1, 2].map((tSec) => ({ trackId: "a", tSec, rgb: [180, 20, 20] as [number, number, number], role: "PLAYER" as const })),
      ...[0, 1, 2].map((tSec) => ({ trackId: "b", tSec, rgb: [190, 30, 25] as [number, number, number], role: "PLAYER" as const })),
    ]);
    assert.ok(alike.every((row) => row.kit === "UNKNOWN"));
  });
});

describe("player track association", () => {
  it("continues a clear box, fragments a long gap, and refuses a crossing", () => {
    const clear = associatePlayerTracks([
      { frameIndex: 0, tSec: 0, bbox: [0, 0, 20, 40], confidence: 0.9, className: "person", role: "PLAYER" },
      { frameIndex: 1, tSec: 0.2, bbox: [2, 0, 22, 40], confidence: 0.9, className: "person", role: "PLAYER" },
    ]);
    assert.equal(clear.labeled[1]?.association, "CONTINUED");
    assert.equal(clear.labeled[0]?.trackId, clear.labeled[1]?.trackId);
    assert.equal(clear.fragmentCount, 0);

    const gap = associatePlayerTracks([
      { frameIndex: 0, tSec: 0, bbox: [0, 0, 20, 40], confidence: 0.9, className: "person", role: "PLAYER" },
      { frameIndex: 8, tSec: 3, bbox: [0, 0, 20, 40], confidence: 0.9, className: "person", role: "PLAYER" },
    ]);
    assert.equal(gap.labeled[1]?.association, "NEW_FRAGMENT");
    assert.notEqual(gap.labeled[0]?.trackId, gap.labeled[1]?.trackId);

    const cross = associatePlayerTracks([
      { frameIndex: 0, tSec: 0, bbox: [0, 0, 30, 40], confidence: 0.9, className: "person", role: "PLAYER" },
      { frameIndex: 0, tSec: 0, bbox: [10, 0, 40, 40], confidence: 0.9, className: "person", role: "PLAYER" },
      { frameIndex: 1, tSec: 0.1, bbox: [4, 0, 34, 40], confidence: 0.9, className: "person", role: "PLAYER" },
      { frameIndex: 1, tSec: 0.1, bbox: [6, 0, 36, 40], confidence: 0.9, className: "person", role: "PLAYER" },
    ]);
    const second = cross.labeled.filter((row) => row.frameIndex === 1);
    assert.ok(second.every((row) => row.association === "AMBIGUOUS"));
    assert.ok(cross.ambiguousCount >= 2);
  });
});

describe("development and frozen truth", () => {
  it("claims improvement only for the same measurement", () => {
    const base = {
      metric: "pass_completion" as const,
      eventQuality: "usable" as const,
      cameraKind: "FIXED_TACTICAL" as const,
      sampleCount: 20,
    };
    const improved = compareDevelopment(
      { ...base, matchId: "m1", value: 0.52 },
      { ...base, matchId: "m2", value: 0.61 },
    );
    assert.equal(improved.state, "IMPROVED");
    const tier = compareDevelopment(
      { ...base, matchId: "m1", value: 0.52 },
      { ...base, matchId: "m2", value: 0.61, cameraKind: "BROADCAST" },
    );
    assert.equal(tier.state, "NOT_COMPARABLE");
    const distance = compareDevelopment(
      { matchId: "m1", metric: "distance_m", value: 8000, eventQuality: "strong", calibrationQuality: "strong", cameraKind: "FIXED_TACTICAL", sampleCount: 100 },
      { matchId: "m2", metric: "distance_m", value: 9100, eventQuality: "strong", calibrationQuality: "strong", cameraKind: "FIXED_TACTICAL", sampleCount: 100 },
    );
    assert.equal(distance.state, "NOT_COMPARABLE");
  });

  it("does not rewrite human labels and scores boxes against them", () => {
    const truth: TruthBox[] = [
      { id: "t1", frozen: true, frameIndex: 1, kind: "PLAYER", bbox: [0, 0, 10, 20] },
      { id: "t2", frozen: true, frameIndex: 1, kind: "BALL", bbox: [40, 40, 42, 42] },
    ];
    const protectedTruth = protectTruth(truth, [{ ...truth[0]!, bbox: [100, 100, 110, 120] }]);
    assert.deepEqual(protectedTruth.labels[0]?.bbox, [0, 0, 10, 20]);
    assert.throws(() => writeTruthLabel(truth, { id: "t1", frameIndex: 1, kind: "PLAYER", bbox: [1, 1, 2, 2] }), /cannot be modified/);
    const scores = detectionScores(truth, [
      { frameIndex: 1, kind: "PLAYER", bbox: [0, 0, 10, 20] },
      { frameIndex: 1, kind: "PLAYER", bbox: [80, 80, 90, 90] },
    ]);
    assert.equal(scores.tp, 1);
    assert.equal(scores.fp, 1);
    assert.equal(scores.fn, 1);
    assert.equal(scores.precision, 0.5);
    assert.equal(scores.recall, 0.5);
  });
});
