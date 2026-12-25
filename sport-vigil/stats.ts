import { calibrationSupportsMeters, refusePhysicalMetric } from "./field";
import { getSportState } from "./store";
import type { FieldCalibration, MatchEvent, PlayerMatchStats, TeamMatchStats } from "./types";

function liveEvents(matchId: string): MatchEvent[] {
  return getSportState().events.filter(
    (event) => event.matchId === matchId && !event.rejected && event.broadcast !== "REPLAY" && event.result !== "REJECTED",
  );
}

function playerInvolved(event: MatchEvent, playerId: string) {
  return event.fromPlayerId === playerId || event.toPlayerId === playerId;
}

export function playerMatchStats(matchId: string, playerId: string, calibration?: FieldCalibration | null): PlayerMatchStats {
  const events = liveEvents(matchId).filter((event) => playerInvolved(event, playerId));
  const passes = events.filter((event) => event.type === "PASS" && event.fromPlayerId === playerId);
  const completed = passes.filter((event) => event.result === "COMPLETED");
  const shots = events.filter((event) => event.type === "SHOT" && event.fromPlayerId === playerId);
  const onTarget = shots.filter((event) => event.result === "ON_TARGET" || event.result === "GOAL");
  const goals = events.filter((event) => (event.type === "GOAL" || (event.type === "SHOT" && event.result === "GOAL")) && event.fromPlayerId === playerId);
  const unsupported = ["distance", "speed", "heatmap"];
  if (!calibrationSupportsMeters(calibration)) {
    unsupported.push(refusePhysicalMetric("distance", calibration));
  }
  return {
    matchId,
    playerId,
    touches: events.filter((event) => event.type === "TOUCH" || event.type === "RECEIVE" || event.fromPlayerId === playerId).length,
    passesAttempted: passes.length,
    passesCompleted: completed.length,
    shots: shots.length,
    shotsOnTarget: onTarget.length,
    goals: goals.length,
    interceptions: events.filter((event) => event.type === "INTERCEPTION" && event.toPlayerId === playerId).length,
    recoveries: events.filter((event) => event.type === "RECOVERY" && event.fromPlayerId === playerId).length,
    turnovers: events.filter((event) => event.type === "TURNOVER" && event.fromPlayerId === playerId).length,
    tackles: events.filter((event) => event.type === "TACKLE" && event.fromPlayerId === playerId).length,
    saves: events.filter((event) => event.type === "SAVE" && event.fromPlayerId === playerId).length,
    dribbles: events.filter((event) => event.type === "DRIBBLE" && event.fromPlayerId === playerId).length,
    unsupported,
  };
}

export function teamMatchStats(matchId: string, teamId: string): TeamMatchStats {
  const events = liveEvents(matchId).filter((event) => event.teamId === teamId);
  const passes = events.filter((event) => event.type === "PASS");
  const shots = events.filter((event) => event.type === "SHOT");
  return {
    matchId,
    teamId,
    passesAttempted: passes.length,
    passesCompleted: passes.filter((event) => event.result === "COMPLETED").length,
    shots: shots.length,
    shotsOnTarget: shots.filter((event) => event.result === "ON_TARGET" || event.result === "GOAL").length,
    goals: events.filter((event) => event.type === "GOAL" || (event.type === "SHOT" && event.result === "GOAL")).length,
    recoveries: events.filter((event) => event.type === "RECOVERY").length,
    turnovers: events.filter((event) => event.type === "TURNOVER").length,
    unsupported: ["possession_share", "average_position", "passing_network", "distance"],
  };
}

export function assertStatInvariants(stats: PlayerMatchStats | TeamMatchStats) {
  if (stats.passesCompleted > stats.passesAttempted) {
    throw new Error("completed passes cannot exceed attempted passes");
  }
  if (stats.shotsOnTarget > stats.shots) {
    throw new Error("shots on target cannot exceed shots");
  }
  if ("goals" in stats && stats.goals > stats.shotsOnTarget && stats.shots > 0) {
    throw new Error("goals cannot exceed shots on target unless an exceptional scoring path is modeled");
  }
}

export function passCompletionPct(stats: PlayerMatchStats | TeamMatchStats): number | undefined {
  if (!stats.passesAttempted) return undefined;
  return stats.passesCompleted / stats.passesAttempted;
}
