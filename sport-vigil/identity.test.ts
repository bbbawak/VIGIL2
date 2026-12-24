import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { composeEntityQuery, searchPlayerCandidate, type SportMarengoClient } from "./adapters/marengo-entity";
import { fuseIdentity, identityMayAuthorStat, marengoSignal } from "./identity";

describe("Sport Vigil identity firewall", () => {
  it("does not name a player from Marengo alone", () => {
    const fused = fuseIdentity({
      playerId: "player:10",
      jerseyNumber: 10,
      signals: [marengoSignal({ state: "AGREES", quality: "usable", entityId: "ent-10", startSec: 14 * 60 + 21, endSec: 14 * 60 + 28 })],
    });
    assert.equal(fused.level, "CANDIDATE");
    assert.equal(identityMayAuthorStat(fused.level), false);
    assert.match(fused.note, /candidate/i);
  });

  it("blocks a disagreeing jersey even when Marengo agrees", () => {
    const fused = fuseIdentity({
      playerId: "player:10",
      signals: [
        marengoSignal({ state: "AGREES", quality: "usable", entityId: "ent-10" }),
        { origin: "JERSEY_OCR", state: "DISAGREES", quality: "usable", note: "OCR voted 8", jerseyNumber: 8 },
      ],
    });
    assert.equal(fused.level, "UNKNOWN_PLAYER");
    assert.equal(fused.playerId, undefined);
  });

  it("requires multiple independent agrees plus kit for STRONG_CANDIDATE", () => {
    const weak = fuseIdentity({
      playerId: "player:10",
      jerseyNumber: 10,
      signals: [{ origin: "JERSEY_OCR", state: "AGREES", quality: "usable", note: "10", jerseyNumber: 10 }],
    });
    assert.equal(weak.level, "CANDIDATE");
    const strong = fuseIdentity({
      playerId: "player:10",
      jerseyNumber: 10,
      signals: [
        { origin: "JERSEY_OCR", state: "AGREES", quality: "usable", note: "10", jerseyNumber: 10 },
        { origin: "KIT", state: "AGREES", quality: "usable", note: "home kit" },
        { origin: "REID", state: "AGREES", quality: "usable", note: "appearance similar" },
      ],
    });
    assert.equal(strong.level, "STRONG_CANDIDATE");
    assert.equal(identityMayAuthorStat(strong.level), true);
  });

  it("treats Entity Search hits as candidate windows", async () => {
    assert.equal(composeEntityQuery("PLAYER_10", "takes a shot"), "<@PLAYER_10> takes a shot");
    const unavailable: SportMarengoClient = {
      available: () => false,
      ensureEntityCollection: async () => "",
      createEntity: async () => ({ entityId: "" }),
      searchEntity: async () => [],
    };
    const down = await searchPlayerCandidate(unavailable, "PLAYER_10");
    assert.equal("unavailable" in down && down.unavailable, true);

    const client: SportMarengoClient = {
      available: () => true,
      ensureEntityCollection: async () => "col",
      createEntity: async () => ({ entityId: "ent" }),
      searchEntity: async () => [
        { origin: "MARENGO_ENTITY", entityId: "PLAYER_10", query: "", startSec: 21, endSec: 28, note: "" },
      ],
    };
    const hits = await searchPlayerCandidate(client, "PLAYER_10", "is running");
    assert.equal(Array.isArray(hits), true);
    if (Array.isArray(hits)) {
      assert.equal(hits[0]?.origin, "MARENGO_ENTITY");
      assert.match(hits[0]?.note ?? "", /not a track/i);
    }
  });
});
