import { randomUUID } from "crypto";
import { mutateSport } from "./store";
import type { Match, MatchTeam, VideoSource } from "./types";

function now() {
  return new Date().toISOString();
}

export function createMatch(input: {
  organizationId: string;
  name: string;
  playedOn?: string;
  competition?: string;
  venue?: string;
  teams?: MatchTeam[];
}): Match {
  const name = input.name.trim();
  if (!name) throw new Error("Match name is required");
  return mutateSport((state) => {
    if (!state.organizations.some((org) => org.id === input.organizationId)) {
      throw new Error("Organization not found");
    }
    for (const side of input.teams ?? []) {
      if (!state.teams.some((team) => team.id === side.teamId && team.organizationId === input.organizationId)) {
        throw new Error("Match team is not in this organization");
      }
    }
    const row: Match = {
      id: `match:${randomUUID()}`,
      organizationId: input.organizationId,
      name,
      sport: "SOCCER",
      playedOn: input.playedOn,
      competition: input.competition,
      venue: input.venue,
      teams: input.teams ?? [],
      videoSourceIds: [],
      createdAt: now(),
    };
    state.matches.push(row);
    return row;
  });
}

export function attachVideoSource(input: {
  matchId: string;
  label: string;
  cameraKind?: VideoSource["cameraKind"];
  storagePath?: string;
  vigilUploadId?: string;
  durationSec?: number;
  frameRate?: number;
  width?: number;
  height?: number;
}): VideoSource {
  const label = input.label.trim();
  if (!label) throw new Error("Video label is required");
  return mutateSport((state) => {
    const match = state.matches.find((row) => row.id === input.matchId);
    if (!match) throw new Error("Match not found");
    const row: VideoSource = {
      id: `vid:${randomUUID()}`,
      matchId: input.matchId,
      storagePath: input.storagePath,
      vigilUploadId: input.vigilUploadId,
      label,
      cameraKind: input.cameraKind ?? "UNKNOWN",
      captureTarget: state.captureTargets.find(target=>target.matchId===match.id),
      durationSec: input.durationSec,
      frameRate: input.frameRate,
      width: input.width,
      height: input.height,
      createdAt: now(),
    };
    state.videoSources.push(row);
    match.videoSourceIds.push(row.id);
    return row;
  });
}
