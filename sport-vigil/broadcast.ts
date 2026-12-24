export type FrameHistogram = {
  tSec: number;
  /** Normalized bin weights. Length must match across frames. */
  bins: number[];
};

export type HardCut = {
  tSec: number;
  correlation: number;
};

/**
 * A hard cut is a cliff between two stable frames.
 * A pan or zoom changes the histogram gradually and is not a cut.
 * A cut is not a replay and is not a second event.
 */
export function detectHardCuts(
  frames: FrameHistogram[],
  options?: { cutBelow?: number; stableAbove?: number },
): HardCut[] {
  const cutBelow = options?.cutBelow ?? 0.45;
  const stableAbove = options?.stableAbove ?? 0.82;
  const ordered = [...frames].sort((a, b) => a.tSec - b.tSec);
  const cuts: HardCut[] = [];
  for (let index = 2; index < ordered.length; index += 1) {
    const previous = histogramCorrelation(ordered[index - 2]!.bins, ordered[index - 1]!.bins);
    const current = histogramCorrelation(ordered[index - 1]!.bins, ordered[index]!.bins);
    if (previous >= stableAbove && current < cutBelow) {
      cuts.push({ tSec: ordered[index]!.tSec, correlation: current });
    }
  }
  return cuts;
}

export function replayFromCuts(): { kind: "UNKNOWN"; note: string } {
  return {
    kind: "UNKNOWN",
    note: "A camera cut is not a replay. Replay is not inferred, and it cannot mint a second live event.",
  };
}

export function histogramCorrelation(left: number[], right: number[]): number {
  const n = Math.min(left.length, right.length);
  if (n < 2) return 0;
  let meanL = 0;
  let meanR = 0;
  for (let index = 0; index < n; index += 1) {
    meanL += left[index] ?? 0;
    meanR += right[index] ?? 0;
  }
  meanL /= n;
  meanR /= n;
  let num = 0;
  let denL = 0;
  let denR = 0;
  for (let index = 0; index < n; index += 1) {
    const dl = (left[index] ?? 0) - meanL;
    const dr = (right[index] ?? 0) - meanR;
    num += dl * dr;
    denL += dl * dl;
    denR += dr * dr;
  }
  const den = Math.sqrt(denL * denR);
  if (den < 1e-12) return 1;
  return num / den;
}
