import assert from "node:assert/strict";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { attachVideoSource, createMatch } from "./match";
import { collectMatchMoments, momentsFromHits, MOMENT_CATALOG } from "./moments";
import { seedAcademyRoster } from "./roster";
import { getSportState, resetSportStoreForTests } from "./store";
import { emptySportState, type SportMoment } from "./types";
import type { MomentSearchClient } from "./moments";

function isolateStore() {
  process.env.SPORT_VIGIL_DATA_FILE = path.join(mkdtempSync(path.join(tmpdir(), "sport-vigil-")), "sport-vigil.json");
  resetSportStoreForTests(emptySportState());
}

function client(partial: Partial<MomentSearchClient> = {}): MomentSearchClient & { queries: string[] } {
  const queries: string[] = [];
  return {
    queries,
    available: () => true,
    ensureNamedIndex: async () => "sport-index",
    createAsset: async () => ({ assetId: "asset-1", status: "ready" }),
    retrieveAsset: async () => ({ status: "ready" }),
    createIndexedAssetOn: async () => ({ indexedAssetId: "indexed-1", status: "ready" }),
    retrieveIndexedAssetOn: async () => ({ status: "ready" }),
    searchPage: async (input) => {
      queries.push(input.queryText);
      if (input.queryText !== "player taking a corner kick") return { state: "no_moments", hits: [], sentQuery: input.queryText };
      return { state: "ok", sentQuery: input.queryText, hits: [{ start: 0, end: 14, rank: 1 }] };
    },
    ...partial,
  };
}

describe("automatic moment candidates", () => {
  beforeEach(isolateStore);
  afterEach(() => {
    resetSportStoreForTests(emptySportState());
    delete process.env.SPORT_VIGIL_DATA_FILE;
  });

  it("stores a Marengo window without creating an event or a player", async () => {
    const seeded = seedAcademyRoster();
    const match = createMatch({ organizationId: seeded.organization.id, name: "film", teams: [{ teamId: seeded.team.id, side: "HOME", kit: "TEAM_A" }] });
    const video = attachVideoSource({ matchId: match.id, label: "utrecht-corner.mp4", storagePath: "/tmp/utrecht-corner.mp4", cameraKind: "FIXED_TACTICAL" });
    const search = client();
    const result = await collectMatchMoments(match.id, video.id, search, { maxPolls: 1, pauseMs: 0 });
    assert.equal(result.status, "ready");
    assert.equal(result.moments.length, 1);
    assert.equal(result.moments[0]?.query, "player taking a corner kick");
    assert.deepEqual(search.queries, MOMENT_CATALOG.map((item) => item.query));
    assert.deepEqual(
      MOMENT_CATALOG.filter((item) => item.id === "pass" || item.id === "dribble").map((item) => item.query),
      ["player passing the soccer ball to a teammate", "player dribbling the soccer ball"],
    );
    assert.equal(getSportState().events.length, 0);
    assert.equal(getSportState().videoSources.find((row) => row.id === video.id)?.momentSearch?.status, "ready");
    assert.equal(result.moments[0]?.origin, "MARENGO_SEARCH");
    assert.equal("playerId" in (result.moments[0] as SportMoment), false);
  });

  it("does not search a synthetic clip or invent moments when Marengo is down", async () => {
    const seeded = seedAcademyRoster();
    const match = createMatch({ organizationId: seeded.organization.id, name: "film" });
    const synthetic = attachVideoSource({ matchId: match.id, label: "SYNTHETIC pitch", storagePath: "/tmp/synthetic.mp4" });
    const refused = await collectMatchMoments(match.id, synthetic.id, client(), { maxPolls: 1, pauseMs: 0 });
    assert.equal(refused.status, "refused");
    assert.equal(refused.moments.length, 0);
    assert.equal(getSportState().videoSources.find((row) => row.id === synthetic.id)?.momentSearch?.status, "refused");
    const real = attachVideoSource({ matchId: match.id, label: "match.mp4", storagePath: "/tmp/match.mp4" });
    const down = await collectMatchMoments(match.id, real.id, client({ available: () => false }), { maxPolls: 1, pauseMs: 0 });
    assert.equal(down.status, "unavailable");
    assert.equal(getSportState().events.length, 0);
    const mapped = momentsFromHits({
      matchId: match.id,
      videoSourceId: real.id,
      label: "Shot",
      query: "player shooting the soccer ball toward the goal",
      hits: [{ start: 12, end: 16, rank: 1 }],
    });
    assert.equal(mapped[0]?.query, "player shooting the soccer ball toward the goal");
    assert.match(mapped[0]?.note ?? "", /not a pass/i);
  });
});
