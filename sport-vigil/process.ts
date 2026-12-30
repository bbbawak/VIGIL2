import { linkPeople, type Move } from "./link-people";
import { localBallReview } from "./local-review";
import { randomUUID } from "crypto";
import { buildBallTrajectory } from "./ball";
import { extractSportFrame, probeVideo, sampleTimes } from "./decode";
import { mapDetectorFrame, withoutLogos, type RawSportBox } from "./perception";
import { joinMoves, type SampleMoves } from "./pixel-follower";
import { getSportState, mutateSport } from "./store";
import { SAME_TRACK_MAX_GAP_SEC } from "./target-lock";
import { torsoHistogram, type TrackAppearance } from "./track-appearance";
import { associatePlayerTracks, tracksFromDetections } from "./tracks";
import type { BallDetection, PlayerDetection } from "./types";

export type DetectBoxesFn = (input: {
  atSecond: number;
  imageB64?: string;
  videoPath?: string;
}) => Promise<RawSportBox[] | { unavailable: string; configurationBlocked?: boolean }>;

export type ProcessMatchResult = {
  matchId: string;
  videoSourceId: string;
  sampled: number;
  status: "COMPLETE_SAMPLE" | "PARTIAL_SAMPLE" | "NOT_PUBLISHED";
  requestedFrames: number;
  sampledThroughSec?: number;
  playerDetections: number;
  ballDetections: number;
  tracks: number;
  worker?: string;
  notes: string[];
};

export async function processMatchVideo(
  matchId: string,
  videoSourceId: string,
  detect: DetectBoxesFn,
  options?: { everySec?: number; maxFrames?: number; experimentalAppearance?: boolean; trackingMode?:"conservative"|"motion-review";
    /** Internal worker-only: checkpoints are not accepted from HTTP requests. */
    precomputed?: { runId: string; frames: Map<number, RawSportBox[]>; moves?: Map<number, SampleMoves>; expectedSource: string; expectedRunId?: string } },
): Promise<ProcessMatchResult> {
  const notes: string[] = [];
  const everySec = options?.everySec ?? 2;
  const maxFrames = options?.maxFrames ?? 16;
  if (!Number.isFinite(everySec) || everySec < 0.25 || !Number.isInteger(maxFrames) || maxFrames < 1 || maxFrames > (options?.precomputed ? 28800 : 240)) {
    throw new Error("Invalid sampling interval or frame limit.");
  }
  const initialState = getSportState();
  const video = initialState.videoSources.find((row) => row.id === videoSourceId && row.matchId === matchId);
  if (!video) throw new Error("Match video not found");
  const initialRun = video.analysisRunId;
  if (options?.precomputed && initialRun === options.precomputed.runId && video.coverage?.complete) {
    return {matchId,videoSourceId,status:"COMPLETE_SAMPLE",sampled:video.coverage.sampled,requestedFrames:video.coverage.sampled,sampledThroughSec:video.coverage.sampledThroughSec,playerDetections:initialState.detections.filter(r=>r.videoSourceId===videoSourceId).length,ballDetections:initialState.ballDetections.filter(r=>r.videoSourceId===videoSourceId).length,tracks:initialState.tracks.filter(r=>r.videoSourceId===videoSourceId).length,notes:["This analysis was already published."]};
  }
  if (options?.precomputed && initialRun !== options.precomputed.expectedRunId) throw new Error("Another analysis was published while this job was running.");
  if (options?.precomputed && video.storagePath !== options.precomputed.expectedSource) throw new Error("Video source changed during analysis.");
  if (!video.storagePath) {
    return {
      matchId,
      videoSourceId,
      sampled: 0,
      requestedFrames: 0,
      status: "NOT_PUBLISHED",
      playerDetections: 0,
      ballDetections: 0,
      tracks: 0,
      notes: ["Video has no local file. Upload a match clip first."],
    };
  }

  // Never silently invalidate confirmed track references or an event ledger.
  const hasDependentEvidence = (state = getSportState()) => {
    return state.targetLocks.some((lock) => lock.videoSourceId === videoSourceId) ||
      state.parentKeeps.some(keep=>keep.videoSourceId===videoSourceId) ||
      state.events.some((event) => event.matchId === matchId && (event.fromTrackId || event.toTrackId));
  };
  if (hasDependentEvidence()) return {
    matchId, videoSourceId, sampled: 0, requestedFrames: 0, status: "NOT_PUBLISHED",
    playerDetections: 0, ballDetections: 0, tracks: 0,
    notes: ["Existing player identifications or track-linked events must be reviewed before reprocessing. Prior evidence was preserved."],
  };
  const probe = probeVideo(video.storagePath);
  if (probe.durationSec) {
    mutateSport((state) => {
      const row = state.videoSources.find((item) => item.id === videoSourceId);
      if (row && !row.durationSec) row.durationSec = probe.durationSec;
      if (row && probe.width) row.width = probe.width;
      if (row && probe.height) row.height = probe.height;
      if (row && probe.frameRate) row.frameRate = probe.frameRate;
    });
  }
  if (probe.error) notes.push(`Probe: ${probe.error}`);

  const times = sampleTimes(probe.durationSec ?? video.durationSec ?? 0, everySec, maxFrames);
  if (everySec > SAME_TRACK_MAX_GAP_SEC) {
    notes.push("Samples are farther apart than a track can continue. A new box is a new fragment, not the same player.");
  }
  const newPlayers: PlayerDetection[] = [];
  const appearances = new Map<string, TrackAppearance>();
  const newBalls: BallDetection[] = [];
  const places: { sample: number; place: number }[] = [], counts = new Map<number, number>();
  let sampled = 0;
  let sampledThroughSec: number | undefined;
  let failed = false;
  let worker: string | undefined;

  for (const tSec of times) {
    const imageB64 = options?.precomputed ? undefined : extractSportFrame(video.storagePath, tSec);
    if (!options?.precomputed && !imageB64) {
      notes.push(`No frame at ${tSec}s.`);
      failed = true;
      break;
    }
    let boxes: Awaited<ReturnType<DetectBoxesFn>>;
    try { boxes = options?.precomputed ? (options.precomputed.frames.get(Math.round(tSec*100)) ?? {unavailable:"Missing analysis checkpoint"}) : await detect({ atSecond: tSec, imageB64, videoPath: video.storagePath }); }
    catch (error) { boxes = { unavailable: error instanceof Error ? error.message : "detector_failed" }; }
    if (!Array.isArray(boxes)) {
      worker = boxes.unavailable;
      notes.push(boxes.unavailable);
      failed = true;
      break;
    }
    sampled += 1;
    sampledThroughSec = tSec;
    // Requests are independent single frames. Provider IDs must not be trusted as
    // a continuous track, nor may provider frame numbers replace our sample index.
    const mapped = mapDetectorFrame({ tSec, frameIndex: Math.round(tSec * 10), boxes: boxes.map(({ trackId, frameIndex, ...box }) => box) });
    counts.set(sampled - 1, mapped.players.length);
    for (const [place, row] of mapped.players.entries()) {
      places.push({ sample: sampled - 1, place });
      const id = `pdet:${randomUUID()}`;
      newPlayers.push({ id, matchId, videoSourceId, ...row });
      // Ephemeral histogram only: no cross-game identity or persistent body signature.
      if (options?.experimentalAppearance && imageB64) {
        const histogram = await torsoHistogram(Buffer.from(imageB64.split(",").pop()!, "base64"), row.bbox);
        if (histogram) appearances.set(id, histogram);
      }
    }
    for (const row of mapped.balls) {
      newBalls.push({ id: `bdet:${randomUUID()}`, matchId, videoSourceId, ...row });
    }
  }

  newBalls.splice(0, newBalls.length, ...withoutLogos(newBalls));
  if (failed || sampled === 0 || hasDependentEvidence()) return {
    matchId, videoSourceId, sampled, sampledThroughSec, requestedFrames: times.length,
    status: "NOT_PUBLISHED", playerDetections: 0, ballDetections: 0, tracks: 0, worker,
    notes: [...notes, "Incomplete or conflicting run; prior observations were preserved."],
  };
  const duration = probe.durationSec ?? video.durationSec;
  const complete = duration !== undefined && sampledThroughSec !== undefined && sampledThroughSec + everySec >= duration - 1e-6;
  if (options?.precomputed && !complete) return {matchId,videoSourceId,sampled,sampledThroughSec,requestedFrames:times.length,status:"NOT_PUBLISHED",playerDetections:0,ballDetections:0,tracks:0,notes:["Full analysis is incomplete; no checkpoint was published."]};
  if (!complete) notes.push(`Partial preview only: sampled through ${sampledThroughSec?.toFixed(1) ?? "unknown"}s, not the entire video.`);
  if (!newBalls.length && sampled) {
    notes.push("No ball observed on sampled frames. Ordinary person-detectors often miss a 5–15px ball. Location was not predicted.");
  }
  if (!newPlayers.length && sampled) {
    notes.push("No player-class boxes on sampled frames. Detector class is not identity.");
  }
  const gaps = buildBallTrajectory(newBalls).filter((point) => point.gap).length;
  if (gaps) notes.push(`${gaps} ball gap(s). Occluded locations were not filled in as observations.`);

  const association = assignTrackIds(newPlayers, appearances, options?.trackingMode === "motion-review" || Boolean(options?.experimentalAppearance), probe.width && probe.height ? probe.width / probe.height : undefined, options?.precomputed?.moves?.size ? joinMoves(places, counts, options.precomputed.moves) : undefined);
  if(options?.trackingMode==="motion-review")notes.push("Experimental motion-assisted tracklets: review only; no automatic identity confirmation.");
  for (const row of newPlayers) if (row.trackId) row.trackId = `${videoSourceId}:${row.trackId}`;
  if (association.ambiguousCount) {
    notes.push(`${association.ambiguousCount} player box(es) were ambiguous crossings. Those tracks were fragmented instead of switched.`);
  }

  const tracks = tracksFromDetections(matchId, videoSourceId, newPlayers);
  const localMoments=complete&&duration?localBallReview({matchId,videoSourceId,duration,width:probe.width??video.width,height:probe.height??video.height,everySec,balls:newBalls}):[];
  if(complete)notes.push(`${localMoments.length} local ball activity review clip(s); not verified events.`);
  const published = mutateSport((state) => {
    const current = state.videoSources.find(row=>row.id===videoSourceId&&row.matchId===matchId);
    if (!current || current.storagePath!==video.storagePath || current.analysisRunId!==initialRun || hasDependentEvidence(state)) return false;
    const priorIds = new Set(state.detections.filter((row) => row.videoSourceId === videoSourceId).map((row) => row.id));
    state.reidEmbeddings = state.reidEmbeddings.filter((row) => row.ref.kind !== "detection" || !priorIds.has(row.ref.detectionId));
    state.detections = state.detections.filter((row) => row.videoSourceId !== videoSourceId);
    state.ballDetections = state.ballDetections.filter((row) => row.videoSourceId !== videoSourceId);
    state.tracks = state.tracks.filter((row) => row.videoSourceId !== videoSourceId);
    state.detections=state.detections.concat(newPlayers);
    state.ballDetections=state.ballDetections.concat(newBalls);
    state.tracks=state.tracks.concat(tracks);
    state.moments=state.moments.filter(m=>m.videoSourceId!==videoSourceId||m.origin!=="LOCAL_PERCEPTION").concat(localMoments);
    current.analysisRunId = options?.precomputed?.runId ?? randomUUID();
    current.coverage = {sampled,sampledThroughSec:sampledThroughSec!,everySec,complete};
    return true;
  });
  if (!published) return {matchId,videoSourceId,sampled,sampledThroughSec,requestedFrames:times.length,status:"NOT_PUBLISHED",playerDetections:0,ballDetections:0,tracks:0,notes:["Concurrent source update or identity confirmation; previous analysis preserved."]};

  return {
    matchId,
    videoSourceId,
    sampled,
    sampledThroughSec,
    requestedFrames: times.length,
    status: complete ? "COMPLETE_SAMPLE" : "PARTIAL_SAMPLE",
    playerDetections: newPlayers.length,
    ballDetections: newBalls.length,
    tracks: tracks.length,
    worker,
    notes,
  };
}

function assignTrackIds(players: PlayerDetection[], appearances: Map<string, TrackAppearance>, reviewMode: boolean, aspect?: number, moves?: (Move | undefined)[]) {
  const missing = players.filter((row) => !row.trackId);
  if (!missing.length) return { ambiguousCount: 0, fragmentCount: 0 };
  const rows = missing.map((row) => ({
    frameIndex: row.frameIndex, tSec: row.tSec, bbox: row.bbox, confidence: row.confidence,
    className: row.className, role: row.role, appearance: appearances.get(row.id),
  }));
  if (!reviewMode) {
    const linked = linkPeople(rows, { aspect, moves: moves?.filter((_, i) => !players[i]!.trackId) });
    linked.labeled.forEach((label, i) => { missing[i]!.trackId = label.trackId; });
    return { ambiguousCount: linked.ambiguousCount, fragmentCount: linked.fragmentCount };
  }
  const associated = associatePlayerTracks(rows, { motionAware: true });
  const byFrame = new Map<number, PlayerDetection[]>();
  for (const row of missing) {
    const list = byFrame.get(row.frameIndex) ?? [];
    list.push(row);
    byFrame.set(row.frameIndex, list);
  }
  const labels = new Map<number, typeof associated.labeled>();
  for (const row of associated.labeled) {
    const list = labels.get(row.frameIndex) ?? [];
    list.push(row);
    labels.set(row.frameIndex, list);
  }
  for (const [frame, rows] of byFrame) {
    const tagged = labels.get(frame) ?? [];
    rows.forEach((row, index) => {
      const label = tagged[index];
      if (label) row.trackId = label.trackId;
    });
  }
  return { ambiguousCount: associated.ambiguousCount, fragmentCount: associated.fragmentCount };
}
