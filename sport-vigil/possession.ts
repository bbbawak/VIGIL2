import type { PossessionKind, QualityBand } from "./types";

export type PossessionEvidence = {
  nearestPlayerId?: string;
  proximityAgrees: boolean;
  controlDurationSec: number;
  ballVelocityChange: boolean;
  touchEvidence: boolean;
  contested: boolean;
};

/**
 * Nearest player to the ball is never sufficient for possession.
 */
export function inferPossession(input: PossessionEvidence): { kind: PossessionKind; quality: QualityBand; note: string } {
  if (input.contested && input.proximityAgrees) {
    return { kind: "CONTESTED", quality: "poor", note: "More than one player is near the ball. Contested, not assigned." };
  }
  if (input.touchEvidence && input.proximityAgrees && input.controlDurationSec >= 0.2) {
    return {
      kind: "PLAYER_CONTROL",
      quality: input.ballVelocityChange ? "usable" : "poor",
      note: "Proximity plus touch/control duration. Still not a completed event.",
    };
  }
  if (input.proximityAgrees && input.ballVelocityChange && input.controlDurationSec >= 0.4) {
    return {
      kind: "TEAM_CONTROL",
      quality: "poor",
      note: "Ball behavior changed near a player without a recorded touch. Team-level only.",
    };
  }
  if (input.nearestPlayerId && !input.touchEvidence && !input.ballVelocityChange) {
    return {
      kind: "UNKNOWN",
      quality: "unusable",
      note: "Nearest player is not possession.",
    };
  }
  if (!input.proximityAgrees && !input.touchEvidence) {
    return { kind: "LOOSE_BALL", quality: "poor", note: "No supportable controller." };
  }
  return { kind: "UNKNOWN", quality: "unusable", note: "Possession remains UNKNOWN." };
}
