/**
 * A person watched a deep review and says which player it was. Only then does it count as film of them.
 * They can confirm the first part only, when the box later moved to someone else.
 */
import { getDeepReview } from "./deep-review";
import { mutateSport } from "./store";
import type { BallDetection, PlayerDetection, PlayerFollow } from "./types";

export function confirmFollow(input: { matchId: string; videoSourceId: string; playerId: string; reviewId: string; untilSec?: number }): PlayerFollow {
  const job = getDeepReview(input.matchId, input.videoSourceId);
  if (!job || job.id !== input.reviewId || job.status !== "COMPLETE") throw new Error("That review is no longer the current one. Follow the player again.");
  if (input.untilSec !== undefined && !Number.isFinite(input.untilSec)) throw new Error("Choose a moment in the video.");
  const path = (job.observations ?? [])
    .filter((row) => row.state === "FOUND" && row.box && row.t <= (input.untilSec ?? Infinity) + 0.001)
    .map((row) => [row.t, ...row.box!] as PlayerFollow["path"][number]);
  if (path.length < 2) throw new Error("There is nothing to save before this moment.");
  return mutateSport((state) => {
    if (!state.players.some((row) => row.id === input.playerId)) throw new Error("Player not found");
    const id = `follow:${job.id}`;
    const old = state.follows.find((row) => row.id === id);
    if (old && old.playerId !== input.playerId) throw new Error("This was already saved for another player. Remove it there first.");
    const row: PlayerFollow = { id, matchId: input.matchId, videoSourceId: input.videoSourceId, playerId: input.playerId, startSec: path[0][0], endSec: path[path.length - 1][0], path, createdAt: new Date().toISOString() };
    state.follows = [...state.follows.filter((item) => item.id !== id), row];
    return row;
  });
}

export function removeFollow(id: string) {
  mutateSport((state) => {
    if (!state.follows.some((row) => row.id === id)) throw new Error("That stretch was already removed.");
    state.follows = state.follows.filter((row) => row.id !== id);
  });
}

export type NearBall = { startSec: number; endSec: number };

/** Moments worth a look: a seen ball by the followed player's feet, with nobody else closer. Never a touch or a stat. */
export function ballNearPlayer(follows: PlayerFollow[], balls: BallDetection[], people: PlayerDetection[], aspect = 16 / 9): NearBall[] {
  const seen = balls.filter((ball) => ball.observed && !ball.predicted && ball.bbox);
  const wanted = new Set(seen.map((ball) => ball.tSec));
  const peopleAt = new Map<number, PlayerDetection[]>();
  for (const row of people) if (wanted.has(row.tSec)) peopleAt.set(row.tSec, [...(peopleAt.get(row.tSec) ?? []), row]);
  const times: number[] = [];
  for (const follow of follows) {
    for (const ball of seen) {
      if (ball.videoSourceId !== follow.videoSourceId || ball.tSec < follow.startSec - 0.15 || ball.tSec > follow.endSec + 0.15) continue;
      const at = follow.path.reduce((best, row) => (Math.abs(row[0] - ball.tSec) < Math.abs(best[0] - ball.tSec) ? row : best));
      if (Math.abs(at[0] - ball.tSec) > 0.15) continue;
      const [, x1, y1, x2, y2] = at, tall = y2 - y1;
      const bx = (ball.bbox![0] + ball.bbox![2]) / 2, by = (ball.bbox![1] + ball.bbox![3]) / 2;
      const reach = (box: readonly number[]) => Math.hypot((bx - (box[0] + box[2]) / 2) * aspect, by - box[3]);
      const mine = reach([x1, y1, x2, y2]);
      if (mine > tall * 0.9) continue;
      const other = (peopleAt.get(ball.tSec) ?? []).some((row) => {
        const cx = (row.bbox[0] + row.bbox[2]) / 2, cy = (row.bbox[1] + row.bbox[3]) / 2;
        const same = cx > x1 && cx < x2 && cy > y1 && cy < y2;
        return row.videoSourceId === follow.videoSourceId && !same && reach(row.bbox) < mine;
      });
      if (!other) times.push(ball.tSec);
    }
  }
  const out: NearBall[] = [];
  for (const t of [...new Set(times)].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && t - last.endSec <= 2) last.endSec = t;
    else out.push({ startSec: t, endSec: t });
  }
  return out;
}
