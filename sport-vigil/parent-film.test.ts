import assert from "node:assert/strict";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { attachVideoSource, createMatch } from "./match";
import { momentsFromHits } from "./moments";
import { keepClipForPlayer, PARENT_KEEP_NOTE, releaseParentKeep } from "./parent-film";
import { seedAcademyRoster } from "./roster";
import { getSportState, mutateSport, resetSportStoreForTests } from "./store";
import { emptySportState } from "./types";

function isolateStore() {
  process.env.SPORT_VIGIL_DATA_FILE = path.join(mkdtempSync(path.join(tmpdir(), "sport-vigil-")), "sport-vigil.json");
  resetSportStoreForTests(emptySportState());
}

describe("parent film", () => {
  beforeEach(isolateStore);
  afterEach(() => {
    resetSportStoreForTests(emptySportState());
    delete process.env.SPORT_VIGIL_DATA_FILE;
  });

  it("keeps a candidate clip for a roster player without writing an event", () => {
    const seeded = seedAcademyRoster();
    const match = createMatch({
      organizationId: seeded.organization.id,
      name: "Saturday",
      teams: [{ teamId: seeded.team.id, side: "HOME", kit: "TEAM_A" }],
    });
    const video = attachVideoSource({ matchId: match.id, label: "phone.mp4", cameraKind: "AMATEUR", storagePath: "/tmp/phone.mp4" });
    const [moment] = momentsFromHits({
      matchId: match.id,
      videoSourceId: video.id,
      label: "Shot",
      query: "player shooting the soccer ball toward the goal",
      hits: [{ start: 12, end: 18, rank: 1 }],
    });
    mutateSport((state) => {
      state.moments.push(moment);
    });
    const player = seeded.players.find((row) => row.jerseyNumber === 10)!;
    const keep = keepClipForPlayer({ momentId: moment.id, playerId: player.id });
    const again = keepClipForPlayer({ momentId: moment.id, playerId: player.id });
    const state = getSportState();
    assert.equal(again.id, keep.id);
    assert.equal(state.parentKeeps.length, 1);
    assert.equal(state.events.length, 0);
    assert.equal(keep.note, PARENT_KEEP_NOTE);
    assert.equal(keep.playerId, player.id);
    assert.equal(state.parentKeeps[0].startSec, 12);
    releaseParentKeep(keep.id);
    assert.equal(getSportState().parentKeeps.length, 0);
    assert.equal(getSportState().events.length, 0);
  });

  it("refuses a player who is not on the match and a clip that is not a moment", () => {
    const seeded = seedAcademyRoster();
    const other = seedAcademyRoster();
    const match = createMatch({
      organizationId: seeded.organization.id,
      name: "Saturday",
      teams: [{ teamId: seeded.team.id, side: "HOME", kit: "TEAM_A" }],
    });
    const video = attachVideoSource({ matchId: match.id, label: "phone.mp4", cameraKind: "AMATEUR", storagePath: "/tmp/phone.mp4" });
    const [moment] = momentsFromHits({
      matchId: match.id,
      videoSourceId: video.id,
      label: "Dive",
      query: "goalkeeper diving",
      hits: [{ start: 1, end: 4 }],
    });
    mutateSport((state) => {
      state.moments.push(moment);
    });
    assert.throws(() => keepClipForPlayer({ momentId: moment.id, playerId: other.players[0].id }), /roster/);
    assert.throws(() => keepClipForPlayer({ momentId: "moment:missing", playerId: seeded.players[0].id }), /candidate/);
    assert.equal(getSportState().events.length, 0);
    assert.equal(getSportState().parentKeeps.length, 0);
  });
});
