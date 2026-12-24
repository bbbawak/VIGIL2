import { randomUUID } from "crypto";
import { mutateSport } from "./store";
import type { ParentKeep } from "./types";

export const PARENT_KEEP_NOTE =
  "A parent kept this clip because they saw this roster player in it. It is not a goal, assist, touch, or proof of who played the ball.";

export function keepClipForPlayer(input: { momentId: string; playerId: string }): ParentKeep {
  return mutateSport((state) => {
    const moment = (state.moments ?? []).find((row) => row.id === input.momentId);
    if (!moment) throw new Error("That clip is not a candidate moment.");
    const match = state.matches.find((row) => row.id === moment.matchId);
    if (!match) throw new Error("That match is not in this workspace.");
    const teamIds = new Set(match.teams.map((side) => side.teamId));
    const onRoster = state.rosters.some((row) => row.active && row.playerId === input.playerId && teamIds.has(row.teamId));
    if (!onRoster) throw new Error("That player is not on this match roster.");
    if (!state.parentKeeps) state.parentKeeps = [];
    const existing = state.parentKeeps.find((row) => row.momentId === moment.id && row.playerId === input.playerId);
    if (existing) return existing;
    const keep: ParentKeep = {
      id: `keep:${randomUUID()}`,
      matchId: moment.matchId,
      momentId: moment.id,
      playerId: input.playerId,
      videoSourceId: moment.videoSourceId,
      startSec: moment.startSec,
      endSec: moment.endSec,
      label: moment.label,
      keptAt: new Date().toISOString(),
      note: PARENT_KEEP_NOTE,
    };
    state.parentKeeps.push(keep);
    return keep;
  });
}

export function releaseParentKeep(keepId: string): void {
  mutateSport((state) => {
    const keeps = state.parentKeeps ?? [];
    const next = keeps.filter((row) => row.id !== keepId);
    if (next.length === keeps.length) throw new Error("That clip was not kept.");
    state.parentKeeps = next;
  });
}
