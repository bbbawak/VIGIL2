/**
 * Two kinds of question for the person watching. Neither is ever answered by the app:
 *  - "Which one is Sam?"  people on the picture after the follow lost the player, likeliest first.
 *  - "Was this a pass?"   what the ball seemed to do around the followed player.
 * Only shirt colour, size and position are used, so teammates look alike and a person has to choose.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import sharp from "sharp";
import { recordCoachEvent } from "./events";
import { ballNearPlayer } from "./follows";
import { getSportState, mutateSport } from "./store";
import { torsoHistogram, type TrackAppearance } from "./track-appearance";
import type { BallDetection, EventResult, EventType, MatchEvent, PlayerDetection, PlayerFollow } from "./types";

type Box = [number, number, number, number];
const run = promisify(execFile);

/** Half the summed difference of two shirt histograms: 0 same colours, 1 nothing shared. */
export function shirtDistance(a?: TrackAppearance, b?: TrackAppearance): number | undefined {
  if (!a || !b || a.length !== b.length) return undefined;
  return a.reduce((sum, x, i) => sum + Math.abs(x - b[i]!), 0) / 2;
}
export const SAME_SHIRT = 0.35;
export const OTHER_SHIRT = 0.6;

function averageShirt(rows: (TrackAppearance | undefined)[]): TrackAppearance | undefined {
  const seen = rows.filter((row): row is TrackAppearance => Boolean(row));
  return seen.length ? seen[0]!.map((_, i) => seen.reduce((sum, row) => sum + row[i]!, 0) / seen.length) : undefined;
}

/** One picture, in memory only: nothing about a private match is left on disk. */
export async function frameAt(video: string, tSec: number): Promise<Buffer | undefined> {
  try {
    const { stdout } = await run("ffmpeg", ["-v", "error", "-ss", String(tSec), "-i", video, "-frames:v", "1", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "3", "pipe:1"], { encoding: "buffer", timeout: 20_000, maxBuffer: 16 * 1024 * 1024 });
    return stdout.length ? stdout : undefined;
  } catch { return undefined; }
}

export async function cropOf(image: Buffer, box: Box): Promise<string | undefined> {
  try {
    const { width = 0, height = 0 } = await sharp(image).metadata();
    const padX = (box[2] - box[0]) * 0.35, padY = (box[3] - box[1]) * 0.12;
    const left = Math.max(0, Math.floor((box[0] - padX) * width)), top = Math.max(0, Math.floor((box[1] - padY) * height));
    const right = Math.min(width, Math.ceil((box[2] + padX) * width)), bottom = Math.min(height, Math.ceil((box[3] + padY) * height));
    const jpeg = await sharp(image).extract({ left, top, width: right - left, height: bottom - top }).resize({ height: 240, width: 200, fit: "inside" }).jpeg({ quality: 82 }).toBuffer();
    return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  } catch { return undefined; }
}

export function sourceFor(matchId: string, videoSourceId: string, playerId: string) {
  const state = getSportState();
  const video = state.videoSources.find((row) => row.id === videoSourceId && row.matchId === matchId);
  if (!video?.storagePath) throw new Error("Match video not found");
  if (!state.players.some((row) => row.id === playerId)) throw new Error("Player not found");
  const follows = state.follows.filter((row) => row.videoSourceId === videoSourceId && row.playerId === playerId).sort((a, b) => a.startSec - b.startSec);
  return { state, video: { ...video, storagePath: video.storagePath }, follows };
}

const middle = (rows: number[]) => [...rows].sort((a, b) => a - b)[Math.floor(rows.length / 2)]!;

export type Candidate = { detectionId: string; bbox: Box };
/** Likeliest first. Position only helps for a few seconds; after that the player could be anywhere. */
export function rankCandidates<T extends Candidate>(
  people: (T & { shirt?: TrackAppearance })[],
  last: { box: Box; shirt?: TrackAppearance; secondsAgo: number },
  aspect = 16 / 9,
): T[] {
  const tall = last.box[3] - last.box[1];
  const score = (row: T & { shirt?: TrackAppearance }) => {
    const shirt = shirtDistance(row.shirt, last.shirt) ?? 0.5;
    const size = Math.min(1, Math.abs(Math.log((row.bbox[3] - row.bbox[1]) / tall)));
    const away = Math.hypot((row.bbox[0] + row.bbox[2] - last.box[0] - last.box[2]) / 2 * aspect, (row.bbox[1] + row.bbox[3] - last.box[1] - last.box[3]) / 2) / tall;
    const near = Math.max(0, 1 - last.secondsAgo / 6);
    return shirt * 2 + size * 0.5 + Math.min(1, away / 6) * near * 1.5;
  };
  return people.map((row) => ({ row, at: score(row) })).sort((a, b) => a.at - b.at).map(({ row }) => row);
}

export type WhoIsIt = {
  tSec: number;
  people: { detectionId: string; bbox: Box; picture: string }[];
};
/** Teammates look alike to the app, so show about a whole team. */
export const WHO_SHOWN = 12;

/** People on the first analysed picture at or after `fromSec` where the player is not already known. */
export async function whoIsIt(input: { matchId: string; videoSourceId: string; playerId: string; fromSec: number }): Promise<WhoIsIt | null> {
  if (!Number.isFinite(input.fromSec) || input.fromSec < 0) throw new Error("Choose a moment in the video.");
  const { state, video, follows } = sourceFor(input.matchId, input.videoSourceId, input.playerId);
  const reference = follows.filter((row) => row.startSec <= input.fromSec).at(-1) ?? follows[0];
  if (!reference) throw new Error("Follow the player once first.");
  const known = (t: number) => follows.some((row) => t >= row.startSec - 0.1 && t <= row.endSec + 0.1);
  const rows = state.detections.filter((row) => row.videoSourceId === video.id && row.tSec >= input.fromSec - 0.001 && !known(row.tSec));
  if (!rows.length) return null;
  const tSec = rows.reduce((best, row) => Math.min(best, row.tSec), Infinity);
  // The last second before a loss is often half hidden, so the shirt is read a little earlier.
  const clear = reference.path.filter((row) => row[0] <= reference.endSec - 1);
  const pool = clear.length ? clear : reference.path;
  const picks = [...new Set([pool.at(-1)!, pool[Math.floor(pool.length / 2)]!, pool[Math.floor(pool.length / 4)]!])];
  const [image, ...earlier] = await Promise.all([frameAt(video.storagePath, tSec), ...picks.map((row) => frameAt(video.storagePath, row[0]))]);
  if (!image) throw new Error("That part of the video could not be read.");
  const shirt = averageShirt(await Promise.all(picks.map((row, i) => (earlier[i] ? torsoHistogram(earlier[i]!, [row[1], row[2], row[3], row[4]]) : undefined))));
  const end = reference.path.at(-1)!;
  const recent = pool.slice(-8);
  const [cx, bottom] = [(end[1] + end[3]) / 2, end[4]];
  const [w, h] = [middle(recent.map((row) => row[3] - row[1])), middle(recent.map((row) => row[4] - row[2]))];
  const people = await Promise.all(rows.filter((row) => row.tSec === tSec).map(async (row) => ({ detectionId: row.id, bbox: row.bbox, shirt: await torsoHistogram(image, row.bbox) })));
  const ranked = rankCandidates(people, { box: [cx - w / 2, bottom - h, cx + w / 2, bottom], shirt, secondsAgo: Math.abs(tSec - reference.endSec) }, video.width && video.height ? video.width / video.height : undefined);
  const shown = await Promise.all(ranked.slice(0, WHO_SHOWN).map(async ({ detectionId, bbox }) => ({ detectionId, bbox, picture: await cropOf(image, bbox) })));
  return { tSec, people: shown.flatMap((row) => (row.picture ? [{ ...row, picture: row.picture }] : [])) };
}

type Other = { tSec: number; bbox: Box };
export type BallStory = { startSec: number; endSec: number; from: Other[]; to: Other[]; at: Other };
/** The ball has to be seen next to somebody else this soon before or after. */
const HANDOVER_SEC = 2.5;

/** For each time the ball was by the player: who seemed to have it just before and just after. */
export function ballStories(follows: PlayerFollow[], balls: BallDetection[], people: PlayerDetection[], aspect = 16 / 9): BallStory[] {
  const videos = new Set(follows.map((row) => row.videoSourceId));
  const byTime = new Map<number, BallDetection[]>();
  for (const ball of balls) if (videos.has(ball.videoSourceId) && ball.observed && !ball.predicted && ball.bbox) byTime.set(ball.tSec, [...(byTime.get(ball.tSec) ?? []), ball]);
  const times = [...byTime.keys()].sort((a, b) => a - b);
  const peopleAt = new Map<number, PlayerDetection[]>();
  for (const row of people) if (byTime.has(row.tSec) && videos.has(row.videoSourceId)) peopleAt.set(row.tSec, [...(peopleAt.get(row.tSec) ?? []), row]);
  const mineAt = (t: number): Box | undefined => {
    const follow = follows.find((row) => t >= row.startSec - 0.15 && t <= row.endSec + 0.15);
    const at = follow?.path.reduce((best, row) => (Math.abs(row[0] - t) < Math.abs(best[0] - t) ? row : best));
    return at && Math.abs(at[0] - t) <= 0.3 ? [at[1], at[2], at[3], at[4]] : undefined;
  };
  /** The one person clearly at the ball. Two balls in one picture means at least one is wrong, so nobody. */
  const holder = (t: number): Other | undefined => {
    const seen = byTime.get(t)!;
    if (seen.length !== 1) return undefined;
    const b = seen[0]!.bbox!, bx = (b[0] + b[2]) / 2, by = (b[1] + b[3]) / 2, mine = mineAt(t);
    const near = (peopleAt.get(t) ?? [])
      .filter((row) => { const x = (row.bbox[0] + row.bbox[2]) / 2, y = (row.bbox[1] + row.bbox[3]) / 2; return !mine || !(x > mine[0] && x < mine[2] && y > mine[1] && y < mine[3]); })
      .map((row) => ({ row, reach: Math.hypot((bx - (row.bbox[0] + row.bbox[2]) / 2) * aspect, by - row.bbox[3]) / (row.bbox[3] - row.bbox[1]) }))
      .sort((a, z) => a.reach - z.reach)[0];
    return near && near.reach <= 0.9 ? { tSec: t, bbox: near.row.bbox } : undefined;
  };
  return ballNearPlayer(follows, balls, people, aspect).map(({ startSec, endSec }) => {
    const before = times.filter((t) => t < startSec && t >= startSec - HANDOVER_SEC).reverse();
    const after = times.filter((t) => t > endSec && t <= endSec + HANDOVER_SEC);
    const two = (list: number[]) => list.flatMap((t) => holder(t) ?? []).slice(0, 2);
    return { startSec, endSec, from: two(before), to: two(after), at: { tSec: endSec, bbox: mineAt(endSec)! } };
  });
}

export type Team = "SAME" | "OTHER" | "UNKNOWN";
/** One sighting is often a ball passing somebody by. Two that agree are worth a guess. */
export function agree(teams: Team[]): Team | undefined {
  return teams.length ? (teams.length === 2 && teams[0] === teams[1] ? teams[0] : "UNKNOWN") : undefined;
}
export type PlaySuggestion = {
  id: string;
  startSec: number;
  endSec: number;
  type: EventType;
  result?: EventResult;
  /** LIKELY when two sightings agreed on a clearly told apart shirt. Never a measured probability. */
  sure: "LIKELY" | "UNSURE";
  seen: string;
};

export function guessPlay(from: Team | undefined, to: Team | undefined): Pick<PlaySuggestion, "type" | "result" | "sure" | "seen"> {
  if (to === "SAME") return { type: "PASS", result: "COMPLETED", sure: "LIKELY", seen: "Then the ball was with someone in the same colour shirt." };
  if (from === "OTHER" && to !== "OTHER") return { type: "INTERCEPTION", sure: "UNSURE", seen: "Just before, the ball was with someone in a different colour shirt." };
  if (to === "OTHER") return { type: "TURNOVER", sure: "LIKELY", seen: "Then the ball was with someone in a different colour shirt." };
  return { type: "TOUCH", sure: "UNSURE", seen: to ? "Then the ball may have gone to someone else. It was not clear who." : "The ball was right by them." };
}

const shirts = new Map<string, Promise<TrackAppearance | undefined>>();
function shirtAt(video: { id: string; storagePath: string; analysisRunId?: string }, who: Other) {
  const key = `${video.id}|${video.analysisRunId ?? ""}|${who.tSec}|${who.bbox.join()}`;
  if (!shirts.has(key)) {
    if (shirts.size > 2_000) shirts.clear();
    shirts.set(key, frameAt(video.storagePath, who.tSec).then((image) => (image ? torsoHistogram(image, who.bbox) : undefined)));
  }
  return shirts.get(key)!;
}

export const SUGGESTIONS_SHOWN = 8;

/** The next few unanswered suggestions, in video order. Nothing is counted until a person confirms it. */
export async function suggestPlays(input: { matchId: string; videoSourceId: string; playerId: string }): Promise<{ suggestions: PlaySuggestion[]; left: number }> {
  const { state, video, follows } = sourceFor(input.matchId, input.videoSourceId, input.playerId);
  const answered = state.suggestionDecisions.filter((row) => row.videoSourceId === video.id && row.playerId === input.playerId);
  const tapped = state.events.filter((row) => row.matchId === input.matchId && !row.rejected && (row.fromPlayerId === input.playerId || row.toPlayerId === input.playerId));
  const open = ballStories(follows, state.ballDetections, state.detections, video.width && video.height ? video.width / video.height : undefined).filter(
    (story) => !answered.some((row) => row.tSec >= story.startSec - 0.5 && row.tSec <= story.endSec + 0.5) && !tapped.some((row) => row.startSec >= story.startSec - 1.5 && row.startSec <= story.endSec + 2.5),
  );
  const suggestions: PlaySuggestion[] = [];
  for (const story of open.slice(0, SUGGESTIONS_SHOWN)) {
    const mine = await shirtAt(video, story.at);
    const team = async (who: Other): Promise<Team> => {
      const shirt = await shirtAt(video, who);
      const apart = shirtDistance(mine, shirt);
      return apart === undefined ? "UNKNOWN" : apart <= SAME_SHIRT ? "SAME" : apart >= OTHER_SHIRT ? "OTHER" : "UNKNOWN";
    };
    suggestions.push({ id: `${video.id}:${story.endSec}`, startSec: story.startSec, endSec: story.endSec, ...guessPlay(agree(await Promise.all(story.from.map(team))), agree(await Promise.all(story.to.map(team)))) });
  }
  return { suggestions, left: open.length };
}

/** The person's answer. A play is written only with the type they chose, never the app's guess on its own. */
export function answerSuggestion(input: { matchId: string; videoSourceId: string; playerId: string; tSec: number; teamId?: string; play?: { type: EventType; result?: EventResult } }): MatchEvent | undefined {
  if (!Number.isFinite(input.tSec) || input.tSec < 0) throw new Error("Choose a moment in the video.");
  sourceFor(input.matchId, input.videoSourceId, input.playerId);
  const event = input.play
    ? recordCoachEvent({ matchId: input.matchId, type: input.play.type, result: input.play.result, startSec: input.tSec, teamId: input.teamId, note: "Suggested by VIGIL, checked by a person.", ...(input.play.type === "INTERCEPTION" ? { toPlayerId: input.playerId } : { fromPlayerId: input.playerId }) })
    : undefined;
  mutateSport((state) => {
    state.suggestionDecisions.push({ id: `sug:${randomUUID()}`, matchId: input.matchId, videoSourceId: input.videoSourceId, playerId: input.playerId, tSec: input.tSec, decision: event ? "CONFIRMED" : "DISMISSED", eventId: event?.id, createdAt: new Date().toISOString() });
  });
  return event;
}
