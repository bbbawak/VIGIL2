import assert from "node:assert/strict";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { answerFromLedger, modelCountMatchesLedger } from "./analyst";
import { generateDrill, recordObservation, turnoverAfterReceiveCount } from "./coaching";
import { proposePass, proposeShot, recordEvent, rejectEvent } from "./events";
import { refusePhysicalMetric } from "./field";
import { inferPossession } from "./possession";
import { createMatch } from "./match";
import { seedAcademyRoster } from "./roster";
import { assertStatInvariants, playerMatchStats } from "./stats";
import { resetSportStoreForTests } from "./store";
import { emptySportState } from "./types";

function isolateStore() {
  process.env.SPORT_VIGIL_DATA_FILE = path.join(mkdtempSync(path.join(tmpdir(), "sport-vigil-")), "sport-vigil.json");
  resetSportStoreForTests(emptySportState());
}

const coachLink = {
  signals: [{ origin: "COACH" as const, state: "AGREES" as const, quality: "strong" as const, note: "coach linked" }],
};

describe("Sport Vigil ledger, stats, and coaching", () => {
  beforeEach(isolateStore);
  afterEach(() => {
    resetSportStoreForTests(emptySportState());
    delete process.env.SPORT_VIGIL_DATA_FILE;
  });

  it("does not treat nearest player as possession", () => {
    const nearest = inferPossession({
      nearestPlayerId: "player:10",
      proximityAgrees: true,
      controlDurationSec: 0,
      ballVelocityChange: false,
      touchEvidence: false,
      contested: false,
    });
    assert.equal(nearest.kind, "UNKNOWN");
    assert.match(nearest.note, /not possession/i);
  });

  it("records a completed pass only with control, trajectory, receiver, and identity", () => {
    const seeded = seedAcademyRoster();
    const p10 = seeded.players.find((player) => player.jerseyNumber === 10)!;
    const p7 = seeded.players.find((player) => player.jerseyNumber === 7)!;
    const match = createMatch({ organizationId: seeded.organization.id, name: "scrimmage", teams: [{ teamId: seeded.team.id, side: "HOME", kit: "TEAM_A" }] });
    const weak = proposePass({
      matchId: match.id,
      fromPlayerId: p10.id,
      toPlayerId: p7.id,
      sameTeam: true,
      startSec: 23,
      endSec: 25,
      donorControl: true,
      ballLeftDonor: true,
      trajectoryObserved: true,
      receiverControl: true,
      interceptedByOtherTeam: false,
      fromIdentity: { playerId: p10.id, signals: [] },
      toIdentity: { playerId: p7.id, signals: [] },
    });
    assert.equal(weak.fromPlayerId, undefined);
    const ready = proposePass({
      matchId: match.id,
      fromPlayerId: p10.id,
      toPlayerId: p7.id,
      teamId: seeded.team.id,
      sameTeam: true,
      startSec: 23,
      endSec: 25,
      donorControl: true,
      ballLeftDonor: true,
      trajectoryObserved: true,
      receiverControl: true,
      interceptedByOtherTeam: false,
      fromIdentity: { playerId: p10.id, ...coachLink },
      toIdentity: { playerId: p7.id, ...coachLink },
    });
    assert.equal(ready.result, "COMPLETED");
    const event = recordEvent(ready);
    const stats = playerMatchStats(match.id, p10.id);
    assert.equal(stats.passesAttempted, 1);
    assert.equal(stats.passesCompleted, 1);
    assertStatInvariants(stats);
    assert.ok(stats.unsupported.includes("distance"));

    const shot = recordEvent(
      proposeShot({
        matchId: match.id,
        playerId: p10.id,
        teamId: seeded.team.id,
        startSec: 80,
        endSec: 81,
        donorControl: true,
        ballLeftDonor: true,
        towardGoal: true,
        onTarget: true,
        crossedGoalLineInGoal: true,
        identity: { playerId: p10.id, ...coachLink },
      }),
    );
    assert.equal(shot.result, "GOAL");
    const after = playerMatchStats(match.id, p10.id);
    assert.equal(after.shots, 1);
    assert.equal(after.shotsOnTarget, 1);
    assert.equal(after.goals, 1);
    assertStatInvariants(after);

    const answer = answerFromLedger(match.id, "How many passes did #10 complete?");
    assert.equal(answer.state, "SUPPORTED");
    assert.equal(answer.value, 1);

    const pair = answerFromLedger(match.id, "Show every pass from #10 to #7.");
    assert.equal(pair.state, "SUPPORTED");

    rejectEvent(event.id, "human reviewer rejected");
    const cleared = playerMatchStats(match.id, p10.id);
    assert.equal(cleared.passesCompleted, 0);
  });

  it("refuses replay events and meter claims without homography", () => {
    const seeded = seedAcademyRoster();
    const match = createMatch({ organizationId: seeded.organization.id, name: "tv match" });
    assert.throws(
      () =>
        recordEvent({
          matchId: match.id,
          type: "GOAL",
          startSec: 1,
          endSec: 2,
          result: "OCCURRED",
          quality: "usable",
          identityQuality: "poor",
          broadcast: "REPLAY",
          evidence: [{ origin: "GEMINI_REVIEW", summary: "replay cele", refs: [] }],
        }),
      /Replay/,
    );
    assert.match(refusePhysicalMetric("distance"), /homography/i);
  });

  it("will not generate a drill without cited observations", () => {
    const seeded = seedAcademyRoster();
    const p8 = seeded.players.find((player) => player.jerseyNumber === 8)!;
    const match = createMatch({ organizationId: seeded.organization.id, name: "midfield" });
    const turnover = recordEvent({
      matchId: match.id,
      type: "TURNOVER",
      startSec: 40,
      endSec: 41,
      fromPlayerId: p8.id,
      result: "OCCURRED",
      quality: "usable",
      identityQuality: "usable",
      evidence: [{ origin: "BALL_TRACK", summary: "lost control under pressure", refs: [] }],
    });
    recordEvent({
      matchId: match.id,
      type: "RECEIVE",
      startSec: 38,
      endSec: 39,
      toPlayerId: p8.id,
      result: "OCCURRED",
      quality: "usable",
      identityQuality: "usable",
      evidence: [{ origin: "BALL_TRACK", summary: "received", refs: [] }],
    });
    const pattern = turnoverAfterReceiveCount(match.id, p8.id);
    assert.equal(pattern.afterReceive, 1);
    assert.throws(() => generateDrill({
      playerId: p8.id,
      observationIds: [],
      name: "generic rondo",
      objective: "better",
      whyThisPlayer: "because",
      setup: "cones",
      instructions: "pass",
      coachingPoints: [],
      successMetrics: [],
    }), /cite/);
    const observation = recordObservation({
      matchId: match.id,
      playerId: p8.id,
      summary: "Turnover after receiving with little time.",
      eventIds: [turnover.id],
    });
    const drill = generateDrill({
      playerId: p8.id,
      observationIds: [observation.id],
      name: "Pressure receiving",
      objective: "First touch away from pressure",
      whyThisPlayer: "One recorded turnover followed a receive inside 3s.",
      setup: "8v2 rondo",
      instructions: "Receive, shoulder check, play out",
      coachingPoints: ["scan before the ball"],
      successMetrics: ["fewer receive-to-turnover events next match"],
    });
    assert.equal(drill.matchEvidenceIds.includes(turnover.id), true);
  });

  it("does not invent an unmapped analyst statistic", () => {
    const seeded = seedAcademyRoster();
    const match = createMatch({ organizationId: seeded.organization.id, name: "ask" });
    const answer = answerFromLedger(match.id, "Was #10 mentally weak?");
    assert.equal(answer.state, "UNKNOWN");
    assert.match(answer.text, /must not invent/i);
    assert.equal(modelCountMatchesLedger("Jordan Davis completed 0 of 0 recorded passes.", 0), true);
    assert.equal(modelCountMatchesLedger("Player completed 34 passes.", 0), false);
  });
});
