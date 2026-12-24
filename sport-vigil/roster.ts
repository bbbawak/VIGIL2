import { randomUUID } from "crypto";
import { mutateSport } from "./store";
import type { Coach, Organization, PitchPosition, Player, PlayerReferencePhoto, RosterEntry, Team } from "./types";

function now() {
  return new Date().toISOString();
}

export function createOrganization(name: string): Organization {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Organization name is required");
  return mutateSport((state) => {
    const row: Organization = { id: `org:${randomUUID()}`, name: trimmed, createdAt: now() };
    state.organizations.push(row);
    return row;
  });
}

export function createTeam(organizationId: string, name: string): Team {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Team name is required");
  return mutateSport((state) => {
    if (!state.organizations.some((org) => org.id === organizationId)) {
      throw new Error("Organization not found");
    }
    const row: Team = { id: `team:${randomUUID()}`, organizationId, name: trimmed, createdAt: now() };
    state.teams.push(row);
    return row;
  });
}

export function createCoach(input: {
  organizationId: string;
  teamId?: string;
  name: string;
  role?: Coach["role"];
}): Coach {
  const name = input.name.trim();
  if (!name) throw new Error("Coach name is required");
  return mutateSport((state) => {
    if (!state.organizations.some((org) => org.id === input.organizationId)) {
      throw new Error("Organization not found");
    }
    if (input.teamId && !state.teams.some((team) => team.id === input.teamId)) {
      throw new Error("Team not found");
    }
    const row: Coach = {
      id: `coach:${randomUUID()}`,
      organizationId: input.organizationId,
      teamId: input.teamId,
      name,
      role: input.role ?? "HEAD_COACH",
      createdAt: now(),
    };
    state.coaches.push(row);
    return row;
  });
}

export function createPlayer(input: {
  organizationId: string;
  displayName: string;
  jerseyNumber?: number;
  primaryPosition?: PitchPosition;
  secondaryPositions?: PitchPosition[];
  heightCm?: number;
  notes?: string;
}): Player {
  const displayName = input.displayName.trim();
  if (!displayName) throw new Error("Player name is required");
  if (input.jerseyNumber !== undefined && (!Number.isInteger(input.jerseyNumber) || input.jerseyNumber < 0)) {
    throw new Error("Jersey number must be a non-negative integer when supplied");
  }
  return mutateSport((state) => {
    if (!state.organizations.some((org) => org.id === input.organizationId)) {
      throw new Error("Organization not found");
    }
    const row: Player = {
      id: `player:${randomUUID()}`,
      organizationId: input.organizationId,
      displayName,
      jerseyNumber: input.jerseyNumber,
      primaryPosition: input.primaryPosition ?? "UNKNOWN",
      secondaryPositions: input.secondaryPositions ?? [],
      heightCm: input.heightCm,
      active: true,
      notes: input.notes,
      createdAt: now(),
    };
    state.players.push(row);
    return row;
  });
}

export function addRosterEntry(input: {
  teamId: string;
  playerId: string;
  jerseyNumber?: number;
  position?: PitchPosition;
}): RosterEntry {
  return mutateSport((state) => {
    const team = state.teams.find((row) => row.id === input.teamId);
    const player = state.players.find((row) => row.id === input.playerId);
    if (!team || !player) throw new Error("Team or player not found");
    if (player.organizationId !== team.organizationId) throw new Error("Player is not in this organization");
    const jersey = input.jerseyNumber ?? player.jerseyNumber;
    if (jersey !== undefined) {
      const clash = state.rosters.find(
        (row) => row.teamId === input.teamId && row.active && row.jerseyNumber === jersey && row.playerId !== input.playerId,
      );
      if (clash) throw new Error(`Jersey ${jersey} is already assigned on this team`);
    }
    const existing = state.rosters.find((row) => row.teamId === input.teamId && row.playerId === input.playerId);
    if (existing) {
      existing.jerseyNumber = jersey;
      existing.position = input.position ?? player.primaryPosition;
      existing.active = true;
      return existing;
    }
    const row: RosterEntry = {
      id: `roster:${randomUUID()}`,
      teamId: input.teamId,
      playerId: input.playerId,
      jerseyNumber: jersey,
      position: input.position ?? player.primaryPosition,
      active: true,
    };
    state.rosters.push(row);
    return row;
  });
}

export function addPlayerReferencePhoto(input: {
  playerId: string;
  path: string;
  view?: PlayerReferencePhoto["view"];
}): PlayerReferencePhoto {
  const file = input.path.trim();
  if (!file) throw new Error("Reference photo path is required");
  return mutateSport((state) => {
    if (!state.players.some((row) => row.id === input.playerId)) throw new Error("Player not found");
    const row: PlayerReferencePhoto = {
      id: `pref:${randomUUID()}`,
      playerId: input.playerId,
      path: file,
      view: input.view ?? "unknown",
      createdAt: now(),
    };
    state.playerPhotos.push(row);
    return row;
  });
}

export type SeedPlayer = {
  jersey: number;
  name: string;
  position: PitchPosition;
};

/** Test-instance academy roster from the product brief. Not architecture. */
export const ACADEMY_U17_SEED: SeedPlayer[] = [
  { jersey: 1, name: "James Cole", position: "GK" },
  { jersey: 2, name: "David Mensah", position: "RB" },
  { jersey: 4, name: "Michael Brown", position: "CB" },
  { jersey: 5, name: "Chris Jones", position: "CB" },
  { jersey: 6, name: "Daniel Smith", position: "DM" },
  { jersey: 7, name: "Alex Johnson", position: "RW" },
  { jersey: 8, name: "Samuel Lee", position: "CM" },
  { jersey: 9, name: "Marcus Williams", position: "ST" },
  { jersey: 10, name: "Jordan Davis", position: "AM" },
  { jersey: 11, name: "Ethan Miller", position: "LW" },
];

export function seedAcademyRoster() {
  const organization = createOrganization("Atlanta United Academy");
  const team = createTeam(organization.id, "Atlanta United Academy U17");
  const coach = createCoach({ organizationId: organization.id, teamId: team.id, name: "John Smith" });
  const players = ACADEMY_U17_SEED.map((row) => {
    const player = createPlayer({
      organizationId: organization.id,
      displayName: row.name,
      jerseyNumber: row.jersey,
      primaryPosition: row.position,
    });
    addRosterEntry({ teamId: team.id, playerId: player.id, jerseyNumber: row.jersey, position: row.position });
    return player;
  });
  return { organization, team, coach, players };
}
