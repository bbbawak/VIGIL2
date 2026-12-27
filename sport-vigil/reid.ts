import type { EvidenceState, QualityBand } from "./types";

/**
 * Cosine similarity of appearance embeddings.
 * A high score can support an appearance signal. It cannot name a player.
 * A low score does not DISAGREE: pose, occlusion, and blur move the same person.
 */
export function cosineSimilarity(left: number[], right: number[]): number | undefined {
  if (left.length < 2 || left.length !== right.length || [...left, ...right].some((x) => !Number.isFinite(x))) return undefined;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  const den = Math.sqrt(leftNorm * rightNorm);
  if (den < 1e-12) return undefined;
  return dot / den;
}

export function reidAppearanceSignal(
  score: number | undefined,
  provider: "osnet" | "detector_features" | "UNAVAILABLE" = "osnet",
  cropQuality: QualityBand = "usable",
): {
  state: EvidenceState;
  quality: QualityBand;
  note: string;
} {
  if (provider !== "osnet") {
    return {
      state: "NOT_COMPARABLE",
      quality: "unusable",
      note: "This embedding is not a player ReID model. On the Utrecht frame, detector-feature cosine between two different people was 0.89.",
    };
  }
  if (score === undefined || !Number.isFinite(score)) {
    return { state: "NOT_COMPARABLE", quality: "unusable", note: "ReID embedding is missing. Similarity was not invented." };
  }
  if (cropQuality === "unusable") return {state:"NOT_COMPARABLE", quality:"unusable", note:"The crop is unusable."};
  if (score >= 0.82 && cropQuality === "poor") {
    return {
      state: "AGREES",
      quality: "poor",
      note: "Similar, but the crop is too small for ReID. On Utrecht, 10.8% of different people in the same frame scored at least 0.82 on crops this size.",
    };
  }
  if (score >= 0.82) {
    return {
      state: "AGREES",
      quality: "usable",
      note: "OSNet appearance embeddings are similar. This is not player identity.",
    };
  }
  if (score >= 0.65) {
    return { state: "UNKNOWN", quality: "poor", note: "Appearance similarity is weak. Identity stays unknown." };
  }
  return {
    state: "NOT_COMPARABLE",
    quality: "poor",
    note: "Low similarity does not prove a different player. Pose and occlusion can do this to the same person.",
  };
}
