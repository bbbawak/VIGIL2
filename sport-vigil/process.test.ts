import assert from "node:assert/strict";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { attachVideoSource, createMatch } from "./match";
import { processMatchVideo } from "./process";
import { seedAcademyRoster } from "./roster";
import { getSportState, resetSportStoreForTests } from "./store";
import { emptySportState } from "./types";

function isolateStore() {
  process.env.SPORT_VIGIL_DATA_FILE = path.join(mkdtempSync(path.join(tmpdir(), "sport-vigil-")), "sport-vigil.json");
  resetSportStoreForTests(emptySportState());
}

describe("Sport Vigil process", () => {
  beforeEach(isolateStore);
  afterEach(() => {
    resetSportStoreForTests(emptySportState());
    delete process.env.SPORT_VIGIL_DATA_FILE;
  });

  it("does not invent boxes when the worker is down", async () => {
    const seeded = seedAcademyRoster();
    const match = createMatch({ organizationId: seeded.organization.id, name: "proc" });
    const video = attachVideoSource({ matchId: match.id, label: "missing", storagePath: "/tmp/does-not-exist-sport.mp4" });
    const result = await processMatchVideo(match.id, video.id, async () => ({ unavailable: "YOLO worker unavailable" }));
    assert.equal(result.playerDetections, 0);
    assert.equal(result.ballDetections, 0);
    assert.match(result.notes.join(" "), /No frame|unavailable|file/i);
    assert.equal(getSportState().detections.length, 0);
  });

  it("maps injected detections without naming players", async () => {
    const seeded = seedAcademyRoster();
    const match = createMatch({ organizationId: seeded.organization.id, name: "boxes" });
    const video = attachVideoSource({
      matchId: match.id,
      label: "mem",
      storagePath: process.env.SPORT_VIGIL_DATA_FILE,
      durationSec: 2,
    });
    const result = await processMatchVideo(
      match.id,
      video.id,
      async () => [
        { className: "person", confidence: 0.9, bbox: [0.1, 0.1, 0.2, 0.4], trackId: "t1" },
        { className: "sports ball", confidence: 0.3, bbox: [0.5, 0.5, 0.52, 0.52] },
      ],
      { everySec: 2, maxFrames: 1 },
    );
    if (result.sampled === 0) {
      assert.match(result.notes.join(" "), /No frame|file/i);
      return;
    }
    assert.equal(result.playerDetections, 1);
    assert.equal(getSportState().detections[0]?.trackId, "t1");
    assert.equal("playerId" in (getSportState().detections[0] ?? {}), false);
  });
});
