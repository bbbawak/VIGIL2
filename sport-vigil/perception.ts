import type { BallDetection, PlayerDetection, RoleOnPitch } from "./types";

export type RawSportBox = {
  className: string;
  confidence: number;
  bbox: [number, number, number, number];
  trackId?: string;
  detectionId?: string;
  frameIndex?: number;
};

export type MappedSportFrame = {
  players: Array<Omit<PlayerDetection, "id" | "matchId" | "videoSourceId">>;
  balls: Array<Omit<BallDetection, "id" | "matchId" | "videoSourceId">>;
  ignored: RawSportBox[];
};

const PERSON = new Set(["person", "player", "goalkeeper"]);
const REFEREE = new Set(["referee"]);
const BALL = new Set(["sports ball", "ball", "soccer ball", "football"]);

export function sportClassOf(className: string): RoleOnPitch | "BALL" | "IGNORE" {
  const key = className.trim().toLowerCase();
  if (BALL.has(key)) return "BALL";
  if (REFEREE.has(key)) return "REFEREE";
  if (key === "goalkeeper") return "GOALKEEPER";
  if (PERSON.has(key)) return "PLAYER";
  return "IGNORE";
}

/**
 * Map a detector frame into sports observations.
 * Detector class is never team or player identity.
 * Missing ball is UNKNOWN, not a predicted location.
 */
export function mapDetectorFrame(input: {
  tSec: number;
  frameIndex: number;
  boxes: RawSportBox[];
}): MappedSportFrame {
  const players: MappedSportFrame["players"] = [];
  const balls: MappedSportFrame["balls"] = [];
  const ignored: RawSportBox[] = [];
  for (const box of input.boxes) {
    const kind = sportClassOf(box.className);
    if (kind === "IGNORE" || !Number.isFinite(box.confidence) || box.confidence < 0 || box.confidence > 1 ||
        box.bbox.length !== 4 || box.bbox.some((n) => !Number.isFinite(n) || n < 0 || n > 1) ||
        box.bbox[0] >= box.bbox[2] || box.bbox[1] >= box.bbox[3]) {
      ignored.push(box);
      continue;
    }
    if (kind === "BALL") {
      balls.push({
        frameIndex: box.frameIndex ?? input.frameIndex,
        tSec: input.tSec,
        bbox: box.bbox,
        confidence: box.confidence,
        observed: true,
        predicted: false,
      });
      continue;
    }
    players.push({
      frameIndex: box.frameIndex ?? input.frameIndex,
      tSec: input.tSec,
      bbox: box.bbox,
      confidence: box.confidence,
      className: box.className,
      role: kind,
      trackId: box.trackId,
      visibility: box.confidence >= 0.5 ? "usable" : "poor",
    });
  }
  return { players, balls, ignored };
}
