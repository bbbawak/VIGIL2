export type BallTrajectoryPoint = {
  tSec: number;
  xy?: [number, number];
  observed: boolean;
  predicted: boolean;
  gap: boolean;
};

export function bboxCenter(bbox: [number, number, number, number]): [number, number] {
  return [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
}

/**
 * Observed samples only. A gap is recorded without coordinates.
 * Predicted locations are never written back as observations.
 */
export function buildBallTrajectory(
  rows: Array<{ tSec: number; bbox?: [number, number, number, number]; observed: boolean; predicted: boolean }>,
  gapSec = 0.5,
): BallTrajectoryPoint[] {
  const byTime = new Map<number, typeof rows>();
  for (const row of rows) if (row.observed && !row.predicted && row.bbox && Number.isFinite(row.tSec)) {
    byTime.set(row.tSec, [...(byTime.get(row.tSec) ?? []), row]);
  }
  const observed = [...byTime.entries()].sort((a,b) => a[0]-b[0]);
  const points: BallTrajectoryPoint[] = [];
  for (let i = 0; i < observed.length; i++) {
    const [time, candidates] = observed[i]!;
    if (i > 0) {
      const [previousTime] = observed[i - 1]!;
      if (time - previousTime > gapSec) {
        points.push({
          tSec: (time + previousTime) / 2,
          observed: false,
          predicted: false,
          gap: true,
        });
      }
    }
    // Multiple simultaneous candidates are not two positions of one ball.
    if (candidates.length !== 1) points.push({ tSec: time, observed: false, predicted: false, gap: true });
    else points.push({ tSec: time, xy: bboxCenter(candidates[0]!.bbox!), observed: true, predicted: false, gap: false });
  }
  return points;
}

/**
 * Short-gap interpolation is explicitly predicted.
 * Occlusion longer than maxGapSec stays unknown: no coordinates.
 */
export function predictBallDuringGap(
  trajectory: BallTrajectoryPoint[],
  tSec: number,
  maxGapSec = 0.4,
): BallTrajectoryPoint {
  const observed = trajectory.filter((point) => point.observed && point.xy);
  let previous: BallTrajectoryPoint | undefined;
  let next: BallTrajectoryPoint | undefined;
  for (const point of observed) {
    if (point.tSec <= tSec) previous = point;
    if (point.tSec >= tSec && !next) next = point;
  }
  if (!previous?.xy || !next?.xy || next.tSec - previous.tSec > maxGapSec || next.tSec === previous.tSec) {
    return { tSec, observed: false, predicted: false, gap: true };
  }
  if (trajectory.some((point) => point.gap && point.tSec >= previous!.tSec && point.tSec <= next!.tSec)) return { tSec, observed: false, predicted: false, gap: true };
  const alpha = (tSec - previous.tSec) / (next.tSec - previous.tSec);
  return {
    tSec,
    xy: [
      previous.xy[0] + (next.xy[0] - previous.xy[0]) * alpha,
      previous.xy[1] + (next.xy[1] - previous.xy[1]) * alpha,
    ],
    observed: false,
    predicted: true,
    gap: false,
  };
}
