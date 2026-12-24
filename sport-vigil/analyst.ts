import { getSportState } from "./store";
import { passCompletionPct, playerMatchStats, teamMatchStats } from "./stats";
import type { EventType, MatchEvent } from "./types";

export type AnalystAnswer =
  | {
      state: "SUPPORTED" | "PARTIAL";
      question: string;
      value?: number;
      events: MatchEvent[];
      text: string;
    }
  | { state: "UNKNOWN"; question: string; text: string };

function jerseyPlayer(matchId: string, jersey: number) {
  const state = getSportState();
  const match = state.matches.find((row) => row.id === matchId);
  if (!match) return undefined;
  const teamIds = new Set(match.teams.map((row) => row.teamId));
  const roster = state.rosters.find((row) => teamIds.has(row.teamId) && row.active && row.jerseyNumber === jersey);
  return roster ? state.players.find((player) => player.id === roster.playerId) : undefined;
}

function eventsOf(matchId: string, type: EventType, playerId?: string) {
  return getSportState().events.filter((event) => {
    if (event.matchId !== matchId || event.rejected || event.broadcast === "REPLAY") return false;
    if (event.type !== type) return false;
    if (!playerId) return true;
    return event.fromPlayerId === playerId || event.toPlayerId === playerId;
  });
}

/**
 * Deterministic ledger answers. OpenAI may later plan a question into one of these
 * families. It must not invent a count when the family is unknown.
 */
export function answerFromLedger(matchId: string, question: string): AnalystAnswer {
  const raw = question.trim();
  const jersey = raw.match(/#(\d+)/);
  const player = jersey ? jerseyPlayer(matchId, Number(jersey[1])) : undefined;

  if (/how many passes did #\d+ complete/i.test(raw) || /#\d+.*(completed passes|passes completed)/i.test(raw)) {
    if (!player) return { state: "UNKNOWN", question: raw, text: "No roster player matches that jersey in this match." };
    const stats = playerMatchStats(matchId, player.id);
    const events = eventsOf(matchId, "PASS", player.id).filter((event) => event.result === "COMPLETED" && event.fromPlayerId === player.id);
    return {
      state: "SUPPORTED",
      question: raw,
      value: stats.passesCompleted,
      events,
      text: `${player.displayName} completed ${stats.passesCompleted} of ${stats.passesAttempted} recorded passes.`,
    };
  }

  if (/show every pass from #(\d+) to #(\d+)/i.test(raw)) {
    const [, a, b] = raw.match(/#(\d+).*#(\d+)/) ?? [];
    const from = a ? jerseyPlayer(matchId, Number(a)) : undefined;
    const to = b ? jerseyPlayer(matchId, Number(b)) : undefined;
    if (!from || !to) return { state: "UNKNOWN", question: raw, text: "Both jerseys must be on the match roster." };
    const events = eventsOf(matchId, "PASS").filter(
      (event) => event.fromPlayerId === from.id && event.toPlayerId === to.id && event.result === "COMPLETED",
    );
    return {
      state: events.length ? "SUPPORTED" : "PARTIAL",
      question: raw,
      value: events.length,
      events,
      text: events.length
        ? `${events.length} completed pass(es) from ${from.displayName} to ${to.displayName}.`
        : "No completed ledger passes between those players.",
    };
  }

  if (/show every shot/i.test(raw)) {
    const events = eventsOf(matchId, "SHOT");
    return {
      state: events.length ? "SUPPORTED" : "PARTIAL",
      question: raw,
      value: events.length,
      events,
      text: events.length ? `${events.length} recorded shot(s).` : "No shots are in the event ledger.",
    };
  }

  if (/how did #\d+ play/i.test(raw)) {
    if (!player) return { state: "UNKNOWN", question: raw, text: "No roster player matches that jersey in this match." };
    const stats = playerMatchStats(matchId, player.id);
    const pct = passCompletionPct(stats);
    return {
      state: "PARTIAL",
      question: raw,
      events: eventsOf(matchId, "PASS", player.id),
      text: `${player.displayName} ledger: ${stats.passesCompleted}/${stats.passesAttempted} passes${pct !== undefined ? ` (${Math.round(pct * 100)}%)` : ""}, ${stats.shots} shots, ${stats.goals} goals, ${stats.turnovers} turnovers. This is not a quality judgment.`,
    };
  }

  if (/team (passes|stats)/i.test(raw)) {
    const match = getSportState().matches.find((row) => row.id === matchId);
    const teamId = match?.teams[0]?.teamId;
    if (!teamId) return { state: "UNKNOWN", question: raw, text: "Match has no team assignment." };
    const stats = teamMatchStats(matchId, teamId);
    return {
      state: "SUPPORTED",
      question: raw,
      events: eventsOf(matchId, "PASS"),
      text: `Team ledger: ${stats.passesCompleted}/${stats.passesAttempted} passes, ${stats.shots} shots, ${stats.goals} goals.`,
    };
  }

  return {
    state: "UNKNOWN",
    question: raw,
    text: "That question is not mapped to a ledger query yet. OpenAI must not invent a statistic from a visual impression.",
  };
}

/** A model sentence is usable only when every number it states is the ledger count. */
export function modelCountMatchesLedger(text: string, ledgerCount: number): boolean {
  const numbers = [...text.matchAll(/\b\d+\b/g)].map((match) => Number(match[0]));
  return numbers.length > 0 && numbers.every((value) => value === ledgerCount);
}
