import { getSportState } from "./store";
import { ballNearPlayer, type NearBall } from "./follows";
import type { CoachMark, MatchEvent, PlayerFollow, SportMoment, TargetAppearance, TargetLock } from "./types";

/** A window covering this much of the video is not a moment. It is the video. */
export const NON_SPECIFIC_COVERAGE = 0.6;
/** Share of a window the locked player must cover before the window counts as theirs. */
export const PRESENT_OVERLAP = 0.5;

export type MomentPresence = "LOCKED_PRESENT" | "POSSIBLE" | "NOT_PRESENT" | "NON_SPECIFIC";

export type GameStretch = { startSec: number; endSec: number; trackIds: string[]; coachConfirmed: boolean };
export type GameGap = { startSec: number; endSec: number; note: string };
export type PossibleEpisode = { index: number; trackId: string; startSec: number; endSec: number };

export type GameMoment = {
  momentId: string;
  label: string;
  query: string;
  startSec: number;
  endSec: number;
  presence: MomentPresence;
  reason: string;
};

export type PlayerGame = {
  matchId: string;
  playerId: string;
  videoSourceId?: string;
  durationSec?: number;
  locked: boolean;
  stretches: GameStretch[];
  gaps: GameGap[];
  possible: PossibleEpisode[];
  moments: GameMoment[];
  nonSpecificWindows: Array<{ startSec: number; endSec: number; labels: string[]; reason: string }>;
  marks: CoachMark[];
  /** Plays a person tapped for this player. */
  plays: MatchEvent[];
  /** Follows a person confirmed. */
  follows: Array<{ id: string; startSec: number; endSec: number }>;
  /** Places to check for a touch. Not counted. */
  nearBall: NearBall[];
  counts: {
    lockedSeconds: number;
    confirmedMoments: number;
    possibleMoments: number;
    byLabel: Record<string, number>;
    marks: number;
  };
  note: string;
};

function windowKey(row: { startSec: number; endSec: number }) {
  return `${Math.round(row.startSec * 2) / 2}-${Math.round(row.endSec * 2) / 2}`;
}

function overlap(a: { startSec: number; endSec: number }, b: { startSec: number; endSec: number }) {
  return Math.max(0, Math.min(a.endSec, b.endSec) - Math.max(a.startSec, b.startSec));
}

/** LOCKED, or PROVISIONAL that a coach confirmed. Rejected appearances are dropped. */
export function lockedAppearances(lock: TargetLock | undefined): TargetAppearance[] {
  return (lock?.appearances ?? []).filter(
    (row) => row.coachDecision !== "REJECTED" && (row.state === "LOCKED" || row.coachDecision === "CONFIRMED"),
  );
}

export function mergeStretches(appearances: TargetAppearance[]): GameStretch[] {
  const sorted = [...appearances].sort((a, b) => a.startSec - b.startSec);
  const out: GameStretch[] = [];
  for (const row of sorted) {
    const last = out[out.length - 1];
    const confirmed = row.state !== "LOCKED" && row.coachDecision === "CONFIRMED";
    if (last && row.startSec <= last.endSec) {
      last.endSec = Math.max(last.endSec, row.endSec);
      if (!last.trackIds.includes(row.trackId)) last.trackIds.push(row.trackId);
      last.coachConfirmed = last.coachConfirmed || confirmed;
    } else {
      out.push({ startSec: row.startSec, endSec: row.endSec, trackIds: [row.trackId], coachConfirmed: confirmed });
    }
  }
  return out;
}

/**
 * A window is not a moment when it covers most of the video, or when the same window came back for
 * several different searches. Unknown video length cannot be judged, so the window is not specific.
 */
export function specificity(
  moments: Pick<SportMoment, "id" | "label" | "startSec" | "endSec">[],
  durationSec: number | undefined,
): Map<string, { specific: boolean; reason: string }> {
  const labels = new Set(moments.map((row) => row.label));
  const labelsPerWindow = new Map<string, Set<string>>();
  for (const row of moments) {
    const key = windowKey(row);
    if (!labelsPerWindow.has(key)) labelsPerWindow.set(key, new Set());
    labelsPerWindow.get(key)!.add(row.label);
  }
  const out = new Map<string, { specific: boolean; reason: string }>();
  for (const row of moments) {
    const span = row.endSec - row.startSec;
    const sharing = labelsPerWindow.get(windowKey(row))?.size ?? 1;
    if (!durationSec || durationSec <= 0) {
      out.set(row.id, { specific: false, reason: "Video length is unknown, so this window cannot be told apart from the whole video." });
    } else if (span >= durationSec * NON_SPECIFIC_COVERAGE) {
      out.set(row.id, {
        specific: false,
        reason: `This window covers ${Math.round((span / durationSec) * 100)}% of the video. It is the video, not a moment.`,
      });
    } else if (labels.size >= 2 && sharing >= 2 && sharing >= labels.size / 2) {
      out.set(row.id, {
        specific: false,
        reason: `The same window came back for ${sharing} different searches. It does not tell these actions apart.`,
      });
    } else {
      out.set(row.id, { specific: true, reason: "Short window, distinct from the other searches." });
    }
  }
  return out;
}

export function buildPlayerGameFrom(input: {
  matchId: string;
  playerId: string;
  videoSourceId?: string;
  durationSec?: number;
  lock?: TargetLock;
  moments: SportMoment[];
  marks: CoachMark[];
  plays?: MatchEvent[];
  follows?: PlayerFollow[];
  nearBall?: NearBall[];
}): PlayerGame {
  const follows = input.follows ?? [];
  const stretches = mergeStretches([
    ...lockedAppearances(input.lock),
    ...follows.map((row): TargetAppearance => ({ trackId: row.id, startSec: row.startSec, endSec: row.endSec, state: "PROVISIONAL", coachDecision: "CONFIRMED" })),
  ]);
  const possible: PossibleEpisode[] = (input.lock?.appearances ?? [])
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.state === "PROVISIONAL" && !row.coachDecision)
    .map(({ row, index }) => ({ index, trackId: row.trackId, startSec: row.startSec, endSec: row.endSec }));

  const gaps: GameGap[] = [];
  const worthShowing = 0.5; // shorter gaps are only the space between two samples
  if (stretches.length) {
    let cursor = 0;
    for (const stretch of stretches) {
      if (stretch.startSec - cursor >= worthShowing) gaps.push({ startSec: cursor, endSec: stretch.startSec, note: "Could not confirm the player here." });
      cursor = Math.max(cursor, stretch.endSec);
    }
    if (input.durationSec && input.durationSec - cursor >= worthShowing) {
      gaps.push({ startSec: cursor, endSec: input.durationSec, note: "Could not confirm the player here." });
    }
  }

  const spec = specificity(input.moments, input.durationSec);
  const nonSpecific = new Map<string, { startSec: number; endSec: number; labels: string[]; reason: string }>();
  const moments: GameMoment[] = input.moments.map((row) => {
    const judged = spec.get(row.id)!;
    const base = { momentId: row.id, label: row.label, query: row.query, startSec: row.startSec, endSec: row.endSec };
    if (!judged.specific) {
      const key = windowKey(row);
      const group = nonSpecific.get(key) ?? { startSec: row.startSec, endSec: row.endSec, labels: [], reason: judged.reason };
      if (!group.labels.includes(row.label)) group.labels.push(row.label);
      nonSpecific.set(key, group);
      return { ...base, presence: "NON_SPECIFIC" as const, reason: judged.reason };
    }
    const span = Math.max(row.endSec - row.startSec, 1e-6);
    const lockedCover = stretches.reduce((sum, stretch) => sum + overlap(row, stretch), 0);
    const touchesLocked = stretches.some((stretch) => overlap(row, stretch) > 0 || (stretch.startSec >= row.startSec && stretch.endSec <= row.endSec));
    const touchesPossible = possible.some((episode) => overlap(row, episode) > 0);
    if (lockedCover / span >= PRESENT_OVERLAP) {
      return { ...base, presence: "LOCKED_PRESENT" as const, reason: "The locked player is on film for most of this window. This does not say what they did." };
    }
    if (touchesLocked || touchesPossible) {
      return {
        ...base,
        presence: "POSSIBLE" as const,
        reason: touchesLocked ? "The locked player is on film for only part of this window." : "Only a possible match for the player is in this window.",
      };
    }
    return { ...base, presence: "NOT_PRESENT" as const, reason: "The player was not confirmed during this window." };
  });

  const byLabel: Record<string, number> = {};
  for (const row of moments) {
    if (row.presence === "LOCKED_PRESENT") byLabel[row.label] = (byLabel[row.label] ?? 0) + 1;
  }
  const lockedSeconds = stretches.reduce((sum, row) => sum + (row.endSec - row.startSec), 0);
  const confirmedMoments = moments.filter((row) => row.presence === "LOCKED_PRESENT").length;
  const note = !input.lock && !follows.length
    ? "Tap the player once to start."
    : stretches.length
      ? confirmedMoments
        ? `${confirmedMoments} moment${confirmedMoments === 1 ? "" : "s"} with the player on film. A moment is a search window, not an action credited to the player.`
        : "No moment window is both specific and covered by the locked player."
      : "The player is not confirmed anywhere in this video.";

  return {
    matchId: input.matchId,
    playerId: input.playerId,
    videoSourceId: input.videoSourceId,
    durationSec: input.durationSec,
    locked: stretches.length > 0,
    stretches,
    gaps,
    possible,
    moments,
    nonSpecificWindows: [...nonSpecific.values()],
    marks: input.marks,
    plays: input.plays ?? [],
    follows: follows.map(({ id, startSec, endSec }) => ({ id, startSec, endSec })),
    nearBall: input.nearBall ?? [],
    counts: {
      lockedSeconds: Math.round(lockedSeconds * 10) / 10,
      confirmedMoments,
      possibleMoments: moments.filter((row) => row.presence === "POSSIBLE").length,
      byLabel,
      marks: input.marks.length,
    },
    note,
  };
}

export function buildPlayerGame(matchId: string, playerId: string): PlayerGame {
  const state = getSportState();
  const lock = (state.targetLocks ?? []).find((row) => row.matchId === matchId && row.playerId === playerId);
  const video =
    state.videoSources.find((row) => row.id === lock?.videoSourceId) ??
    state.videoSources.find((row) => row.matchId === matchId && row.storagePath && !/synthetic/i.test(row.label));
  const follows = state.follows.filter((row) => row.matchId === matchId && row.playerId === playerId && row.videoSourceId === video?.id);
  return buildPlayerGameFrom({
    follows,
    plays: state.events.filter((row) => row.matchId === matchId && !row.rejected && row.broadcast !== "REPLAY" && (row.fromPlayerId === playerId || row.toPlayerId === playerId)),
    nearBall: follows.length ? ballNearPlayer(follows, state.ballDetections, state.detections, video?.width && video.height ? video.width / video.height : undefined) : [],
    matchId,
    playerId,
    videoSourceId: video?.id,
    durationSec: video?.durationSec,
    lock,
    moments: (state.moments ?? []).filter((row) => row.matchId === matchId && (!video || row.videoSourceId === video.id)),
    marks: (state.coachMarks ?? []).filter((row) => row.matchId === matchId && row.playerId === playerId),
  });
}
