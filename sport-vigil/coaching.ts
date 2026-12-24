import { randomUUID } from "crypto";
import { getSportState, mutateSport } from "./store";
import { playerMatchStats } from "./stats";
import type { CoachingObservation, Drill } from "./types";

function now() {
  return new Date().toISOString();
}

export function recordObservation(input: {
  matchId: string;
  playerId: string;
  summary: string;
  eventIds: string[];
  markIds?: string[];
  priority?: CoachingObservation["priority"];
}): CoachingObservation {
  const summary = input.summary.trim();
  const markIds = input.markIds ?? [];
  if (!summary) throw new Error("Observation summary is required");
  if (!input.eventIds.length && !markIds.length) {
    throw new Error("A coaching observation must cite ledger events or coach marks");
  }
  return mutateSport((state) => {
    const events = input.eventIds.map((id) => state.events.find((event) => event.id === id));
    if (events.some((event) => !event || event.rejected || event.matchId !== input.matchId)) {
      throw new Error("Observation cites a missing, rejected, or cross-match event");
    }
    const marks = markIds.map((id) => (state.coachMarks ?? []).find((mark) => mark.id === id));
    if (marks.some((mark) => !mark || mark.matchId !== input.matchId || mark.playerId !== input.playerId)) {
      throw new Error("Observation cites a coach mark that is missing or belongs to another match or player");
    }
    const row: CoachingObservation = {
      id: `obs:${randomUUID()}`,
      matchId: input.matchId,
      playerId: input.playerId,
      summary,
      eventIds: input.eventIds,
      markIds,
      priority: input.priority ?? "MEDIUM",
      createdAt: now(),
    };
    state.observations.push(row);
    return row;
  });
}

export function generateDrill(input: {
  playerId: string;
  observationIds: string[];
  name: string;
  objective: string;
  whyThisPlayer: string;
  setup: string;
  instructions: string;
  coachingPoints: string[];
  successMetrics: string[];
}): Drill {
  if (!input.observationIds.length) throw new Error("Drills must cite coaching observations");
  return mutateSport((state) => {
    const observations = input.observationIds.map((id) => state.observations.find((row) => row.id === id));
    if (observations.some((row) => !row || row.playerId !== input.playerId)) {
      throw new Error("Drill observations must exist and belong to this player");
    }
    const evidenceIds = observations.flatMap((row) => [...(row?.eventIds ?? []), ...(row?.markIds ?? [])]);
    const row: Drill = {
      id: `drill:${randomUUID()}`,
      playerId: input.playerId,
      observationIds: input.observationIds,
      name: input.name.trim(),
      objective: input.objective.trim(),
      whyThisPlayer: input.whyThisPlayer.trim(),
      setup: input.setup.trim(),
      instructions: input.instructions.trim(),
      coachingPoints: input.coachingPoints,
      successMetrics: input.successMetrics,
      matchEvidenceIds: evidenceIds,
      createdAt: now(),
    };
    state.drills.push(row);
    return row;
  });
}

/** Pattern helper: turnovers after receive. Does not invent psychology. */
export function turnoverAfterReceiveCount(matchId: string, playerId: string) {
  const state = getSportState();
  const receives = state.events.filter(
    (event) => event.matchId === matchId && event.type === "RECEIVE" && event.toPlayerId === playerId && !event.rejected,
  );
  const turnovers = state.events.filter(
    (event) => event.matchId === matchId && event.type === "TURNOVER" && event.fromPlayerId === playerId && !event.rejected,
  );
  let linked = 0;
  for (const turnover of turnovers) {
    const prior = receives.some((receive) => receive.endSec <= turnover.startSec && turnover.startSec - receive.endSec <= 3);
    if (prior) linked += 1;
  }
  return { turnovers: turnovers.length, afterReceive: linked, stats: playerMatchStats(matchId, playerId) };
}
