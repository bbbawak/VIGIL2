import type { EvidenceState, QualityBand } from "./types";

export type JerseyRead = {
  value?: number;
  quality: QualityBand;
};

/**
 * Quality-weighted jersey vote. A single readable 18 among several 10s is not ignored.
 * UNKNOWN reads do not count as 10.
 */
export function voteJersey(reads: JerseyRead[]): {
  jerseyNumber?: number;
  state: EvidenceState;
  quality: QualityBand;
  note: string;
} {
  const usable = reads.filter((row) => row.value !== undefined && row.quality !== "unusable");
  if (!usable.length) {
    return { state: "UNKNOWN", quality: "unusable", note: "No usable jersey reads." };
  }
  const weight = (quality: QualityBand) => (quality === "strong" ? 3 : quality === "usable" ? 2 : 1);
  const tallies = new Map<number, number>();
  for (const row of usable) {
    const value = row.value as number;
    tallies.set(value, (tallies.get(value) ?? 0) + weight(row.quality));
  }
  const ranked = [...tallies.entries()].sort((a, b) => b[1] - a[1]);
  const [best, bestScore] = ranked[0]!;
  const second = ranked[1]?.[1] ?? 0;
  if (ranked.length > 1 && bestScore - second < 2) {
    return {
      state: "UNKNOWN",
      quality: "poor",
      note: `Competing jersey reads ${ranked.map(([n, s]) => `${n}(${s})`).join(", ")}. Not majority-voted.`,
    };
  }
  if (usable.some((row) => row.value !== best && row.quality === "usable")) {
    return {
      jerseyNumber: best,
      state: "UNKNOWN",
      quality: "poor",
      note: `Best read is ${best}, but another usable read disagrees.`,
    };
  }
  return {
    jerseyNumber: best,
    state: "AGREES",
    quality: bestScore >= 4 ? "usable" : "poor",
    note: `Quality-weighted vote for ${best}.`,
  };
}
