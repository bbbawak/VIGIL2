import type { QualityBand, VideoSource } from "./types";

export type DevelopmentMetric = "pass_completion" | "turnovers";

export type MetricSample = {
  matchId: string;
  metric: DevelopmentMetric | "distance_m" | "shots";
  value: number;
  eventQuality: QualityBand;
  calibrationQuality?: QualityBand;
  cameraKind?: VideoSource["cameraKind"];
  sampleCount: number;
};

export type DevelopmentComparison = {
  state: "IMPROVED" | "REGRESSED" | "UNCHANGED" | "NOT_COMPARABLE";
  delta?: number;
  note: string;
};

/**
 * Improvement is claimed only when the measurement method matches.
 * Distance changing is not a development verdict.
 */
export function compareDevelopment(previous: MetricSample, next: MetricSample): DevelopmentComparison {
  if (previous.metric !== next.metric) {
    return { state: "NOT_COMPARABLE", note: "Metrics differ. They are not a trend." };
  }
  if (previous.metric === "distance_m" || previous.metric === "shots") {
    return {
      state: "NOT_COMPARABLE",
      note: "This metric has no development direction. A change is not improvement.",
    };
  }
  if (previous.sampleCount < 1 || next.sampleCount < 1) {
    return { state: "NOT_COMPARABLE", note: "A match has no supporting samples." };
  }
  if (!usableQuality(previous.eventQuality) || !usableQuality(next.eventQuality)) {
    return { state: "NOT_COMPARABLE", note: "Event quality is too weak to compare matches." };
  }
  if (!previous.cameraKind || !next.cameraKind || previous.cameraKind !== next.cameraKind) {
    return { state: "NOT_COMPARABLE", note: "Camera tier differs or is unknown. Rates are not comparable." };
  }
  if (previous.cameraKind === "BROADCAST" || previous.cameraKind === "AMATEUR" || previous.cameraKind === "UNKNOWN") {
    return {
      state: "NOT_COMPARABLE",
      note: "Broadcast, amateur, and unknown cameras are not yet a comparable measurement tier.",
    };
  }
  const delta = next.value - previous.value;
  if (Math.abs(delta) < 1e-9) {
    return { state: "UNCHANGED", delta, note: "The measured value did not change." };
  }
  const improved = previous.metric === "turnovers" ? delta < 0 : delta > 0;
  return {
    state: improved ? "IMPROVED" : "REGRESSED",
    delta,
    note: improved
      ? "Same metric, quality, and camera tier. Direction matches the metric."
      : "Same metric, quality, and camera tier. Direction is worse on this metric.",
  };
}

function usableQuality(quality: QualityBand) {
  return quality === "usable" || quality === "strong";
}
