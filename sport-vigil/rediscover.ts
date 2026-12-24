import { randomUUID } from "crypto";
import { cropBox, embedCropsOnWorker, frameFile, type EmbedCropsFn } from "./adapters/reid-client";
import { calibrationSupportsMeters } from "./field";
import { cosineSimilarity, reidAppearanceSignal } from "./reid";
import { getSportState, mutateSport } from "./store";
import {
  applyTargetRecovery,
  isAnchor,
  movementSignal,
  trackOwner,
  withdrawPossibleClaims,
  type GradedSignal,
  type TargetCandidateInput,
} from "./target-lock";
import type { PlayerDetection, QualityBand, ReidEmbedding, TargetLock } from "./types";

/** Bodies that first appear within this long after the loss compete for the player. */
export const REDISCOVER_WINDOW_SEC = 3;
// Synchronous interactive rediscovery is not a full-match background job. Bound resources.
export const MAX_INTERACTIVE_REID_DETECTIONS = 1500;

const BLANK: GradedSignal = { state: "NOT_COMPARABLE", quality: "unusable" };

export type CropFn = (detection: PlayerDetection, storagePath: string) => Promise<string | undefined>;

const defaultCrop: CropFn = async (detection, storagePath) => {
  const frame = frameFile(storagePath, detection.tSec);
  return frame ? cropBox(frame, detection.bbox) : undefined;
};

export type RediscoverResult = {
  lockId: string;
  state: TargetLock["state"];
  provider: "osnet" | "UNAVAILABLE";
  windows: number;
  locked: number;
  provisional: number;
  forward?: { windows: number; locked: number; provisional: number };
  backward?: { windows: number; locked: number; provisional: number };
  notes: string[];
};

function worse(a: QualityBand, b: QualityBand): QualityBand {
  const order: QualityBand[] = ["unusable", "poor", "usable", "strong"];
  return order[Math.min(order.indexOf(a), order.indexOf(b))];
}

async function ensureEmbeddings(
  detections: PlayerDetection[],
  storagePath: string,
  embed: EmbedCropsFn,
  crop: CropFn,
): Promise<{ provider: "osnet" | "UNAVAILABLE"; reason?: string; byDetection: Map<string, ReidEmbedding> }> {
  const known = new Map<string, ReidEmbedding>();
  const requestedIds = new Set(detections.map((row)=>row.id));
  for (const row of getSportState().reidEmbeddings ?? []) {
    if (row.ref.kind === "detection" && requestedIds.has(row.ref.detectionId)) known.set(row.ref.detectionId, row);
  }
  const missing = detections.filter((row) => !known.has(row.id));
  const fresh: ReidEmbedding[] = [];
  for (let index = 0; index < missing.length; index += 48) {
    const chunk: Array<{ detection: PlayerDetection; image: string }> = [];
    for (const detection of missing.slice(index, index + 48)) {
      const image = await crop(detection, storagePath);
      if (image) chunk.push({ detection, image });
    }
    if (!chunk.length) continue;
    const res = await embed(chunk.map((row) => row.image));
    if (res.provider !== "osnet") {
      if (!known.size && !fresh.length) return { provider: "UNAVAILABLE", reason: res.reason, byDetection: known };
      break;
    }
    res.items.forEach((item, offset) => {
      if (!chunk[offset] || !item.ok || !item.vector?.length || item.vector.some((x)=>!Number.isFinite(x))) return;
      fresh.push({
        id: `reid:${randomUUID()}`,
        ref: { kind: "detection", detectionId: chunk[offset].detection.id },
        provider: "osnet",
        model: res.model,
        vector: item.vector,
        quality: item.quality ?? "poor",
        createdAt: new Date().toISOString(),
      });
    });
  }
  if (fresh.length) {
    mutateSport((state) => {
      state.reidEmbeddings = [...(state.reidEmbeddings ?? []), ...fresh];
    });
    for (const row of fresh) if (row.ref.kind === "detection") known.set(row.ref.detectionId, row);
  }
  if (!known.size) return { provider: "UNAVAILABLE", reason: "no_embeddings", byDetection: known };
  return { provider: "osnet", byDetection: known };
}

function reidSignal(
  memory: ReidEmbedding[],
  candidate: PlayerDetection[],
  byDetection: Map<string, ReidEmbedding>,
): GradedSignal & { score?: number } {
  // One lucky crop pair must not elevate a mismatched tracklet. Score each
  // candidate observation against the median comparable anchor views, then
  // aggregate across at least two distinct candidate observations.
  const scores: Array<{score:number;quality:QualityBand}> = [];
  for (const detection of candidate) {
    const emb = byDetection.get(detection.id);
    if (!emb || emb.quality === "unusable") continue;
    const comparable = memory.flatMap((ref) => {
      if (ref.model !== emb.model || ref.quality === "unusable") return [];
      const score = cosineSimilarity(ref.vector, emb.vector);
      return score === undefined ? [] : [{score, quality:worse(ref.quality,emb.quality)}];
    }).sort((a,b)=>a.score-b.score);
    if (comparable.length) scores.push(comparable[Math.floor((comparable.length-1)/2)]!);
  }
  if (scores.length < 2) return BLANK;
  scores.sort((a,b)=>a.score-b.score);
  const median = scores[Math.floor((scores.length-1)/2)]!;
  const quality = scores.reduce((q,row)=>worse(q,row.quality),median.quality);
  const graded = reidAppearanceSignal(median.score, "osnet", quality);
  const best = median;
  return { state: graded.state, quality: graded.quality, score: best.score };
}

/**
 * After the locked track ends, the next bodies compete for the player. Only OSNet ReID, kit, and movement
 * can speak today; jersey and reference photos are NOT_COMPARABLE until measured. Reruns replace earlier
 * machine episodes. Coach decisions are kept.
 */
export async function rediscoverTarget(
  lockId: string,
  deps: { embed?: EmbedCropsFn; crop?: CropFn } = {},
): Promise<RediscoverResult> {
  const embed = deps.embed ?? embedCropsOnWorker;
  const crop = deps.crop ?? defaultCrop;
  const notes: string[] = [];
  const state = getSportState();
  const lock = (state.targetLocks ?? []).find((row) => row.id === lockId);
  if (!lock) throw new Error("That follow lock does not exist.");
  const video = state.videoSources.find((row) => row.id === lock.videoSourceId);
  if (!video?.storagePath) throw new Error("The locked video has no file.");

  const detectionCount=state.detections.filter(row=>row.videoSourceId===video.id&&row.trackId).length;
  if(detectionCount>MAX_INTERACTIVE_REID_DETECTIONS){
    const note="This recording has too many player observations for interactive rediscovery. Review shorter video segments; previous human identifications remain intact.";
    return {lockId,state:lock.state,provider:"UNAVAILABLE",windows:0,locked:0,provisional:0,notes:[note]};
  }
  mutateSport((draft) => {
    const row = (draft.targetLocks ?? []).find((item) => item.id === lockId);
    if (!row) return;
    row.appearances = row.appearances.filter((item, index) => isAnchor(item, index) || item.coachDecision !== undefined);
    row.state = "LOCKED";
  });
  const rejected = new Set(lock.appearances.filter((row) => row.coachDecision === "REJECTED").map((row) => row.trackId));

  const detections = state.detections.filter((row) => row.videoSourceId === video.id && row.trackId);
  const memory = detections.filter((row) => lock.memoryDetectionIds.includes(row.id));
  if (!memory.length) {
    mutateSport((draft)=>{const row=draft.targetLocks.find((item)=>item.id===lockId);if(row)row.state="LOST";});
    notes.push("The tapped box is no longer in this video's detections. Tap the player again after reprocessing.");
    return { lockId, state: "LOST", provider: "UNAVAILABLE", windows: 0, locked: 0, provisional: 0, notes };
  }
  const anchorTracks = new Set(lock.appearances.filter(isAnchor).map((row) => row.trackId));
  const anchorDetections = detections.filter((row) => anchorTracks.has(row.trackId!));
  const memorySet = [...new Map([...memory, ...anchorDetections].map((row) => [row.id, row])).values()];

  const byTrack = new Map<string, PlayerDetection[]>();
  for (const row of detections) byTrack.set(row.trackId!, [...(byTrack.get(row.trackId!) ?? []), row]);
  const spans = [...byTrack.entries()].map(([trackId, rows]) => ({
    trackId,
    rows,
    startSec: Math.min(...rows.map((row) => row.tSec)),
    endSec: Math.max(...rows.map((row) => row.tSec)),
  }));

  const calibrated = state.calibrations.some((row) => row.videoSourceId === video.id && calibrationSupportsMeters(row));
  const kept = () =>
    getSportState()
      .targetLocks.find((row) => row.id === lockId)!
      .appearances.filter((row) => row.state !== "LOST" && row.coachDecision !== "REJECTED");
  const overlapsKept = (span: { startSec: number; endSec: number }) =>
    kept().some((row) => span.startSec <= row.endSec && row.startSec <= span.endSec);

  const owned = new Set(spans.filter((span) => trackOwner(state, lock.matchId, span.trackId, lock.playerId)).map((span) => span.trackId));
  if (owned.size) notes.push(`${owned.size} track(s) already belong to other identified players and did not compete.`);
  const pool = spans.filter((span) => !anchorTracks.has(span.trackId) && !owned.has(span.trackId) && !rejected.has(span.trackId));
  const embeddings = await ensureEmbeddings([...memorySet, ...pool.flatMap((span) => span.rows)], video.storagePath, embed, crop);
  if (embeddings.provider !== "osnet") {
    notes.push(`Person ReID is unavailable (${embeddings.reason ?? "unknown"}). Nobody was given the player's name.`);
  }
  const memoryEmbeddings = memorySet.map((row) => embeddings.byDetection.get(row.id)).filter((row): row is ReidEmbedding => Boolean(row));
  // Different verified anchor stretches can show different views or kits. Compare
  // each stretch independently rather than mixing all views into one median.
  const memoryByTrack = new Map<string, ReidEmbedding[]>();
  for (const row of memorySet) {
    const emb=embeddings.byDetection.get(row.id);
    if(emb && row.trackId) memoryByTrack.set(row.trackId,[...(memoryByTrack.get(row.trackId)??[]),emb]);
  }
  const compareAnchors=(rows:PlayerDetection[]) => [...memoryByTrack.values()]
    .map(group=>reidSignal(group,rows,embeddings.byDetection))
    .sort((a,b)=>(b.score??-1)-(a.score??-1))[0] ?? BLANK;
  if (embeddings.provider === "osnet" && !memoryEmbeddings.length) {
    notes.push("The tapped crop could not be embedded. Rediscovery has no reference.");
  }

  const toInputs = (candidates: typeof pool, gapOf: (span: (typeof pool)[number]) => number): TargetCandidateInput[] =>
    candidates.map((span) => ({
      id: span.trackId,
      trackId: span.trackId,
      detectionIds: span.rows.map((row) => row.id),
      startSec: span.startSec,
      endSec: span.endSec,
      signals: {
        kit: BLANK,
        jersey: BLANK,
        reid: memoryEmbeddings.length ? compareAnchors(span.rows) : BLANK,
        trajectory: {
          state: movementSignal({ gapSec: gapOf(span), metersSupported: calibrated, cutBetween: false }),
          quality: calibrated ? "usable" : "unusable",
        },
        field: BLANK,
        marengo: BLANK,
        reference: BLANK,
      },
    }));

  const tally = { forward: { windows: 0, locked: 0, provisional: 0 }, backward: { windows: 0, locked: 0, provisional: 0 } };
  let finalState: TargetLock["state"] = "LOST";
  const duration = video.durationSec ?? Math.max(0, ...spans.map((span) => span.endSec));

  const pastKept = (at: number) => {
    let next = at;
    for (let moved = true; moved; ) {
      moved = false;
      for (const row of kept()) {
        if (row.startSec <= next + 1e-6 && row.endSec > next) {
          next = row.endSec;
          moved = true;
        }
      }
    }
    return next;
  };
  const lastSeenBefore = (t: number) => Math.max(...kept().filter((row) => row.endSec <= t).map((row) => row.endSec));
  const nextSeenAfter = (t: number) => Math.min(...kept().filter((row) => row.startSec >= t).map((row) => row.startSec));

  let cursor = Math.min(...kept().map((row) => row.startSec));
  while (cursor < duration) {
    cursor = pastKept(cursor);
    const candidates = pool.filter(
      (span) => span.startSec > cursor && span.startSec <= cursor + REDISCOVER_WINDOW_SEC && !overlapsKept(span),
    );
    if (!candidates.length) {
      const next = pool.filter((span) => span.startSec > cursor && !overlapsKept(span)).sort((a, b) => a.startSec - b.startSec)[0];
      if (!next) break;
      cursor = next.startSec - 1e-3;
      continue;
    }
    tally.forward.windows += 1;
    const after = applyTargetRecovery(lockId, toInputs(candidates, (span) => span.startSec - lastSeenBefore(span.startSec)), "UNKNOWN");
    finalState = after.state;
    if (after.state === "LOCKED") tally.forward.locked += 1;
    if (after.state === "PROVISIONAL") tally.forward.provisional += 1;
    const latest = after.appearances[after.appearances.length - 1];
    cursor = after.state === "LOST" ? cursor + REDISCOVER_WINDOW_SEC : Math.max(cursor + 1e-3, latest.endSec);
  }

  cursor = Math.min(...kept().map((row) => row.startSec));
  while (cursor > 0) {
    const candidates = pool.filter(
      (span) => span.endSec < cursor && span.endSec >= cursor - REDISCOVER_WINDOW_SEC && !overlapsKept(span),
    );
    if (!candidates.length) {
      const prev = pool.filter((span) => span.endSec < cursor && !overlapsKept(span)).sort((a, b) => b.endSec - a.endSec)[0];
      if (!prev) break;
      cursor = prev.endSec + 1e-3;
      continue;
    }
    tally.backward.windows += 1;
    const after = applyTargetRecovery(lockId, toInputs(candidates, (span) => nextSeenAfter(span.endSec) - span.endSec), "UNKNOWN");
    if (after.state === "LOCKED") tally.backward.locked += 1;
    if (after.state === "PROVISIONAL") tally.backward.provisional += 1;
    const latest = after.appearances[after.appearances.length - 1];
    cursor = after.state === "LOST" ? cursor - REDISCOVER_WINDOW_SEC : Math.min(cursor - 1e-3, latest.startSec);
  }

  // Suggest only usable multi-observation appearance comparisons; no named claims.
  // These remain separate from appearances, even when no automatic recovery passed.
  const reviewHints=pool.filter(span=>!overlapsKept(span)).flatMap(span=>{
    const signal=compareAnchors(span.rows);
    if(signal.state!=="AGREES"||(signal.quality!=="usable"&&signal.quality!=="strong")||signal.score===undefined||signal.score<.82)return [];
    const representative=span.rows.filter(d=>{const e=embeddings.byDetection.get(d.id);return e&&(e.quality==="usable"||e.quality==="strong");}).sort((a,b)=>(b.bbox[3]-b.bbox[1])-(a.bbox[3]-a.bbox[1]))[0];
    return representative?[{trackId:span.trackId,detectionId:representative.id,tSec:representative.tSec,startSec:span.startSec,endSec:span.endSec,score:signal.score}]:[];
  }).sort((a,b)=>b.score-a.score).slice(0,12).map(({score,...hint})=>hint);
  const windows = tally.forward.windows + tally.backward.windows;
  const locked = tally.forward.locked + tally.backward.locked;
  const provisional = tally.forward.provisional + tally.backward.provisional;
  mutateSport((draft) => {
    const row = (draft.targetLocks ?? []).find((item) => item.id === lockId);
    if (!row) return;
    row.state = tally.forward.windows === 0 ? "LOST" : finalState;
    row.reviewHints=reviewHints.filter(h=>!trackOwner(draft,row.matchId,h.trackId,row.playerId)&&!row.appearances.some(a=>a.trackId===h.trackId));
    row.note = windows
      ? `Searched back ${tally.backward.windows} and forward ${tally.forward.windows} window(s): ${locked} locked, ${provisional} possible. ${row.note}`
      : "No other bodies appeared before or after the tapped track. The player stays unconfirmed outside it.";
  });
  if (!calibrated) notes.push("Pitch calibration is missing, so movement could not rule anyone in or out.");
  notes.push("Jersey reading and reference photos are not measured yet, so they did not vote.");
  return {
    lockId,
    state: getSportState().targetLocks.find((row) => row.id === lockId)!.state,
    provider: embeddings.provider,
    windows,
    locked,
    provisional,
    forward: tally.forward,
    backward: tally.backward,
    notes,
  };
}

/** Coach looks at a possible episode. Confirm makes it count as the player; reject removes it from the film. */
export function decideEpisode(lockId: string, index: number, decision: "CONFIRMED" | "REJECTED"): TargetLock {
  return mutateSport((state) => {
    const lock = (state.targetLocks ?? []).find((row) => row.id === lockId);
    if (!lock) throw new Error("That follow lock does not exist.");
    const episode = lock.appearances[index];
    if (!episode || episode.state !== "PROVISIONAL") throw new Error("Only a possible episode can be confirmed or rejected.");
    if (decision === "CONFIRMED") {
      const owner = trackOwner(state, lock.matchId, episode.trackId, lock.playerId);
      if (owner) {
        const name = state.players.find((row) => row.id === owner)?.displayName ?? "another player";
        throw new Error(`That stretch is already identified as ${name}. One track belongs to one player.`);
      }
      withdrawPossibleClaims(state, lock.matchId, episode.trackId, lock.playerId);
    }
    episode.coachDecision = decision;
    return lock;
  });
}
