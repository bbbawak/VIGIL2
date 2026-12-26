import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { scoreBenchmark, type BenchmarkInput, type Event, type Frame } from "../sport-vigil/benchmark";
import { extractJobFrame, probeVideo } from "../sport-vigil/decode";
import { detectLocalFrameAtResolution } from "../sport-vigil/adapters/local-detector";
import { closeWorkerTransport } from "../sport-vigil/adapters/worker-transport";
import { mapDetectorFrame } from "../sport-vigil/perception";
import { associatePlayerTracks, type FrameDetection } from "../sport-vigil/tracks";

type BasAction = { label: string; position: string; gameTime: string };
type BasFile = { match_id: string; actions: BasAction[] };

function readBasEvents(path: string, matchId: string, durationSec: number): { events: Event[]; counts: Record<string, number> } {
  if (!statSync(path).isFile() || statSync(path).size > 8 * 1024 * 1024) throw new Error("Invalid BAS event file");
  const data = JSON.parse(readFileSync(path, "utf8")) as BasFile;
  if (data.match_id !== matchId || !Array.isArray(data.actions)) throw new Error("BAS match ID does not match the clip");
  const events = data.actions.flatMap((action) => {
    const t = Number(action.position) / 1000;
    // Each BAS file contains both halves; a released video is one half.
    if (!action.gameTime.startsWith("1 - ") || !Number.isFinite(t) || t < 0 || t >= durationSec) return [];
    return [{ kind: action.label.trim().toLowerCase(), t }];
  });
  const counts: Record<string, number> = {};
  for (const event of events) counts[event.kind] = (counts[event.kind] ?? 0) + 1;
  return { events, counts };
}

async function main() {
  const args = process.argv.slice(2);
  const basIndex = args.indexOf("--bas");
  let basPath: string | undefined;
  if (basIndex >= 0) {
    basPath = args[basIndex + 1];
    if (!basPath) throw new Error("--bas requires a BAS event JSON path");
    args.splice(basIndex, 2);
  }
  const [clip, labels, flag, mode, resolution] = args;
  if (!clip || !labels || flag !== "--local-authorized-labels") {
    throw new Error("Use only a local authorized clip and independent labels; explicit --local-authorized-labels required.");
  }
  if (!statSync(clip).isFile() || !statSync(labels).isFile() || statSync(labels).size > 8 * 1024 * 1024) {
    throw new Error("Invalid local inputs");
  }
  const truth: BenchmarkInput = JSON.parse(readFileSync(labels, "utf8"));
  scoreBenchmark(truth, { frames: [], events: [] });
  if (!truth.frames.length || truth.frames.length > 600) throw new Error("Select 1–600 independently labeled frames per run");
  process.env.SPORT_VIGIL_DETECTOR_TRANSPORT = "stdio";
  delete process.env.SPORT_VIGIL_ALLOW_REMOTE_WORKER;
  const imgsz = resolution === undefined ? 640 : resolution === "--imgsz-1280" ? 1280 : undefined;
  if (!imgsz) throw new Error("Unknown resolution option");
  const duration = probeVideo(clip).durationSec;
  if (!duration || truth.frames.some((frame) => frame.t >= duration)) throw new Error("Label timestamps outside verified video duration");

  const matchId = basename(clip).replace(/\.[^.]+$/, "");
  const bas = basPath ? readBasEvents(basPath, matchId, duration) : undefined;
  const evaluatedTruth = bas ? { ...truth, events: bas.events } : truth;
  const frames: Frame[] = [];
  const rows: FrameDetection[] = [];
  const started = Date.now();
  const times = new Set(truth.frames.map((frame) => frame.t));
  if (mode) {
    const step = mode === "--full-half-second" ? 0.5 : mode === "--full-quarter-second" ? 0.25 : undefined;
    if (!step) throw new Error("Unknown sampling mode");
    for (let t = 0; t < duration - 0.05; t += step) {
      times.add(t);
      if (times.size > 600) throw new Error("Full-clip sampling limited to 600 frames");
    }
  }
  const ordered = [...times].sort((a, b) => a - b).map((t) => ({ t }));
  for (const [index, frame] of ordered.entries()) {
    if (Date.now() - started > 600_000) throw new Error("Local benchmark exceeded ten minutes");
    const image = extractJobFrame(clip, frame.t);
    if (!image) throw new Error("Cannot decode a labeled frame");
    const result = await detectLocalFrameAtResolution({ imageB64: image, atSecond: frame.t }, imgsz);
    if (!Array.isArray(result)) throw new Error("Inference unavailable; partial score withheld");
    const mapped = mapDetectorFrame({ tSec: frame.t, frameIndex: index, boxes: result });
    rows.push(...mapped.players.map((player) => ({ ...player, frameIndex: index })));
    frames.push({ t: frame.t, players: [], balls: mapped.balls.map((ball, i) => ({ id: `ball-${i}`, box: ball.bbox! })) });
  }

  const run = (motionAware: boolean) => {
    const associated = associatePlayerTracks(rows, { motionAware });
    const predictions = frames.map((frame) => ({ ...frame, players: [] as Frame["players"] }));
    for (const row of associated.labeled) predictions[row.frameIndex]!.players.push({ id: row.trackId!, box: row.bbox });
    return {
      trackFragments: new Set(associated.labeled.map((row) => row.trackId)).size,
      ambiguousCount: associated.ambiguousCount,
      report: scoreBenchmark(evaluatedTruth, { frames: predictions, events: [] }),
    };
  };
  const baseline = run(false);
  const motionReview = run(true);
  console.log(JSON.stringify({
    scope: "local labeled-frame inference; no uploads; nonbiometric track IDs",
    elapsedMs: Date.now() - started,
    imgsz,
    inferredFrames: frames.length,
    detectedPersonBoxes: rows.length,
    detectedBallBoxes: frames.reduce((count, frame) => count + frame.balls.length, 0),
    baseline,
    motionReview,
    report: baseline.report,
    basEventsInClip: bas?.counts,
    eventInference: bas ? "no automatic event proposals are emitted; empty event predictions are scored as misses" : "not run; pass --bas <file.json> to score BAS events",
  }, null, 2));
}

main()
  .catch(() => {
    console.error("Local benchmark failed; no private file names or frame data emitted.");
    process.exitCode = 1;
  })
  .finally(closeWorkerTransport);
