import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mapDetectorFrame, sportClassOf } from "./perception";

describe("Sport Vigil perception mapping", () => {
  it("does not treat person class as a named player or team", () => {
    const mapped = mapDetectorFrame({
      tSec: 12.4,
      frameIndex: 310,
      boxes: [
        { className: "person", confidence: 0.91, bbox: [0.1, 0.2, 0.2, 0.5], trackId: "t-1" },
        { className: "sports ball", confidence: 0.4, bbox: [0.48, 0.51, 0.5, 0.53] },
        { className: "car", confidence: 0.8, bbox: [0.8, 0.8, 0.9, 0.95] },
      ],
    });
    assert.equal(mapped.players.length, 1);
    assert.equal(mapped.players[0]?.role, "PLAYER");
    assert.equal(mapped.players[0]?.trackId, "t-1");
    assert.equal("playerId" in (mapped.players[0] ?? {}), false);
    assert.equal(mapped.balls[0]?.observed, true);
    assert.equal(mapped.balls[0]?.predicted, false);
    assert.equal(mapped.ignored.length, 1);
    assert.equal(sportClassOf("referee"), "REFEREE");
  });
});
