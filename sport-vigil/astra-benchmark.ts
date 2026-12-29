import { scoreBenchmark, type Event } from "./benchmark";
import type { AstraReport } from "./adapters/astra-video";

export type IndependentEventLabels = {
  startSec: number;
  endSec: number;
  exhaustive: true;
  independentlyAnnotated: true;
  events: Event[];
};
/** Match event class and timestamp within 1 second, one-to-one.
 * This deliberately does NOT score actor identity or ball detection accuracy.
 */
export function scoreAstraReview(labels: IndependentEventLabels, report: AstraReport) {
  if (labels?.exhaustive !== true || labels.independentlyAnnotated !== true ||
      !Number.isFinite(labels.startSec) || !Number.isFinite(labels.endSec) ||
      labels.endSec <= labels.startSec || !Array.isArray(labels.events) ||
      report?.status !== "UNVERIFIED" || report.coverage !== "SAMPLED_ONLY" ||
      report.startSec !== labels.startSec || Math.abs(report.endSec - labels.endSec) > 0.001 ||
      !Array.isArray(report.candidates) || !Array.isArray(report.sampledSeconds)) throw new Error("Independent exhaustive labels must cover the exact review interval.");
  const inside = (t: number) => Number.isFinite(t) && t >= labels.startSec && t < labels.endSec;
  const truth = labels.events.map(e => ({ kind: e.kind.toUpperCase(), t: e.t }));
  const predicted = report.candidates.map(e => ({kind: e.kind, t: e.tSec}));
  if ([...truth,...predicted].some(e => !inside(e.t) || !e.kind)) throw new Error("Event outside labeled interval.");
  const score = scoreBenchmark({ frames: [], events: truth }, { frames: [], events: predicted });
  const totals = Object.values(score.events).reduce((a,e) => ({tp:a.tp+e.tp,fp:a.fp+e.fp,fn:a.fn+e.fn}),{tp:0,fp:0,fn:0});
  return { scope: "event class and time only; no actor, ball or whole-match accuracy claim",
    ...totals, precision: totals.tp+totals.fp ? totals.tp/(totals.tp+totals.fp) : null,
    recall: totals.tp+totals.fn ? totals.tp/(totals.tp+totals.fn) : null,
    scoredInterval: [labels.startSec, labels.endSec], sampledTimestamps: new Set(report.sampledSeconds).size,
    toleranceSec: score.thresholds.eventToleranceSec, events: score.events };
}
