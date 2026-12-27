import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectHardCuts, histogramCorrelation, replayFromCuts } from "./broadcast";
import { cosineSimilarity, reidAppearanceSignal } from "./reid";
import { sportsMarengoRequest, assertSportsCollection, SPORT_MARENGO_INDEX } from "./adapters/marengo-sports";
import { marengoSentQuery } from "../src/lib/providers/marengo-query";

function bins(fill: number, spike = 0): number[] {
  return Array.from({ length: 8 }, (_, index) => (index === spike ? fill : 0.05));
}

describe("broadcast cuts", () => {
  it("flags a cliff and ignores a gradual pan", () => {
    const stable = [0, 1, 2, 3].map((tSec) => ({ tSec, bins: bins(1, 1) }));
    const cut = detectHardCuts([
      ...stable,
      { tSec: 4, bins: bins(1, 6) },
    ]);
    assert.equal(cut.length, 1);
    assert.equal(cut[0]?.tSec, 4);
    const pan = detectHardCuts(
      [1, 2, 3, 4, 5, 6].map((spike, index) => ({ tSec: index, bins: bins(1, spike) })),
    );
    assert.equal(pan.length, 0);
    assert.equal(replayFromCuts().kind, "UNKNOWN");
    assert.ok(histogramCorrelation(bins(1, 1), bins(1, 1)) > 0.99);
  });
});

describe("Marengo sports query", () => {
  it("keeps the action on an entity query and stays off the FIND index", () => {
    const appearance = marengoSentQuery({ entityId: "ent_10", rawUserQuery: "ignored" });
    assert.equal(appearance, "<@ent_10>");
    const action = sportsMarengoRequest({ entityId: "ent_10", action: "taking a corner" });
    assert.equal(action.sentQuery, "<@ent_10> taking a corner");
    assert.equal(action.indexName, SPORT_MARENGO_INDEX);
    assert.deepEqual(action.searchOptions, ["visual"]);
    assert.equal(action.entityId, undefined);
    const semantic = sportsMarengoRequest({ action: "goalkeeper diving" });
    assert.equal(semantic.sentQuery, "goalkeeper diving");
    assert.doesNotThrow(() => assertSportsCollection("sport-vigil-player-entities"));
    assert.throws(() => assertSportsCollection("vigil-find-appearances"), /FIND/);
  });
});

describe("ReID appearance", () => {
  it("does not treat similarity or dissimilarity as identity", () => {
    const same = cosineSimilarity([1, 0, 0], [1, 0, 0]);
    assert.equal(reidAppearanceSignal(same, "osnet").state, "AGREES");
    assert.match(reidAppearanceSignal(same, "osnet").note, /not player identity/i);
    assert.equal(reidAppearanceSignal(0.89, "detector_features").state, "NOT_COMPARABLE");
    assert.equal(reidAppearanceSignal(0.1, "osnet").state, "NOT_COMPARABLE");
    assert.equal(reidAppearanceSignal(undefined, "osnet").state, "NOT_COMPARABLE");
  });
});
