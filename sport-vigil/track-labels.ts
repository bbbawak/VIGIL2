/**
 * Display labels for tracker output in one video: P1, P2, … in order of first appearance.
 * A label names an observation track, never a player. A label is never reassigned to a different track,
 * and a new track after a break always gets its own label, even if it turns out to be the same player.
 */
export type LabeledRow = { trackId?: string; tSec: number };

function trackNumber(trackId: string) {
  const match = /(\d+)$/.exec(trackId);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

export function trackLabels(rows: LabeledRow[]): Map<string, string> {
  const first = new Map<string, number>();
  for (const row of rows) {
    if (!row.trackId) continue;
    const seen = first.get(row.trackId);
    if (seen === undefined || row.tSec < seen) first.set(row.trackId, row.tSec);
  }
  const ordered = [...first.entries()].sort(
    (a, b) => a[1] - b[1] || trackNumber(a[0]) - trackNumber(b[0]) || a[0].localeCompare(b[0]),
  );
  return new Map(ordered.map(([trackId], index) => [trackId, `P${index + 1}`]));
}

/** "P23", "p 23", "player 23" → "P23". Anything else is not a track label. */
export function normalizeLabel(text: string): string | undefined {
  const match = /^\s*(?:p|player)\s*#?\s*(\d{1,4})\s*$/i.exec(text);
  return match ? `P${Number(match[1])}` : undefined;
}

export function trackForLabel(labels: Map<string, string>, label: string): string | undefined {
  const wanted = normalizeLabel(label);
  if (!wanted) return undefined;
  for (const [trackId, shown] of labels) if (shown === wanted) return trackId;
  return undefined;
}

type ClaimAppearance = {
  trackId: string;
  startSec: number;
  endSec: number;
  state: "LOCKED" | "PROVISIONAL" | "LOST";
  coachDecision?: "CONFIRMED" | "REJECTED";
  anchor?: true;
};
type ClaimLock = { id: string; matchId: string; playerId: string; appearances: ClaimAppearance[] };

/**
 * What each track means for each player. VERIFIED = a person identified it, a locked recovery, or a coach
 * confirmation. POSSIBLE = an undecided provisional match. NOT_THEM = a coach rejected it.
 */
export type TrackClaim = {
  lockId: string;
  playerId: string;
  trackId: string;
  index: number;
  startSec: number;
  endSec: number;
  claim: "VERIFIED" | "POSSIBLE" | "NOT_THEM";
  identifiedByPerson: boolean;
};

export function trackClaims(locks: ClaimLock[], matchId: string): TrackClaim[] {
  const claims: TrackClaim[] = [];
  for (const lock of locks) {
    if (lock.matchId !== matchId) continue;
    lock.appearances.forEach((row, index) => {
      if (row.state === "LOST") return;
      const claim =
        row.coachDecision === "REJECTED"
          ? "NOT_THEM"
          : row.state === "LOCKED" || row.coachDecision === "CONFIRMED"
            ? "VERIFIED"
            : "POSSIBLE";
      claims.push({
        lockId: lock.id,
        playerId: lock.playerId,
        trackId: row.trackId,
        index,
        startSec: row.startSec,
        endSec: row.endSec,
        claim,
        identifiedByPerson: index === 0 || row.anchor === true,
      });
    });
  }
  return claims.sort((a, b) => a.startSec - b.startSec);
}

/** trackId → playerId for VERIFIED claims only. A possible match never labels a box with a name. */
export function trackOwners(claims: TrackClaim[]): Map<string, string> {
  return new Map(claims.filter((row) => row.claim === "VERIFIED").map((row) => [row.trackId, row.playerId]));
}

/** The sampled time with the most person boxes: a good frame to identify a team from. */
export function busiestFrame(rows: LabeledRow[]): number | undefined {
  const counts = new Map<number, number>();
  for (const row of rows) if (row.trackId) counts.set(row.tSec, (counts.get(row.tSec) ?? 0) + 1);
  let best: number | undefined;
  let most = 0;
  for (const [tSec, count] of counts) {
    if (count > most) {
      most = count;
      best = tSec;
    }
  }
  return best;
}

/** The largest box of a track: the clearest frame to show a person before naming them. */
export function clearestDetection<T extends { trackId?: string; bbox: [number, number, number, number] }>(
  rows: T[],
  trackId: string,
): T | undefined {
  let best: T | undefined;
  let area = -1;
  for (const row of rows) {
    if (row.trackId !== trackId) continue;
    const size = (row.bbox[2] - row.bbox[0]) * (row.bbox[3] - row.bbox[1]);
    if (size > area) {
      area = size;
      best = row;
    }
  }
  return best;
}
