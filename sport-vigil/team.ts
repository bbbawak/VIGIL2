import type { KitSide, RoleOnPitch } from "./types";

export type KitSample = {
  trackId: string;
  tSec: number;
  rgb: [number, number, number];
  role?: RoleOnPitch;
};

export type KitAssignment = {
  trackId: string;
  kit: KitSide;
  frames: number;
  note: string;
};

const DEFAULT_MIN_FRAMES = 3;
const SAME_TEAM_MAX = 48;
const SPLIT_MIN = 90;

function rgbDistance(a: [number, number, number], b: [number, number, number]) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function meanRgb(rows: KitSample[]): [number, number, number] {
  const sum = rows.reduce(
    (acc, row) => [acc[0] + row.rgb[0], acc[1] + row.rgb[1], acc[2] + row.rgb[2]] as [number, number, number],
    [0, 0, 0] as [number, number, number],
  );
  return [sum[0] / rows.length, sum[1] / rows.length, sum[2] / rows.length];
}

/**
 * Team color is a multi-frame hypothesis.
 * One frame is UNKNOWN. A goalkeeper whose kit matches an opponent is not assigned to that team.
 */
export function classifyKits(
  samples: KitSample[],
  options?: { minFrames?: number },
): KitAssignment[] {
  const minFrames = options?.minFrames ?? DEFAULT_MIN_FRAMES;
  const groups = new Map<string, KitSample[]>();
  for (const sample of samples) {
    const list = groups.get(sample.trackId) ?? [];
    list.push(sample);
    groups.set(sample.trackId, list);
  }

  const prepared = [...groups.entries()].map(([trackId, rows]) => {
    const role = dominantRole(rows);
    return { trackId, rows, frames: rows.length, role, color: meanRgb(rows) };
  });

  const outfield = prepared.filter((row) => row.frames >= minFrames && row.role !== "GOALKEEPER" && row.role !== "REFEREE");
  let seedA: (typeof prepared)[number] | undefined;
  let seedB: (typeof prepared)[number] | undefined;
  let best = 0;
  for (let i = 0; i < outfield.length; i++) {
    for (let j = i + 1; j < outfield.length; j++) {
      const distance = rgbDistance(outfield[i]!.color, outfield[j]!.color);
      if (distance > best) {
        best = distance;
        seedA = outfield[i];
        seedB = outfield[j];
      }
    }
  }
  const separable = Boolean(seedA && seedB && best >= SPLIT_MIN);
  if (separable && seedA && seedB && seedB.frames > seedA.frames) {
    [seedA, seedB] = [seedB, seedA];
  }

  return prepared
    .sort((a, b) => a.trackId.localeCompare(b.trackId))
    .map((row) => {
      if (row.frames < minFrames) {
        return {
          trackId: row.trackId,
          kit: "UNKNOWN" as const,
          frames: row.frames,
          note: "Too few frames. A single kit sample is not a team.",
        };
      }
      if (row.role === "GOALKEEPER") {
        return {
          trackId: row.trackId,
          kit: "UNKNOWN" as const,
          frames: row.frames,
          note: "Goalkeeper kit can match the opponent. Color does not assign the team.",
        };
      }
      if (!separable || !seedA || !seedB) {
        return {
          trackId: row.trackId,
          kit: "UNKNOWN" as const,
          frames: row.frames,
          note: "Kits are not separable across frames.",
        };
      }
      const distA = rgbDistance(row.color, seedA.color);
      const distB = rgbDistance(row.color, seedB.color);
      if (row.role === "REFEREE") {
        if (Math.min(distA, distB) >= SPLIT_MIN) {
          return {
            trackId: row.trackId,
            kit: "REFEREE" as const,
            frames: row.frames,
            note: "Referee role and a kit color distinct from both teams.",
          };
        }
        return {
          trackId: row.trackId,
          kit: "UNKNOWN" as const,
          frames: row.frames,
          note: "Referee kit is not separable from a team.",
        };
      }
      if (distA <= SAME_TEAM_MAX && distB > SAME_TEAM_MAX) {
        return { trackId: row.trackId, kit: "TEAM_A" as const, frames: row.frames, note: "Multi-frame kit agrees with team A." };
      }
      if (distB <= SAME_TEAM_MAX && distA > SAME_TEAM_MAX) {
        return { trackId: row.trackId, kit: "TEAM_B" as const, frames: row.frames, note: "Multi-frame kit agrees with team B." };
      }
      return {
        trackId: row.trackId,
        kit: "UNKNOWN" as const,
        frames: row.frames,
        note: "Kit color competes between teams or matches neither.",
      };
    });
}

function dominantRole(rows: KitSample[]): RoleOnPitch {
  const counts = new Map<RoleOnPitch, number>();
  for (const row of rows) {
    const role = row.role ?? "PLAYER";
    counts.set(role, (counts.get(role) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "PLAYER";
}
