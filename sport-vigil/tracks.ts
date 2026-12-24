import { randomUUID } from "crypto";
import { appearanceConflict, type TrackAppearance } from "./track-appearance";
import type { IdentityHypothesis, KitSide, PlayerDetection, PlayerTrack, RoleOnPitch } from "./types";

const UNKNOWN_IDENTITY: IdentityHypothesis = {
  level: "UNKNOWN_PLAYER",
  signals: [],
  note: "A track id is temporal continuity of a box, not a roster player.",
};

export function tracksFromDetections(matchId: string, videoSourceId: string, detections: PlayerDetection[]): PlayerTrack[] {
  const groups = new Map<string, PlayerDetection[]>();
  for (const row of detections) {
    const key = row.trackId?.trim() || `frag:${row.id}`;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  return [...groups.entries()].map(([trackId, rows]) => {
    const sorted = [...rows].sort((a, b) => a.tSec - b.tSec);
    return {
      id: `ptrack:${randomUUID()}`,
      matchId,
      videoSourceId,
      trackId,
      startSec: sorted[0]?.tSec ?? 0,
      endSec: sorted[sorted.length - 1]?.tSec ?? 0,
      detectionIds: sorted.map((row) => row.id),
      teamHypothesis: "UNKNOWN" as KitSide,
      identity: UNKNOWN_IDENTITY,
    };
  });
}

export type FrameDetection = {
  frameIndex: number;
  tSec: number;
  bbox: [number, number, number, number];
  confidence: number;
  className: string;
  role: RoleOnPitch;
  appearance?: TrackAppearance;
};

export type AssociatedDetection = FrameDetection & {
  trackId: string;
  association: "CONTINUED" | "NEW_FRAGMENT" | "AMBIGUOUS";
};

/**
 * IoU association is temporal continuity of a box, not player identity.
 * When two tracks compete for one detection, the match is AMBIGUOUS and a new fragment is opened.
 * A long gap starts a new fragment instead of stitching across occlusion or a cut.
 */
export function associatePlayerTracks(
  rows: FrameDetection[],
  options?: { minIou?: number; maxGapSec?: number; ambiguityMargin?: number; motionAware?: boolean; /** Optional experimental local camera translation in normalized image coordinates per frame step. */ cameraSteps?: ReadonlyMap<number,[number,number]> },
): { labeled: AssociatedDetection[]; ambiguousCount: number; fragmentCount: number } {
  const minIou = options?.minIou ?? 0.3;
  const maxGapSec = options?.maxGapSec ?? 0.75;
  const ambiguityMargin = options?.ambiguityMargin ?? 0.15;
  const groups = new Map<number, FrameDetection[]>();
  for (const row of rows) {
    const list = groups.get(row.frameIndex) ?? [];
    list.push(row);
    groups.set(row.frameIndex, list);
  }
  const frameIndexes = [...groups.keys()].sort((a, b) => a - b);
  const firstFrame = frameIndexes[0];
  type Active = { frameIndex:number; id:string; bbox:FrameDetection["bbox"]; tSec:number; role:RoleOnPitch; appearance:TrackAppearance|undefined; previous?:{bbox:FrameDetection["bbox"];tSec:number} };
  const active: Active[] = [];
  function associationScore(track:Active, detection:FrameDetection) {
    let priorBox=track.bbox;
    if(options?.cameraSteps){let x=0,y=0,known=detection.frameIndex-track.frameIndex>0&&detection.frameIndex-track.frameIndex<=8;for(let i=track.frameIndex+1;known&&i<=detection.frameIndex;i++){const step=options.cameraSteps.get(i);if(!step||!step.every(Number.isFinite)||step.some(v=>Math.abs(v)>.08)){known=false;break;}x+=step[0];y+=step[1];}
      if(known&&Math.abs(x)<=.12&&Math.abs(y)<=.12)priorBox=[track.bbox[0]+x,track.bbox[1]+y,track.bbox[2]+x,track.bbox[3]+y];
    }
    const overlap=boxIou(detection.bbox,priorBox);
    // Do not double-count camera translation in the separate motion extrapolation path.
    if(options?.cameraSteps)return overlap;
    if(!options?.motionAware||!track.previous)return overlap;
    const dt=track.tSec-track.previous.tSec, gap=detection.tSec-track.tSec;
    if(dt<=0||gap<=0||gap>maxGapSec)return overlap;
    const center=(b:FrameDetection["bbox"])=>[(b[0]+b[2])/2,(b[1]+b[3])/2];
    const [x,y]=center(track.bbox),[px,py]=center(track.previous.bbox);
    const dx=(x!-px!)*gap/dt,dy=(y!-py!)*gap/dt;
    const width=track.bbox[2]-track.bbox[0],height=track.bbox[3]-track.bbox[1];
    // Bound extrapolation to a single observed body width/height. It is only
    // short-term box continuity, not identity across a cut or a long occlusion.
    if(Math.abs(dx)>width||Math.abs(dy)>height*.75)return overlap;
    const predicted:FrameDetection["bbox"]=[track.bbox[0]+dx,track.bbox[1]+dy,track.bbox[2]+dx,track.bbox[3]+dy];
    const prediction=boxIou(predicted,detection.bbox);
    // No unobserved jump: geometry needs some overlap with the previous box too.
    if(overlap<.1||prediction<.35)return overlap;
    return Math.max(overlap,.65*prediction+.35*overlap);
  }
  let nextId = 1;
  let ambiguousCount = 0;
  let fragmentCount = 0;
  const labeled: AssociatedDetection[] = [];

  for (const frameIndex of frameIndexes) {
    const detections = groups.get(frameIndex) ?? [];
    const tSec = detections[0]?.tSec ?? 0;
    const eligible = active.filter((track) => tSec >= track.tSec && tSec - track.tSec <= maxGapSec);
    // Evaluate the entire frame before assigning any labels. A detection order must
    // never decide which of two competing bodies inherits a track.
    const decisions: AssociatedDetection[] = [];
    const ranked = detections.map((detection) => eligible
      .filter((track) => track.role === detection.role && !appearanceConflict(track.appearance, detection.appearance))
      .map((track) => ({ id: track.id, iou: associationScore(track,detection) }))
      .filter((score) => score.iou >= minIou)
      .sort((a, b) => b.iou - a.iou || a.id.localeCompare(b.id)));
    const contested = new Set<string>();
    const ambiguous = new Set<number>();
    ranked.forEach((scores, index) => {
      if (scores.length >= 2 && scores[0]!.iou - scores[1]!.iou < ambiguityMargin) {
        ambiguous.add(index);
        for (const score of scores) contested.add(score.id);
      }
    });
    // Reverse competition matters too: two detections may each prefer the same
    // prior box. Do not hand that track to whichever detector result comes first.
    for (const track of eligible) {
      const rivals = ranked.flatMap((scores, index) => {
        const score = scores.find((row) => row.id === track.id);
        return score ? [{ index, iou: score.iou }] : [];
      }).sort((a, b) => b.iou - a.iou);
      if (rivals.length >= 2 && rivals[0]!.iou - rivals[1]!.iou < ambiguityMargin) {
        contested.add(track.id);
        for (const rival of rivals) ambiguous.add(rival.index);
      }
    }
    for (const [index, scores] of ranked.entries()) {
      if (scores.some((score) => contested.has(score.id))) ambiguous.add(index);
    }
    // Mutual best only; never fall back to a second-choice track when the first
    // is taken. Any ambiguous old ID is retired instead of resurrecting unseen.
    detections.forEach((detection, index) => {
      const best = ranked[index]?.[0];
      const rivals = best ? ranked.map((scores, i) => ({ i, score: scores.find((row) => row.id === best.id)?.iou ?? -1 }))
        .sort((a,b) => b.score-a.score) : [];
      if (ambiguous.has(index) || (best && rivals[0]?.i !== index)) {
        ambiguousCount += 1;
        fragmentCount += 1;
        decisions.push({ ...detection, trackId: `sport-track-${nextId++}`, association: "AMBIGUOUS" });
      } else if (best) {
        decisions.push({ ...detection, trackId: best.id, association: "CONTINUED" });
      } else {
        if (frameIndex !== firstFrame) fragmentCount += 1;
        decisions.push({ ...detection, trackId: `sport-track-${nextId++}`, association: "NEW_FRAGMENT" });
      }
    });

    const nextActive:Active[] = decisions.map((row) => {
      const prior=row.association==="CONTINUED"?eligible.find(track=>track.id===row.trackId):undefined;
      return {frameIndex:row.frameIndex,id:row.trackId,bbox:row.bbox,tSec:row.tSec,role:row.role,appearance:row.appearance,previous:prior?{bbox:prior.bbox,tSec:prior.tSec}:undefined};
    });
    for (const track of eligible) {
      if (!contested.has(track.id) && !nextActive.some((row) => row.id === track.id)) nextActive.push(track);
    }
    active.length = 0;
    active.push(...nextActive);
    labeled.push(...decisions);
  }

  return { labeled, ambiguousCount, fragmentCount };
}

export function boxIou(a: [number, number, number, number], b: [number, number, number, number]) {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[2], b[2]);
  const y2 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
  const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const union = areaA + areaB - inter;
  return union <= 0 ? 0 : inter / union;
}
