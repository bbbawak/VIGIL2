import type { EvidenceState, IdentityHypothesis, IdentityLevel, IdentitySignal, QualityBand } from "./types";

export type FuseIdentityInput = {
  playerId?: string;
  jerseyNumber?: number;
  signals: IdentitySignal[];
};

function usable(signal: IdentitySignal) {
  return signal.quality !== "unusable" && signal.state !== "NOT_COMPARABLE";
}

/**
 * Multi-signal player hypothesis. No single origin may confirm a player.
 * Marengo Entity Search is a candidate window, never identity authority.
 * Coach link is the only path to COACH_LINKED.
 */
export function fuseIdentity(input: FuseIdentityInput): IdentityHypothesis {
  const signals = input.signals;
  const usableSignals = signals.filter(usable);
  const disagrees = usableSignals.filter((row) => row.state === "DISAGREES");
  const agrees = usableSignals.filter((row) => row.state === "AGREES");
  const coach = agrees.filter((row) => row.origin === "COACH");
  const marengo = usableSignals.filter((row) => row.origin === "MARENGO_ENTITY");
  const jersey = usableSignals.filter((row) => row.origin === "JERSEY_OCR");
  const kit = usableSignals.filter((row) => row.origin === "KIT");
  const reid = usableSignals.filter((row) => row.origin === "REID" || row.origin === "REFERENCE_IMAGE");
  const track = usableSignals.filter((row) => row.origin === "TRACK");

  if (disagrees.length) {
    return {
      level: "UNKNOWN_PLAYER",
      signals,
      note: "A disagreeing identity signal blocks naming a player. UNKNOWN is safer than a wrong jersey.",
    };
  }

  if (coach.length && input.playerId) {
    return {
      level: "COACH_LINKED",
      playerId: input.playerId,
      jerseyNumber: input.jerseyNumber,
      signals,
      note: "Coach linked this appearance inside one team/match context. That is a roster hypothesis, not real-world legal identity.",
    };
  }

  const jerseyAgrees = jersey.some((row) => row.state === "AGREES");
  const kitAgrees = kit.some((row) => row.state === "AGREES");
  const appearanceAgrees = reid.some((row) => row.state === "AGREES");
  const marengoAgrees = marengo.some((row) => row.state === "AGREES");
  const independent = [jerseyAgrees, appearanceAgrees, marengoAgrees].filter(Boolean).length;

  if (jerseyAgrees && kitAgrees && independent >= 2 && input.playerId) {
    return {
      level: "STRONG_CANDIDATE",
      playerId: input.playerId,
      jerseyNumber: input.jerseyNumber,
      signals,
      note: "Multiple independent signals agree. Still not confirmed identity. Tracker fragmentation can still be the wrong body.",
    };
  }

  if ((jerseyAgrees || appearanceAgrees || marengoAgrees || track.some((row) => row.state === "AGREES")) && (input.playerId || input.jerseyNumber)) {
    return {
      level: "CANDIDATE",
      playerId: input.playerId,
      jerseyNumber: input.jerseyNumber,
      signals,
      note: "One or more candidate signals. Not enough to treat the track as that player for statistics.",
    };
  }

  if (marengo.length && independent < 2) {
    return {
      level: "CANDIDATE",
      playerId: input.playerId,
      jerseyNumber: input.jerseyNumber,
      signals,
      note: "Marengo Entity Search is a candidate window only. It is not frame-by-frame identity and cannot author a player stat.",
    };
  }

  return {
    level: "UNKNOWN_PLAYER",
    signals,
    note: "No supportable player naming. Prefer UNKNOWN_PLAYER over a guessed jersey.",
  };
}

export function identityMayAuthorStat(level: IdentityLevel): boolean {
  return level === "COACH_LINKED" || level === "STRONG_CANDIDATE";
}

export function marengoSignal(input: {
  state: EvidenceState;
  quality: QualityBand;
  entityId?: string;
  startSec?: number;
  endSec?: number;
}): IdentitySignal {
  return {
    origin: "MARENGO_ENTITY",
    state: input.state,
    quality: input.quality,
    note: "Marengo Entity Search window. Candidate retrieval, not a track or identity verdict.",
    marengoEntityId: input.entityId,
    window: input.startSec !== undefined && input.endSec !== undefined ? { startSec: input.startSec, endSec: input.endSec } : undefined,
  };
}
