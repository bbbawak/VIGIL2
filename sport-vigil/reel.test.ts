import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPlayerGameFrom } from "./player-game";
import { planReelFrom, SIXTY_CAP_SEC } from "./reel";
import type { CoachMark, SportMoment, TargetLock } from "./types";

function lock(appearances: TargetLock["appearances"]): TargetLock {
  return { id: "l", matchId: "m", playerId: "p", state: "LOST", appearances, candidates: [], memoryDetectionIds: [], note: "", createdAt: "" };
}

function mark(id: string, kind: CoachMark["kind"], startSec: number, endSec: number, note?: string): CoachMark {
  return { id, matchId: "m", videoSourceId: "v", playerId: "p", startSec, endSec, kind, note, createdAt: "" };
}

function moment(id: string, label: string, startSec: number, endSec: number): SportMoment {
  return { id, matchId: "m", videoSourceId: "v", label, query: label, startSec, endSec, origin: "MARENGO_SEARCH", note: "" };
}

const APPEARANCES: TargetLock["appearances"] = [
  { trackId: "t1", startSec: 10, endSec: 40, state: "LOCKED" },
  { trackId: "t2", startSec: 100, endSec: 130, state: "PROVISIONAL" },
  { trackId: "t3", startSec: 200, endSec: 200.4, state: "LOCKED" },
];

function game(marks: CoachMark[] = [], moments: SportMoment[] = []) {
  return buildPlayerGameFrom({ matchId: "m", playerId: "p", durationSec: 600, lock: lock(APPEARANCES), moments, marks });
}

function lockedOrMarked(clip: { startSec: number; endSec: number; source: string }) {
  if (clip.source === "COACH_MARK") return true;
  return clip.startSec >= 10 - 1e-6 && clip.endSec <= 40 + 1e-6;
}

describe("highlight reel planning", () => {
  it("machine clips never include LOST or PROVISIONAL time", () => {
    for (const kind of ["GAME_REEL", "SIXTY", "RECRUITING"] as const) {
      const planned = planReelFrom(game([], [moment("s", "Shot", 36, 44), moment("x", "Corner", 105, 112)]), kind);
      assert.equal(planned.clips.every(lockedOrMarked), true, kind);
      assert.equal(planned.clips.some((clip) => clip.startSec < 130 && clip.endSec > 100), false, kind);
    }
  });

  it("skips a locked stretch too short to be a clip", () => {
    const planned = planReelFrom(game(), "GAME_REEL");
    assert.equal(planned.clips.some((clip) => clip.startSec >= 199), false);
  });

  it("a moment clip is cut to the locked stretch, not padded into the gap", () => {
    const planned = planReelFrom(buildPlayerGameFrom({
      matchId: "m",
      playerId: "p",
      durationSec: 600,
      lock: lock([{ trackId: "t1", startSec: 10, endSec: 40, state: "LOCKED" }]),
      moments: [moment("s", "Shot", 36, 44), moment("a", "Pass", 300, 306), moment("b", "Dribble", 450, 455)],
      marks: [],
    }), "SIXTY");
    assert.equal(planned.clips.every((clip) => clip.endSec <= 40), true);
  });

  it("coach marks can show time the machine did not lock, because a person chose them", () => {
    const planned = planReelFrom(game([mark("k", "GREAT_EXAMPLE", 300, 306, "Turned away from pressure")]), "BEST");
    assert.equal(planned.clips.length, 1);
    assert.equal(planned.clips[0].source, "COACH_MARK");
    assert.equal(planned.clips[0].caption, "Great example · Turned away from pressure");
  });

  it("BEST and COACH reels are empty without coach marks", () => {
    assert.equal(planReelFrom(game(), "BEST").clips.length, 0);
    assert.equal(planReelFrom(game(), "COACH").clips.length, 0);
    assert.match(planReelFrom(game(), "BEST").note, /No coach marks/);
  });

  it("SIXTY stays at or under sixty seconds", () => {
    const marks = Array.from({ length: 10 }, (_, index) => mark(`m${index}`, "GOOD_DECISION", 50 * index + 300, 50 * index + 312));
    const planned = planReelFrom(game(marks), "SIXTY");
    const total = planned.clips.reduce((sum, clip) => sum + clip.endSec - clip.startSec, 0);
    assert.ok(total <= SIXTY_CAP_SEC + 1e-6);
  });

  it("RECRUITING numbers clips and does not use WORK_ON or REVIEW marks", () => {
    const planned = planReelFrom(game([mark("w", "WORK_ON", 300, 306), mark("g", "GOOD_DECISION", 400, 406)]), "RECRUITING");
    assert.deepEqual(planned.clips.map((clip) => clip.caption), ["Clip 1", "Clip 2"]);
    assert.equal(planned.clips.some((clip) => clip.startSec < 306 && clip.endSec > 300), false);
  });

  it("overlapping coach marks keep their own captions; one never labels the other's moment", () => {
    const short = (marks: CoachMark[], lockApps: TargetLock["appearances"] = []) =>
      buildPlayerGameFrom({ matchId: "m", playerId: "p", durationSec: 13.97, lock: lock(lockApps), moments: [], marks });
    const planned = planReelFrom(short([mark("g", "GREAT_EXAMPLE", 2, 8), mark("w", "WORK_ON", 9, 15, "First touch")]), "COACH");
    assert.deepEqual(
      planned.clips.map((clip) => [clip.startSec, +clip.endSec.toFixed(2), clip.refId, clip.caption]),
      [
        [1, 8, "g", "Great example"],
        [8, 13.97, "w", "Work on this · First touch"],
      ],
    );

    const overStretch = planReelFrom(
      short([mark("w", "WORK_ON", 4, 6)], [{ trackId: "t", startSec: 0, endSec: 12, state: "LOCKED" }]),
      "GAME_REEL",
    );
    assert.deepEqual(
      overStretch.clips.map((clip) => [clip.startSec, clip.endSec, clip.source, clip.caption ?? null]),
      [
        [0, 3, "LOCKED_STRETCH", null],
        [3, 7, "COACH_MARK", "Work on this"],
        [7, 12, "LOCKED_STRETCH", null],
      ],
    );

    const sliver = planReelFrom(short([mark("a", "REVIEW", 1, 5), mark("b", "REVIEW", 5.5, 9)]), "COACH");
    assert.equal(sliver.clips.every((clip) => clip.endSec - clip.startSec >= 1), true);
    assert.equal(sliver.clips.find((clip) => clip.refId === "b")?.startSec, 4.5);
  });

  it("a moment inside a stretch is captioned only for its own window", () => {
    const planned = planReelFrom(
      buildPlayerGameFrom({
        matchId: "m",
        playerId: "p",
        durationSec: 600,
        lock: lock([{ trackId: "t1", startSec: 10, endSec: 40, state: "LOCKED" }]),
        moments: [moment("s", "Shot", 20, 24)],
        marks: [],
      }),
      "GAME_REEL",
    );
    const shot = planned.clips.find((clip) => clip.source === "MOMENT_PRESENT");
    assert.deepEqual([shot?.startSec, shot?.endSec, shot?.caption], [18.5, 25.5, "Shot moment"]);
    assert.equal(planned.clips.filter((clip) => clip.source === "LOCKED_STRETCH").every((clip) => !clip.caption), true);
    assert.equal(planned.clips.every(lockedOrMarked), true);
    const recruiting = planReelFrom(
      buildPlayerGameFrom({
        matchId: "m",
        playerId: "p",
        durationSec: 600,
        lock: lock([{ trackId: "t1", startSec: 10, endSec: 40, state: "LOCKED" }]),
        moments: [moment("s", "Shot", 20, 24)],
        marks: [],
      }),
      "RECRUITING",
    );
    assert.deepEqual(recruiting.clips.map((clip) => [clip.startSec, clip.endSec, clip.caption]), [[10, 40, "Clip 1"]]);
  });

  it("the Utrecht state: a 10s locked stretch and whole-clip windows make one clip and no moments", () => {
    const utrecht = buildPlayerGameFrom({
      matchId: "m",
      playerId: "p",
      durationSec: 13.97,
      lock: lock([{ trackId: "sport-track-1", startSec: 0, endSec: 10, state: "LOCKED" }]),
      moments: ["Pass", "Shot", "Corner"].map((label, index) => moment(`u${index}`, label, 0, 14)),
      marks: [],
    });
    const planned = planReelFrom(utrecht, "GAME_REEL");
    assert.deepEqual(planned.clips.map((clip) => [clip.startSec, clip.endSec, clip.source]), [[0, 10, "LOCKED_STRETCH"]]);
  });
});
