import { randomUUID } from "crypto";
import { mutateSport } from "./store";
import type { FieldCalibration, QualityBand } from "./types";

/** FIFA full-size pitch, meters. Origin is the left touchline / bottom goal-line corner. */
export const PITCH_LENGTH_M = 105;
export const PITCH_WIDTH_M = 68;

export const PITCH_LANDMARKS = {
  corner_bl: [0, 0],
  corner_br: [PITCH_LENGTH_M, 0],
  corner_tl: [0, PITCH_WIDTH_M],
  corner_tr: [PITCH_LENGTH_M, PITCH_WIDTH_M],
  halfway_bottom: [PITCH_LENGTH_M / 2, 0],
  halfway_top: [PITCH_LENGTH_M / 2, PITCH_WIDTH_M],
  center: [PITCH_LENGTH_M / 2, PITCH_WIDTH_M / 2],
  penalty_spot_left: [11, PITCH_WIDTH_M / 2],
  penalty_spot_right: [PITCH_LENGTH_M - 11, PITCH_WIDTH_M / 2],
} as const;

export type PointPair = {
  image: [number, number];
  pitch: [number, number];
  landmark?: string;
};

export type HomographyEstimate = {
  homography?: number[];
  quality: QualityBand;
  reprojectionRmseM?: number;
  landmarkCount: number;
  spansPitch: boolean;
  note: string;
};

export function calibrationSupportsMeters(calibration?: FieldCalibration | null): boolean {
  if (!calibration) return false;
  if (calibration.method !== "HOMOGRAPHY") return false;
  return calibration.quality === "usable" || calibration.quality === "strong";
}

export function refusePhysicalMetric(
  kind: "distance" | "speed" | "heatmap" | "team_width" | "line_height",
  calibration?: FieldCalibration | null,
): string {
  if (calibrationSupportsMeters(calibration)) {
    return "";
  }
  return `${kind} is unsupported without usable pitch homography. Image motion is not world motion.`;
}

export function imageToPitch(calibration: FieldCalibration, x: number, y: number): [number, number] | undefined {
  if (!calibrationSupportsMeters(calibration) || !calibration.homography || calibration.homography.length !== 9) {
    return undefined;
  }
  return applyHomography(calibration.homography, x, y);
}

/**
 * Landmark count is not calibration quality.
 * Four clicks can be collinear or local. Reprojection and pitch span decide usable/strong.
 */
export function qualityFromLandmarks(count: number): QualityBand {
  if (count >= 4) return "poor";
  return "unusable";
}

export function estimateHomography(pairs: PointPair[]): HomographyEstimate {
  const usable = pairs.filter((pair) => pair.image.every(Number.isFinite) && pair.pitch.every(Number.isFinite));
  if (usable.length < 4) {
    return {
      quality: "unusable",
      landmarkCount: usable.length,
      spansPitch: false,
      note: "Homography needs at least four non-collinear pitch landmarks.",
    };
  }
  const span = pitchSpan(usable);
  if (span.spanX < 5 || span.spanY < 5) {
    return {
      quality: "unusable",
      landmarkCount: usable.length,
      spansPitch: false,
      note: "Landmarks are collinear or too tight to determine a pitch plane.",
    };
  }

  const imageNorm = normalizePoints(usable.map((pair) => pair.image));
  const pitchNorm = normalizePoints(usable.map((pair) => pair.pitch));
  const rows: number[][] = [];
  const rhs: number[] = [];
  for (let i = 0; i < usable.length; i++) {
    const [x, y] = imageNorm.points[i]!;
    const [X, Y] = pitchNorm.points[i]!;
    rows.push([x, y, 1, 0, 0, 0, -X * x, -X * y]);
    rhs.push(X);
    rows.push([0, 0, 0, x, y, 1, -Y * x, -Y * y]);
    rhs.push(Y);
  }
  const solved = leastSquares(rows, rhs);
  if (!solved) {
    return {
      quality: "unusable",
      landmarkCount: usable.length,
      spansPitch: span.spansPitch,
      note: "Homography solve failed. Landmarks do not determine a stable plane.",
    };
  }
  const normalized = [...solved, 1];
  const pitchInv = invert3(pitchNorm.transform);
  if (!pitchInv) {
    return {
      quality: "unusable",
      landmarkCount: usable.length,
      spansPitch: span.spansPitch,
      note: "Could not undo pitch normalization.",
    };
  }
  let homography = multiply3(multiply3(pitchInv, normalized), imageNorm.transform);
  const scale = homography[8];
  if (!Number.isFinite(scale) || Math.abs(scale) < 1e-9) {
    return {
      quality: "unusable",
      landmarkCount: usable.length,
      spansPitch: span.spansPitch,
      note: "Homography is degenerate.",
    };
  }
  homography = homography.map((value) => value / scale);

  let sse = 0;
  for (const pair of usable) {
    const mapped = applyHomography(homography, pair.image[0], pair.image[1]);
    if (!mapped) {
      return {
        quality: "unusable",
        landmarkCount: usable.length,
        spansPitch: span.spansPitch,
        note: "A landmark fell on the homography horizon.",
      };
    }
    sse += (mapped[0] - pair.pitch[0]) ** 2 + (mapped[1] - pair.pitch[1]) ** 2;
  }
  const rmse = Math.sqrt(sse / usable.length);
  const quality = qualityFromFit(rmse, usable.length, span.spansPitch);
  const stored = quality === "usable" || quality === "strong" ? homography : undefined;
  const spanNote = span.spansPitch
    ? "Landmarks span most of the pitch."
    : "Landmarks do not span the pitch. Meters outside that region stay unsupported.";
  return {
    homography: stored,
    quality,
    reprojectionRmseM: rmse,
    landmarkCount: usable.length,
    spansPitch: span.spansPitch,
    note: `${spanNote} Reprojection RMSE ${rmse.toFixed(3)} m. A homography is one camera view; do not reuse it across a pan, zoom, or cut.`,
  };
}

export function recordFieldCalibration(input: {
  matchId: string;
  videoSourceId: string;
  pairs: PointPair[];
}): FieldCalibration {
  const estimate = estimateHomography(input.pairs);
  return mutateSport((state) => {
    if (!state.videoSources.some((row) => row.id === input.videoSourceId && row.matchId === input.matchId)) {
      throw new Error("Match video not found");
    }
    state.calibrations = state.calibrations.filter((row) => row.videoSourceId !== input.videoSourceId);
    const saved: FieldCalibration = {
      id: `cal:${randomUUID()}`,
      matchId: input.matchId,
      videoSourceId: input.videoSourceId,
      quality: estimate.quality,
      method: estimate.homography ? "HOMOGRAPHY" : "UNKNOWN",
      homography: estimate.homography,
      landmarkCount: estimate.landmarkCount,
      reprojectionRmseM: estimate.reprojectionRmseM,
      notes: estimate.note,
    };
    state.calibrations.push(saved);
    return saved;
  });
}

export function observedPathLengthM(
  calibration: FieldCalibration | null | undefined,
  points: Array<{ tSec: number; xy?: [number, number]; observed: boolean }>,
  maxGapSec = 0.5,
): { meters?: number; note: string } {
  if (!calibrationSupportsMeters(calibration)) {
    return { note: refusePhysicalMetric("distance", calibration) };
  }
  const observed = points
    .filter((point) => point.observed && point.xy && point.xy.every(Number.isFinite))
    .sort((a, b) => a.tSec - b.tSec);
  if (observed.length < 2) {
    return { note: "Fewer than two observed pitch points. Distance is not estimated." };
  }
  let meters = 0;
  for (let i = 1; i < observed.length; i++) {
    const gap = observed[i]!.tSec - observed[i - 1]!.tSec;
    if (gap > maxGapSec) {
      return { note: "Unobserved gap. Distance is not filled across missing samples." };
    }
    const a = observed[i - 1]!.xy!;
    const b = observed[i]!.xy!;
    meters += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return {
    meters,
    note: "Sum of observed pitch segments inside one calibration. Image motion is not included.",
  };
}

function qualityFromFit(rmse: number, count: number, spansPitch: boolean): QualityBand {
  if (!Number.isFinite(rmse) || rmse > 4) return "unusable";
  if (!spansPitch) return "poor";
  if (count >= 6 && rmse <= 0.75) return "strong";
  if (count >= 4 && rmse <= 1.5) return "usable";
  return "poor";
}

function pitchSpan(pairs: PointPair[]) {
  const xs = pairs.map((pair) => pair.pitch[0]);
  const ys = pairs.map((pair) => pair.pitch[1]);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  return {
    spanX,
    spanY,
    spansPitch: spanX >= PITCH_LENGTH_M * 0.7 && spanY >= PITCH_WIDTH_M * 0.7,
  };
}

function applyHomography(h: number[], x: number, y: number): [number, number] | undefined {
  const denom = h[6] * x + h[7] * y + h[8];
  if (!Number.isFinite(denom) || Math.abs(denom) < 1e-9) return undefined;
  const px = (h[0] * x + h[1] * y + h[2]) / denom;
  const py = (h[3] * x + h[4] * y + h[5]) / denom;
  if (!Number.isFinite(px) || !Number.isFinite(py)) return undefined;
  return [px, py];
}

function normalizePoints(points: Array<[number, number]>) {
  const n = points.length;
  let cx = 0;
  let cy = 0;
  for (const [x, y] of points) {
    cx += x;
    cy += y;
  }
  cx /= n;
  cy /= n;
  let dist = 0;
  for (const [x, y] of points) dist += Math.hypot(x - cx, y - cy);
  const scale = Math.SQRT2 / (dist / n || 1);
  return {
    points: points.map(([x, y]) => [scale * (x - cx), scale * (y - cy)] as [number, number]),
    transform: [scale, 0, -scale * cx, 0, scale, -scale * cy, 0, 0, 1],
  };
}

function leastSquares(rows: number[][], rhs: number[]): number[] | undefined {
  const n = rows[0]?.length ?? 0;
  if (!n) return undefined;
  const ata = Array.from({ length: n }, () => Array(n).fill(0));
  const atb = Array(n).fill(0);
  for (let i = 0; i < rows.length; i++) {
    for (let r = 0; r < n; r++) {
      atb[r] += rows[i]![r]! * rhs[i]!;
      for (let c = 0; c < n; c++) ata[r]![c] += rows[i]![r]! * rows[i]![c]!;
    }
  }
  return solveLinear(ata, atb);
}

function solveLinear(matrix: number[][], rhs: number[]): number[] | undefined {
  const n = rhs.length;
  const m = matrix.map((row, index) => [...row, rhs[index]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) pivot = row;
    }
    if (Math.abs(m[pivot]![col]!) < 1e-12) return undefined;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    const div = m[col]![col]!;
    for (let c = col; c <= n; c++) m[col]![c] = m[col]![c]! / div;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = m[row]![col]!;
      for (let c = col; c <= n; c++) m[row]![c] = m[row]![c]! - factor * m[col]![c]!;
    }
  }
  return m.map((row) => row[n]!);
}

function multiply3(a: number[], b: number[]) {
  const out = Array(9).fill(0);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      out[row * 3 + col] =
        a[row * 3]! * b[col]! + a[row * 3 + 1]! * b[3 + col]! + a[row * 3 + 2]! * b[6 + col]!;
    }
  }
  return out;
}

function invert3(m: number[]): number[] | undefined {
  const det =
    m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) -
    m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) +
    m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!);
  if (Math.abs(det) < 1e-14) return undefined;
  return [
    (m[4]! * m[8]! - m[5]! * m[7]!) / det,
    (m[2]! * m[7]! - m[1]! * m[8]!) / det,
    (m[1]! * m[5]! - m[2]! * m[4]!) / det,
    (m[5]! * m[6]! - m[3]! * m[8]!) / det,
    (m[0]! * m[8]! - m[2]! * m[6]!) / det,
    (m[2]! * m[3]! - m[0]! * m[5]!) / det,
    (m[3]! * m[7]! - m[4]! * m[6]!) / det,
    (m[1]! * m[6]! - m[0]! * m[7]!) / det,
    (m[0]! * m[4]! - m[1]! * m[3]!) / det,
  ];
}
