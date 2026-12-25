import { randomUUID } from "node:crypto";
import { readFileSync } from "fs";
import path from "path";
import { probeVideo, writeSyntheticPitchClip } from "./decode";
import { attachVideoSource, createMatch } from "./match";
import { seedAcademyRoster } from "./roster";
import { playerMatchStats, teamMatchStats } from "./stats";
import { getSportState, mutateSport } from "./store";
import type { PlayerMatchStats, SportState, TeamMatchStats, VideoSource } from "./types";
import { sportUploadDir } from "./uploads";

export type SportStatus = {
  SPORT_VIGIL_STATUS: string;
  PHASE_COMPLETE: number;
  PLAYER_DETECTION: string;
  BALL_DETECTION: string;
  STATISTICS: string;
};

export type SportSnapshot = {
  status: SportStatus;
  state: SportState;
  playerStats: PlayerMatchStats[];
  teamStats: TeamMatchStats[];
};

export function loadSportStatus(): SportStatus {
  const file = path.join(process.cwd(), "sport-vigil", "STATUS.json");
  const raw = JSON.parse(readFileSync(file, "utf8")) as SportStatus;
  return {
    SPORT_VIGIL_STATUS: raw.SPORT_VIGIL_STATUS,
    PHASE_COMPLETE: raw.PHASE_COMPLETE,
    PLAYER_DETECTION: raw.PLAYER_DETECTION,
    BALL_DETECTION: raw.BALL_DETECTION,
    STATISTICS: raw.STATISTICS,
  };
}

export function ensureWorkspace() {
  const state = getSportState();
  if (!state.organizations.length && (process.env.SPORT_VIGIL_PRIVATE_PILOT === "enabled" || process.env.NODE_ENV === "production")) {
    mutateSport(draft=>{if(draft.organizations.length)return;const now=new Date().toISOString();const id=`org:${randomUUID()}`;draft.organizations.push({id,name:"My soccer workspace",createdAt:now});draft.teams.push({id:`team:${randomUUID()}`,organizationId:id,name:"My team",createdAt:now});});
  } else if (!state.organizations.length) seedAcademyRoster();
  const next = getSportState();
  if (!next.matches.length && next.organizations[0] && next.teams[0]) {
    createMatch({
      organizationId: next.organizations[0].id,
      name: "Untitled match",
      teams: [{ teamId: next.teams[0].id, side: "HOME", kit: "TEAM_A" }],
    });
  }
  return getSportState();
}

export function sportSnapshot(): SportSnapshot {
  const state = ensureWorkspace();
  const playerStats: PlayerMatchStats[] = [];
  const teamStats: TeamMatchStats[] = [];
  for (const match of state.matches) {
    for (const player of state.players) {
      const stats = playerMatchStats(match.id, player.id);
      if (stats.passesAttempted || stats.shots || stats.touches || stats.turnovers || stats.interceptions) playerStats.push(stats);
    }
    for (const side of match.teams) {
      teamStats.push(teamMatchStats(match.id, side.teamId));
    }
  }
  const lean: SportState = {
    ...state,
    videoSources:state.videoSources.map(row=>({...row,storagePath:row.storagePath?"available":undefined,marengoAssetId:undefined,marengoIndexId:undefined,marengoIndexedAssetId:undefined})),
    playerPhotos:state.playerPhotos.map(row=>({...row,path:"private"})),
    reels:state.reels.map(row=>({...row,outputPath:undefined})),
    reidEmbeddings: [],
  };
  return { status: loadSportStatus(), state: lean, playerStats, teamStats };
}

export function attachSyntheticClip(matchId: string): VideoSource {
  const out = path.join(sportUploadDir(), `${matchId.replace(/[^\w.-]+/g, "_")}-synthetic-pitch.mp4`);
  const made = writeSyntheticPitchClip(out, 8);
  if (!made.ok) throw new Error(made.note);
  const probe = probeVideo(made.path);
  return attachVideoSource({
    matchId,
    label: "SYNTHETIC pitch — not a real match. Do not treat boxes or stats as soccer analytics.",
    cameraKind: "FIXED_TACTICAL",
    storagePath: made.path,
    durationSec: probe.durationSec,
    width: probe.width,
    height: probe.height,
    frameRate: probe.frameRate,
  });
}
