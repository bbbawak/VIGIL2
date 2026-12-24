import { randomUUID } from "crypto";
import { mutateSport } from "./store";
import type {
  EvidenceState,
  QualityBand,
  SportState,
  TargetAppearance,
  TargetCandidateView,
  TargetLock,
  TargetLockState,
} from "./types";

/** A person cannot outrun this between two observations. Not a video-specific threshold. */
export const MAX_PLAUSIBLE_SPEED_M_S = 12;
/** Same gap the IoU tracker uses before it opens a new fragment. */
export const SAME_TRACK_MAX_GAP_SEC = 0.75;

export type GradedSignal = {
  state: EvidenceState;
  quality: QualityBand;
};

export type TargetSignals = {
  kit: GradedSignal;
  jersey: GradedSignal;
  reid: GradedSignal;
  trajectory: GradedSignal;
  field: GradedSignal;
  marengo: GradedSignal;
  reference: GradedSignal;
};

export type TargetCandidateInput = {
  id: string;
  trackId: string;
  detectionIds?: string[];
  startSec: number;
  endSec: number;
  signals: TargetSignals;
};

const INDEPENDENT: Array<keyof TargetSignals> = ["jersey", "reid", "marengo", "reference"];
const VETO: Array<keyof TargetSignals> = ["kit", "jersey", "trajectory", "field"];

function vetoes(signal: GradedSignal): boolean {
  return signal.state === "DISAGREES" && (signal.quality === "strong" || signal.quality === "usable");
}

/** Poor agreement is not a lock vote. Unreadable and missing signals contribute nothing. */
function positiveRank(signal: GradedSignal): number {
  if (signal.state !== "AGREES") return 0;
  if (signal.quality === "strong") return 2;
  if (signal.quality === "usable") return 1;
  return 0;
}

export function movementSignal(input: {
  gapSec: number;
  distanceM?: number;
  metersSupported: boolean;
  cutBetween: boolean;
}): EvidenceState {
  if (input.cutBetween) return "NOT_COMPARABLE";
  if (!input.metersSupported || input.distanceM === undefined || !Number.isFinite(input.distanceM) || input.gapSec <= 0) {
    return "NOT_COMPARABLE";
  }
  return input.distanceM <= MAX_PLAUSIBLE_SPEED_M_S * input.gapSec ? "AGREES" : "DISAGREES";
}

export function sameTrackContinues(input: { sameTrackId: boolean; gapSec: number; cutBetween: boolean }): boolean {
  if (!input.sameTrackId || input.cutBetween) return false;
  return input.gapSec >= 0 && input.gapSec <= SAME_TRACK_MAX_GAP_SEC;
}

function score(signals: TargetSignals) {
  const ranks = INDEPENDENT.map((key) => positiveRank(signals[key]));
  const weakCount = INDEPENDENT.filter((key) => signals[key].state === "AGREES" && signals[key].quality === "poor").length;
  return {
    rankSum: ranks.reduce((sum, rank) => sum + rank, 0),
    strongCount: ranks.filter((rank) => rank === 2).length,
    supportCount: ranks.filter((rank) => rank >= 1).length,
    weakCount,
  };
}

function eliminated(signals: TargetSignals): boolean {
  return VETO.some((key) => vetoes(signals[key]));
}

/**
 * LOCKED requires strong evidence on one candidate and no competing plausible body.
 * Two weak agreements do not lock. A clear contradiction vetoes a similar appearance.
 * A second plausible candidate blocks the lock. Nobody inherits the name.
 */
export function recoverTarget(candidates: TargetCandidateInput[]): {
  state: TargetLockState;
  chosenId?: string;
  updateProfile: boolean;
  candidates: TargetCandidateView[];
  note: string;
} {
  const viewed: Array<TargetCandidateView & { rankSum: number; strongCount: number; weakCount: number; supportCount: number }> = candidates.map((row) => {
    const scored = score(row.signals);
    const out = eliminated(row.signals);
    return {
      id: row.id,
      trackId: row.trackId,
      eliminated: out,
      plausible: !out,
      independentAgrees: scored.supportCount,
      supportCount: scored.supportCount,
      rankSum: scored.rankSum,
      strongCount: scored.strongCount,
      weakCount: scored.weakCount,
    };
  });
  const contenders = viewed
    .filter((row) => row.plausible)
    .sort((a, b) => b.rankSum - a.rankSum || b.strongCount - a.strongCount);
  const top = contenders[0];
  const second = contenders[1];
  if (!top || (top.rankSum === 0 && top.weakCount === 0)) {
    return {
      state: "LOST",
      updateProfile: false,
      candidates: viewed,
      note: "No defensible continuation. The target stays unassigned. The nearest player was not chosen.",
    };
  }
  const separated = !second || (top.strongCount >= second.strongCount + 1 && top.rankSum >= second.rankSum + 2);
  const exclusive = !second;
  const strongEnough = top.strongCount >= 1 && top.supportCount >= 2;
  if (exclusive && strongEnough && separated) {
    return {
      state: "LOCKED",
      chosenId: top.id,
      updateProfile: true,
      candidates: viewed,
      note: "One candidate has strong independent evidence and no competing body. The profile may take this observation.",
    };
  }
  if ((separated && top.strongCount >= 1) || (exclusive && (top.weakCount > 0 || top.supportCount > 0))) {
    return {
      state: "PROVISIONAL",
      chosenId: top.id,
      updateProfile: false,
      candidates: viewed,
      note: "A candidate is ahead, but it is not separated enough, or the evidence is not strong enough, to lock. The profile stays unchanged.",
    };
  }
  return {
    state: "LOST",
    updateProfile: false,
    candidates: viewed,
    note: "Candidates remain plausible together. None of them inherits the player.",
  };
}

/** A track belongs to the player whose lock holds it as LOCKED or coach-CONFIRMED. One track, one player. */
export function trackOwner(state: SportState, matchId: string, trackId: string, exceptPlayerId?: string): string | undefined {
  for (const lock of state.targetLocks ?? []) {
    if (lock.matchId !== matchId || lock.playerId === exceptPlayerId) continue;
    const owns = lock.appearances.some(
      (row) => row.trackId === trackId && row.coachDecision !== "REJECTED" && (row.state === "LOCKED" || row.coachDecision === "CONFIRMED"),
    );
    if (owns) return lock.playerId;
  }
  return undefined;
}

/** When a track is claimed, other players' undecided possible episodes on it are withdrawn. */
export function withdrawPossibleClaims(state: SportState, matchId: string, trackId: string, keepPlayerId: string) {
  for (const lock of state.targetLocks ?? []) {
    if (lock.matchId !== matchId || lock.playerId === keepPlayerId) continue;
    lock.appearances = lock.appearances.filter(
      (row, index) => index === 0 || !(row.trackId === trackId && row.state === "PROVISIONAL" && !row.coachDecision),
    );
  }
}

export function lockTargetFromCoach(input: {
  matchId: string;
  playerId: string;
  videoSourceId: string;
  trackId: string;
  detectionId: string;
  tSec: number;
  /** "add" keeps the player's other identified tracks; "replace" (default) starts over from this tap. */
  mode?: "replace" | "add";
}): TargetLock {
  const trackId = input.trackId.trim();
  if (!trackId) throw new Error("That box has no track. A detection is not a player.");
  return mutateSport((state) => {
    const match = state.matches.find((row) => row.id === input.matchId);
    if (!match) throw new Error("That match is not in this workspace.");
    const teamIds = new Set(match.teams.map((side) => side.teamId));
    const roster = state.rosters.find((row) => row.active && row.playerId === input.playerId && teamIds.has(row.teamId));
    if (!roster) throw new Error("That player is not on this match roster.");
    const detection = state.detections.find((row) => row.id === input.detectionId && row.matchId === input.matchId && row.videoSourceId === input.videoSourceId);
    if (!detection || detection.trackId !== trackId) throw new Error("Lock the box you clicked. A different track was not substituted.");
    if (detection.role === "REFEREE") throw new Error("A referee cannot be identified as a roster player.");
    const owner = trackOwner(state, input.matchId, trackId, input.playerId);
    if (owner) {
      const name = state.players.find((row) => row.id === owner)?.displayName ?? "another player";
      throw new Error(`That box is already identified as ${name}. One track belongs to one player.`);
    }
    withdrawPossibleClaims(state, input.matchId, trackId, input.playerId);
    const span = state.detections.filter((row) => row.matchId === input.matchId && row.videoSourceId === input.videoSourceId && row.trackId === trackId);
    const startSec = Math.min(...span.map((row) => row.tSec));
    const endSec = Math.max(...span.map((row) => row.tSec));
    if (!state.targetLocks) state.targetLocks = [];
    const existing = state.targetLocks.find((row) => row.matchId === input.matchId && row.playerId === input.playerId);
    if (existing && input.mode === "add") {
      const name = state.players.find((row) => row.id === input.playerId)?.displayName ?? "This player";
      const verified = (row: TargetAppearance) =>
        row.coachDecision !== "REJECTED" && (row.state === "LOCKED" || row.coachDecision === "CONFIRMED");
      if (existing.appearances.some((row) => row.trackId === trackId && verified(row))) return existing;
      const clash = existing.appearances.find(
        (row) => row.trackId !== trackId && verified(row) && row.startSec <= endSec && startSec <= row.endSec,
      );
      if (clash) {
        throw new Error(
          `${name} is already identified on another box from ${clash.startSec.toFixed(1)}s to ${clash.endSec.toFixed(1)}s. One player is one body at a time.`,
        );
      }
      existing.appearances = existing.appearances.filter((row) => row.trackId !== trackId);
      existing.reviewHints=[];
      existing.appearances.push({ trackId, startSec, endSec, state: "LOCKED", anchor: true });
      if (!existing.memoryDetectionIds.includes(input.detectionId)) existing.memoryDetectionIds.push(input.detectionId);
      existing.note = `Coach identified another track as ${name}. Search again to look for more.`;
      return existing;
    }
    const lock: TargetLock = {
      id: existing?.id ?? `lock:${randomUUID()}`,
      matchId: input.matchId,
      playerId: input.playerId,
      jerseyNumber: roster.jerseyNumber,
      videoSourceId: input.videoSourceId,
      state: "LOCKED",
      appearances: [{ trackId, startSec, endSec, state: "LOCKED", anchor: true }],
      candidates: [],
      reviewHints: [],
      memoryDetectionIds: [input.detectionId],
      note: "Coach locked this track. A later track is not this player until recovery agrees. A tie stays unknown.",
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    if (existing) Object.assign(existing, lock);
    else state.targetLocks.push(lock);
    return existing ?? lock;
  });
}

/** The first appearance is the original tap, including on locks stored before `anchor` existed. */
export function isAnchor(row: TargetAppearance, index: number) {
  return index === 0 || row.anchor === true;
}

/**
 * Undo an identification. Machine episodes found from the old evidence are dropped too; coach decisions on
 * other tracks stay. With no identified track left, the player's follow is removed.
 */
export function removeTrackIdentity(lockId: string, trackId: string): TargetLock | undefined {
  return mutateSport((state) => {
    const lock = (state.targetLocks ?? []).find((row) => row.id === lockId);
    if (!lock) throw new Error("That follow lock does not exist.");
    if (!lock.appearances.some((row, index) => row.trackId === trackId && isAnchor(row, index))) {
      throw new Error("Only a track a person identified can be removed here.");
    }
    const removedDetections = new Set(
      state.detections.filter((row) => row.matchId === lock.matchId && row.trackId === trackId).map((row) => row.id),
    );
    const anchors = lock.appearances.filter((row, index) => isAnchor(row, index) && row.trackId !== trackId);
    if (!anchors.length) {
      state.targetLocks = state.targetLocks.filter((row) => row.id !== lockId);
      return undefined;
    }
    const decided = lock.appearances.filter((row, index) => !isAnchor(row, index) && row.trackId !== trackId && row.coachDecision);
    lock.appearances = [...anchors, ...decided];
    const anchorDetections = new Set(
      state.detections.filter((row) => row.matchId === lock.matchId && anchors.some((a) => a.trackId === row.trackId)).map((row) => row.id),
    );
    lock.memoryDetectionIds = lock.memoryDetectionIds.filter((id) => !removedDetections.has(id) && anchorDetections.has(id));
    if (!lock.memoryDetectionIds.length) lock.memoryDetectionIds = [...anchorDetections].slice(0, 1);
    lock.candidates = [];
    lock.reviewHints = [];
    lock.state = "LOCKED";
    lock.note = "Identification removed. Search again to rebuild this player's game from the remaining identified tracks.";
    return lock;
  });
}

export function applyTargetRecovery(
  lockId: string,
  candidates: TargetCandidateInput[],
  gap?: TargetLock["appearances"][number]["gap"],
): TargetLock {
  const decision = recoverTarget(candidates);
  return mutateSport((state) => {
    const lock = (state.targetLocks ?? []).find((row) => row.id === lockId);
    if (!lock) throw new Error("That follow lock does not exist.");
    lock.candidates = decision.candidates;
    lock.state = decision.state;
    lock.note = decision.note;
    const chosen = candidates.find((row) => row.id === decision.chosenId);
    if (chosen && (decision.state === "LOCKED" || decision.state === "PROVISIONAL")) {
      lock.appearances.push({
        trackId: chosen.trackId,
        startSec: chosen.startSec,
        endSec: chosen.endSec,
        state: decision.state,
        gap,
      });
    }
    if (decision.updateProfile && chosen?.detectionIds?.length) {
      const known = new Set(lock.memoryDetectionIds);
      for (const id of chosen.detectionIds) {
        if (!known.has(id)) lock.memoryDetectionIds.push(id);
      }
    }
    return lock;
  });
}
