import { randomUUID } from "crypto";
import { fuseIdentity, identityMayAuthorStat, type FuseIdentityInput } from "./identity";
import { mutateSport } from "./store";
import type { BroadcastSegment, EventResult, EventType, MatchEvent, QualityBand, SportEvidence } from "./types";

function nowId(prefix: string) {
  return `${prefix}:${randomUUID()}`;
}

export type ProposedEvent = {
  matchId: string;
  type: EventType;
  startSec: number;
  endSec: number;
  teamId?: string;
  fromPlayerId?: string;
  toPlayerId?: string;
  fromTrackId?: string;
  toTrackId?: string;
  result: EventResult;
  quality: QualityBand;
  identityQuality: QualityBand;
  broadcast?: BroadcastSegment;
  evidence: Array<Omit<SportEvidence, "id" | "matchId">>;
  note?: string;
};

export function recordEvidence(matchId: string, rows: Array<Omit<SportEvidence, "id" | "matchId">>): SportEvidence[] {
  return mutateSport((state) => {
    if (!state.matches.some((match) => match.id === matchId)) throw new Error("Match not found");
    return rows.map((row) => {
      const saved: SportEvidence = { id: nowId("ev"), matchId, ...row };
      state.evidence.push(saved);
      return saved;
    });
  });
}

export function recordEvent(input: ProposedEvent): MatchEvent {
  if (input.endSec < input.startSec) throw new Error("Event end must be at or after start");
  if (input.broadcast === "REPLAY") {
    throw new Error("Replay segments cannot mint live events");
  }
  if (!input.evidence.length) {
    throw new Error("Every event needs structured evidence");
  }
  return mutateSport((state) => {
    if (!state.matches.some((match) => match.id === input.matchId)) throw new Error("Match not found");
    const evidenceIds = input.evidence.map((row) => {
      const saved: SportEvidence = { id: nowId("ev"), matchId: input.matchId, ...row };
      state.evidence.push(saved);
      return saved.id;
    });
    const row: MatchEvent = {
      id: nowId("evt"),
      matchId: input.matchId,
      type: input.type,
      startSec: input.startSec,
      endSec: input.endSec,
      teamId: input.teamId,
      fromPlayerId: input.fromPlayerId,
      toPlayerId: input.toPlayerId,
      fromTrackId: input.fromTrackId,
      toTrackId: input.toTrackId,
      result: input.result,
      quality: input.quality,
      identityQuality: input.identityQuality,
      broadcast: input.broadcast ?? "LIVE_PLAY",
      evidenceIds,
      rejected: input.result === "REJECTED",
      note: input.note,
    };
    state.events.push(row);
    return row;
  });
}

const COACH_RESULTS: Partial<Record<EventType, EventResult[]>> = {
  PASS: ["COMPLETED", "INCOMPLETE", "INTERCEPTED", "UNKNOWN", "OCCURRED"],
  SHOT: ["ON_TARGET", "OFF_TARGET", "BLOCKED", "GOAL", "UNKNOWN", "OCCURRED"],
};
const EVENT_TYPES: EventType[] = ["TOUCH", "PASS", "RECEIVE", "SHOT", "GOAL", "SAVE", "CROSS", "TACKLE", "INTERCEPTION", "CLEARANCE", "DRIBBLE", "TURNOVER", "RECOVERY", "DUEL"];

export function recordCoachEvent(input: {
  matchId: string;
  type: EventType;
  startSec: number;
  endSec?: number;
  fromPlayerId?: string;
  toPlayerId?: string;
  teamId?: string;
  result?: EventResult;
  note?: string;
}): MatchEvent {
  if (!EVENT_TYPES.includes(input.type)) throw new Error("Unknown play type");
  if (!Number.isFinite(input.startSec) || input.startSec < 0) throw new Error("A play needs a valid video time");
  if (input.result && !(COACH_RESULTS[input.type] ?? ["OCCURRED"]).includes(input.result)) throw new Error("That result does not fit this play");
  return recordEvent({
    matchId: input.matchId,
    type: input.type,
    startSec: input.startSec,
    endSec: input.endSec ?? input.startSec,
    fromPlayerId: input.fromPlayerId,
    toPlayerId: input.toPlayerId,
    teamId: input.teamId,
    result: input.result ?? "OCCURRED",
    quality: "usable",
    identityQuality: input.fromPlayerId || input.toPlayerId ? "usable" : "poor",
    evidence: [
      {
        origin: "COACH",
        tSec: input.startSec,
        startSec: input.startSec,
        endSec: input.endSec ?? input.startSec,
        summary: input.note?.trim() || `Coach labeled ${input.type} at ${input.startSec}s.`,
        refs: [],
      },
    ],
    note: input.note,
  });
}

export function rejectEvent(eventId: string, note: string): MatchEvent {
  return mutateSport((state) => {
    const row = state.events.find((event) => event.id === eventId);
    if (!row) throw new Error("Event not found");
    row.rejected = true;
    row.result = "REJECTED";
    row.note = note;
    return row;
  });
}

export type PassProposal = {
  matchId: string;
  fromPlayerId?: string;
  toPlayerId?: string;
  fromTrackId?: string;
  toTrackId?: string;
  teamId?: string;
  sameTeam: boolean;
  startSec: number;
  endSec: number;
  donorControl: boolean;
  ballLeftDonor: boolean;
  trajectoryObserved: boolean;
  receiverControl: boolean;
  interceptedByOtherTeam: boolean;
  fromIdentity: FuseIdentityInput;
  toIdentity?: FuseIdentityInput;
};

/**
 * Deterministic pass candidate. Gemini does not create the PASS.
 * Identity must be strong enough before a named player is written.
 */
export function proposePass(input: PassProposal): ProposedEvent {
  const fromIdentity = fuseIdentity(input.fromIdentity);
  const toIdentity = input.toIdentity ? fuseIdentity(input.toIdentity) : undefined;
  const fromNamed = input.fromPlayerId && identityMayAuthorStat(fromIdentity.level);
  const toNamed = input.toPlayerId && toIdentity && identityMayAuthorStat(toIdentity.level);

  const evidence: ProposedEvent["evidence"] = [
    {
      origin: "BALL_TRACK",
      startSec: input.startSec,
      endSec: input.endSec,
      summary: input.ballLeftDonor && input.trajectoryObserved
        ? "Ball left a controller and a trajectory was observed."
        : "Ball trajectory/control evidence is incomplete.",
      refs: [input.fromTrackId, input.toTrackId].filter((id): id is string => Boolean(id)),
    },
  ];

  if (!input.donorControl || !input.ballLeftDonor) {
    return {
      matchId: input.matchId,
      type: "PASS",
      startSec: input.startSec,
      endSec: input.endSec,
      fromTrackId: input.fromTrackId,
      result: "UNKNOWN",
      quality: "unusable",
      identityQuality: "unusable",
      evidence,
      note: "A pass requires donor control and the ball leaving that player. Gemini cannot fill that gap.",
    };
  }

  let result: ProposedEvent["result"] = "UNKNOWN";
  if (input.interceptedByOtherTeam && input.trajectoryObserved) result = "INTERCEPTED";
  else if (input.receiverControl && input.sameTeam && input.trajectoryObserved) result = "COMPLETED";
  else if (input.trajectoryObserved && !input.receiverControl) result = "INCOMPLETE";

  return {
    matchId: input.matchId,
    type: "PASS",
    startSec: input.startSec,
    endSec: input.endSec,
    teamId: input.teamId,
    fromPlayerId: fromNamed ? input.fromPlayerId : undefined,
    toPlayerId: result === "COMPLETED" && toNamed ? input.toPlayerId : undefined,
    fromTrackId: input.fromTrackId,
    toTrackId: input.toTrackId,
    result,
    quality: input.trajectoryObserved && input.donorControl ? "usable" : "poor",
    identityQuality: fromNamed ? "usable" : "poor",
    evidence,
    note: fromNamed
      ? undefined
      : "Pass may be recorded as a track-level event. Named player stats stay off until identity is strong or coach-linked.",
  };
}

export type ShotProposal = {
  matchId: string;
  playerId?: string;
  trackId?: string;
  teamId?: string;
  startSec: number;
  endSec: number;
  donorControl: boolean;
  ballLeftDonor: boolean;
  towardGoal: boolean;
  onTarget: boolean;
  crossedGoalLineInGoal: boolean;
  identity: FuseIdentityInput;
};

export function proposeShot(input: ShotProposal): ProposedEvent {
  const identity = fuseIdentity(input.identity);
  const named = input.playerId && identityMayAuthorStat(identity.level);
  const evidence: ProposedEvent["evidence"] = [
    {
      origin: "BALL_TRACK",
      startSec: input.startSec,
      endSec: input.endSec,
      summary: input.towardGoal
        ? "Ball left a controller on a trajectory toward the scoring area."
        : "Trajectory is not supportably toward goal. Hard forward passes are not shots.",
      refs: input.trackId ? [input.trackId] : [],
    },
  ];
  if (!input.donorControl || !input.ballLeftDonor || !input.towardGoal) {
    return {
      matchId: input.matchId,
      type: "SHOT",
      startSec: input.startSec,
      endSec: input.endSec,
      fromTrackId: input.trackId,
      result: "UNKNOWN",
      quality: "unusable",
      identityQuality: "unusable",
      evidence,
      note: "Not a shot. Need control, departure, and goal-ward trajectory.",
    };
  }
  let result: ProposedEvent["result"] = input.onTarget ? "ON_TARGET" : "OFF_TARGET";
  if (input.crossedGoalLineInGoal) result = "GOAL";
  return {
    matchId: input.matchId,
    type: "SHOT",
    startSec: input.startSec,
    endSec: input.endSec,
    teamId: input.teamId,
    fromPlayerId: named ? input.playerId : undefined,
    fromTrackId: input.trackId,
    result,
    quality: "usable",
    identityQuality: named ? "usable" : "poor",
    evidence,
  };
}
