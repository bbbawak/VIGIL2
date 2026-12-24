import assert from "node:assert/strict";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { addCoachMark, coachMe, drillFromMark, removeCoachMark } from "./coach-marks";
import { generateDrill, recordObservation } from "./coaching";
import { attachVideoSource, createMatch } from "./match";
import { seedAcademyRoster } from "./roster";
import { getSportState, resetSportStoreForTests } from "./store";
import { emptySportState } from "./types";

function isolateStore() {
  process.env.SPORT_VIGIL_DATA_FILE = path.join(mkdtempSync(path.join(tmpdir(), "sport-vigil-")), "sport-vigil.json");
  resetSportStoreForTests(emptySportState());
}

function setup() {
  const seeded = seedAcademyRoster();
  const ten = seeded.players.find((row) => row.jerseyNumber === 10)!;
  const match = createMatch({ organizationId: seeded.organization.id, name: "m", teams: [{ teamId: seeded.team.id, side: "HOME", kit: "TEAM_A" }] });
  const video = attachVideoSource({ matchId: match.id, label: "real.mp4", storagePath: "/tmp/real.mp4", cameraKind: "FIXED_TACTICAL" });
  return { ten, match, video };
}

describe("coach marks, Coach Me, drills", () => {
  beforeEach(isolateStore);
  afterEach(() => {
    resetSportStoreForTests(emptySportState());
    delete process.env.SPORT_VIGIL_DATA_FILE;
  });

  it("Coach Me with no marks says so and invents nothing", async () => {
    const { ten, match } = setup();
    let called = false;
    const answer = await coachMe(match.id, ten.id, "What should I practice tomorrow?", {
      prose: async () => {
        called = true;
        return { answer: "Work on scanning.", citedMarkIds: [] };
      },
    });
    assert.equal(answer.state, "UNKNOWN");
    assert.match(answer.text, /No coach-marked moments yet/);
    assert.equal(called, false);
  });

  it("answers from the marks of the asked kind", async () => {
    const { ten, match, video } = setup();
    addCoachMark({ matchId: match.id, playerId: ten.id, videoSourceId: video.id, startSec: 64, kind: "WORK_ON", note: "Check shoulder before receiving" });
    addCoachMark({ matchId: match.id, playerId: ten.id, videoSourceId: video.id, startSec: 130, kind: "GREAT_EXAMPLE" });
    const work = await coachMe(match.id, ten.id, "What should I work on?");
    assert.equal(work.marks.length, 1);
    assert.match(work.text, /1:04 Work on this — Check shoulder before receiving/);
    const good = await coachMe(match.id, ten.id, "What did I do well?");
    assert.equal(good.marks[0].kind, "GREAT_EXAMPLE");
  });

  it("sends every counting or stat question to the ledger, even when marks exist", async () => {
    const { ten, match, video } = setup();
    addCoachMark({ matchId: match.id, playerId: ten.id, videoSourceId: video.id, startSec: 64, kind: "GREAT_EXAMPLE" });
    let called = false;
    const prose = async () => {
      called = true;
      return { answer: "Great game.", citedMarkIds: [] };
    };
    for (const q of [
      "How many goals did he score?",
      "how many passes did I complete",
      "What's my pass completion percentage?",
      "Did Jordan score?",
      "Total touches this game",
      "What are my stats?",
      "Number of shots on target",
    ]) {
      const answer = await coachMe(match.id, ten.id, q, { prose });
      assert.equal(answer.state, "UNKNOWN", q);
      assert.equal(answer.marks.length, 0, q);
      assert.match(answer.text, /ledger/, q);
    }
    assert.equal(called, false);
    const good = await coachMe(match.id, ten.id, "What did I do well in the second half?");
    assert.equal(good.state, "SUPPORTED");
    const marked = await coachMe(match.id, ten.id, "Show me the great moments");
    assert.equal(marked.state, "SUPPORTED");
  });

  it("rejects model prose that cites outside the set or states its own numbers", async () => {
    const { ten, match, video } = setup();
    const mark = addCoachMark({ matchId: match.id, playerId: ten.id, videoSourceId: video.id, startSec: 64, kind: "WORK_ON", note: "Scan" });
    const invented = await coachMe(match.id, ten.id, "What should I work on?", {
      prose: async () => ({ answer: "Keep scanning.", citedMarkIds: ["mark:invented"] }),
    });
    assert.equal(invented.source, "COACH_MARKS");
    assert.match(invented.proseRejected ?? "", /not in this set/);
    const numbers = await coachMe(match.id, ten.id, "What should I work on?", {
      prose: async () => ({ answer: "You lost the ball 3 times.", citedMarkIds: [mark.id] }),
    });
    assert.match(numbers.proseRejected ?? "", /time or number/);
    const ok = await coachMe(match.id, ten.id, "What should I work on?", {
      prose: async () => ({ answer: "Your coach wants you to scan before the ball comes.", citedMarkIds: [mark.id] }),
    });
    assert.equal(ok.source, "OPENAI_ON_COACH_MARKS");
    assert.equal(ok.marks[0].id, mark.id);
  });

  it("a drill needs a ledger event or a coach mark, and comes only from a WORK_ON mark", () => {
    const { ten, match, video } = setup();
    assert.throws(() => recordObservation({ matchId: match.id, playerId: ten.id, summary: "x", eventIds: [] }), /ledger events or coach marks/);
    assert.throws(() =>
      generateDrill({
        playerId: ten.id,
        observationIds: [],
        name: "x",
        objective: "",
        whyThisPlayer: "",
        setup: "",
        instructions: "",
        coachingPoints: [],
        successMetrics: [],
      }),
    );
    const good = addCoachMark({ matchId: match.id, playerId: ten.id, videoSourceId: video.id, startSec: 10, kind: "GOOD_DECISION" });
    assert.throws(() => drillFromMark(good.id, "scan-receive"), /Work on this/);
    const work = addCoachMark({ matchId: match.id, playerId: ten.id, videoSourceId: video.id, startSec: 64, kind: "WORK_ON", note: "Scan" });
    const drill = drillFromMark(work.id, "scan-receive");
    assert.deepEqual(drill.matchEvidenceIds, [work.id]);
    assert.match(drill.whyThisPlayer, /1:04/);
    assert.throws(() => removeCoachMark(work.id), /drill cites/);
    assert.equal(getSportState().events.length, 0);
  });

  it("refuses a mark for a player who is not on the match roster", () => {
    const { match, video } = setup();
    assert.throws(
      () => addCoachMark({ matchId: match.id, playerId: "player:nobody", videoSourceId: video.id, startSec: 1, kind: "REVIEW" }),
      /not on this match roster/,
    );
  });
});
