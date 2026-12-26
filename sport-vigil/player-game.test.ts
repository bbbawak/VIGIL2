import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPlayerGameFrom, specificity } from "./player-game";
import type { SportMoment, TargetLock } from "./types";

function moment(id: string, label: string, startSec: number, endSec: number): SportMoment {
  return {
    id,
    matchId: "m",
    videoSourceId: "v",
    label,
    query: label.toLowerCase(),
    startSec,
    endSec,
    origin: "MARENGO_SEARCH",
    note: "candidate",
  };
}

function lock(appearances: TargetLock["appearances"]): TargetLock {
  return {
    id: "lock",
    matchId: "m",
    playerId: "p",
    state: "LOST",
    appearances,
    candidates: [],
    memoryDetectionIds: ["d"],
    note: "",
    createdAt: "",
  };
}

const UTRECHT_SIX = ["Pass", "Dribble", "Corner", "Shot", "Keeper dive", "Celebration"].map((label, index) =>
  moment(`u${index}`, label, 0, 14),
);

describe("player game", () => {
  it("collapses the six whole-clip Utrecht windows to one non-specific entry and counts zero moments", () => {
    const game = buildPlayerGameFrom({
      matchId: "m",
      playerId: "p",
      durationSec: 13.97,
      lock: lock([{ trackId: "sport-track-1", startSec: 0, endSec: 10, state: "LOCKED" }]),
      moments: UTRECHT_SIX,
      marks: [],
    });
    assert.equal(game.counts.confirmedMoments, 0);
    assert.equal(game.moments.every((row) => row.presence === "NON_SPECIFIC"), true);
    assert.equal(game.nonSpecificWindows.length, 1);
    assert.equal(game.nonSpecificWindows[0].labels.length, 6);
    assert.equal(game.counts.lockedSeconds, 10);
    assert.deepEqual(game.gaps, [{ startSec: 10, endSec: 13.97, note: "Could not confirm the player here." }]);
  });

  it("does not list the sliver between the last sample and the end of the video as a gap", () => {
    const game = buildPlayerGameFrom({
      matchId: "m",
      playerId: "p",
      durationSec: 54.03,
      lock: lock([{ trackId: "t", startSec: 0.25, endSec: 53.75, state: "LOCKED" }]),
      moments: [],
      marks: [],
    });
    assert.deepEqual(game.gaps, []);
  });

  it("does not treat the same short window returned for most searches as distinct moments", () => {
    const spec = specificity(
      [moment("a", "Shot", 40, 48), moment("b", "Dribble", 40, 48), moment("c", "Celebration", 40, 48), moment("d", "Pass", 300, 306)],
      3000,
    );
    assert.equal(spec.get("a")?.specific, false);
    assert.equal(spec.get("d")?.specific, true);
  });

  it("refuses to judge windows when the video length is unknown", () => {
    const spec = specificity([moment("a", "Shot", 40, 48)], undefined);
    assert.equal(spec.get("a")?.specific, false);
  });

  it("credits presence only, and only when the locked player covers most of a specific window", () => {
    const game = buildPlayerGameFrom({
      matchId: "m",
      playerId: "p",
      durationSec: 600,
      lock: lock([
        { trackId: "t1", startSec: 100, endSec: 130, state: "LOCKED" },
        { trackId: "t9", startSec: 400, endSec: 420, state: "PROVISIONAL" },
      ]),
      moments: [moment("s", "Shot", 110, 118), moment("e", "Dribble", 126, 140), moment("x", "Corner", 405, 412), moment("n", "Pass", 500, 506)],
      marks: [],
    });
    const byId = Object.fromEntries(game.moments.map((row) => [row.momentId, row.presence]));
    assert.equal(byId.s, "LOCKED_PRESENT");
    assert.equal(byId.e, "POSSIBLE");
    assert.equal(byId.x, "POSSIBLE");
    assert.equal(byId.n, "NOT_PRESENT");
    assert.equal(game.counts.confirmedMoments, 1);
    assert.deepEqual(game.counts.byLabel, { Shot: 1 });
    assert.equal(game.moments.find((row) => row.momentId === "s")?.reason.includes("does not say what they did"), true);
  });

  it("keeps PROVISIONAL out of locked seconds until a coach confirms it, and drops rejected episodes", () => {
    const base = [
      { trackId: "t1", startSec: 0, endSec: 10, state: "LOCKED" as const },
      { trackId: "t2", startSec: 20, endSec: 30, state: "PROVISIONAL" as const },
    ];
    const before = buildPlayerGameFrom({ matchId: "m", playerId: "p", durationSec: 60, lock: lock(base), moments: [], marks: [] });
    assert.equal(before.counts.lockedSeconds, 10);
    assert.equal(before.possible.length, 1);

    const confirmed = buildPlayerGameFrom({
      matchId: "m",
      playerId: "p",
      durationSec: 60,
      lock: lock([base[0], { ...base[1], coachDecision: "CONFIRMED" }]),
      moments: [],
      marks: [],
    });
    assert.equal(confirmed.counts.lockedSeconds, 20);
    assert.equal(confirmed.possible.length, 0);
    assert.equal(confirmed.stretches[1].coachConfirmed, true);

    const rejected = buildPlayerGameFrom({
      matchId: "m",
      playerId: "p",
      durationSec: 60,
      lock: lock([base[0], { ...base[1], coachDecision: "REJECTED" }]),
      moments: [],
      marks: [],
    });
    assert.equal(rejected.counts.lockedSeconds, 10);
    assert.equal(rejected.possible.length, 0);
  });

  it("without a lock, nothing is credited", () => {
    const game = buildPlayerGameFrom({ matchId: "m", playerId: "p", durationSec: 600, moments: [moment("s", "Shot", 10, 18)], marks: [] });
    assert.equal(game.locked, false);
    assert.equal(game.counts.confirmedMoments, 0);
    assert.equal(game.moments[0].presence, "NOT_PRESENT");
  });
});
