import assert from "node:assert/strict";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { attachVideoSource, createMatch } from "./match";
import { addPlayerReferencePhoto, addRosterEntry, createPlayer, seedAcademyRoster } from "./roster";
import { resetSportStoreForTests } from "./store";
import { emptySportState } from "./types";

function isolateStore() {
  process.env.SPORT_VIGIL_DATA_FILE = path.join(mkdtempSync(path.join(tmpdir(), "sport-vigil-")), "sport-vigil.json");
  resetSportStoreForTests(emptySportState());
}

describe("Sport Vigil roster and match", () => {
  beforeEach(isolateStore);
  afterEach(() => {
    resetSportStoreForTests(emptySportState());
    delete process.env.SPORT_VIGIL_DATA_FILE;
  });

  it("creates the academy team without requiring every field", () => {
    const seeded = seedAcademyRoster();
    assert.equal(seeded.team.name, "Atlanta United Academy U17");
    assert.equal(seeded.coach.name, "John Smith");
    assert.equal(seeded.players.length, 10);
    const ten = seeded.players.find((player) => player.jerseyNumber === 10);
    assert.equal(ten?.displayName, "Jordan Davis");
    assert.equal(ten?.primaryPosition, "AM");
    const unnamed = createPlayer({ organizationId: seeded.organization.id, displayName: "Trialist" });
    assert.equal(unnamed.jerseyNumber, undefined);
    assert.equal(unnamed.primaryPosition, "UNKNOWN");
    addRosterEntry({ teamId: seeded.team.id, playerId: unnamed.id });
    addPlayerReferencePhoto({ playerId: ten!.id, path: "/tmp/front.jpg", view: "front" });
  });

  it("rejects a jersey clash on the same team", () => {
    const seeded = seedAcademyRoster();
    const extra = createPlayer({
      organizationId: seeded.organization.id,
      displayName: "Other Ten",
      jerseyNumber: 10,
    });
    assert.throws(() => addRosterEntry({ teamId: seeded.team.id, playerId: extra.id, jerseyNumber: 10 }), /already assigned/);
  });

  it("attaches match video metadata without claiming FIND indexing", () => {
    const seeded = seedAcademyRoster();
    const match = createMatch({
      organizationId: seeded.organization.id,
      name: "Academy v County",
      teams: [{ teamId: seeded.team.id, side: "HOME", kit: "TEAM_A" }],
    });
    const video = attachVideoSource({
      matchId: match.id,
      label: "fixed tactical cam 1",
      cameraKind: "FIXED_TACTICAL",
      vigilUploadId: "upload-demo",
    });
    assert.equal(video.cameraKind, "FIXED_TACTICAL");
    assert.equal(match.sport, "SOCCER");
  });
});
