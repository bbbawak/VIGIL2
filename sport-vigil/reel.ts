import { execFile } from "child_process";
import { randomUUID } from "crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { promisify } from "util";
import { probeVideo } from "./decode";
import { buildPlayerGame, type PlayerGame } from "./player-game";
import { getSportState, mutateSport } from "./store";
import type { CoachMark, CoachMarkKind, HighlightReel, MatchEvent, ReelClip, ReelKind } from "./types";
import { sportUploadDir } from "./uploads";

const run = promisify(execFile);

/** Lead-in and tail for machine clips. Never extended past the locked stretch. */
export const MACHINE_ROLL_SEC = 1.5;
/** Lead-in and tail for coach-marked clips. The coach chose the moment, so only the video bounds apply. */
export const MARK_ROLL_SEC = 1;
export const MIN_CLIP_SEC = 1;
export const SIXTY_CAP_SEC = 60;
const TITLE_SEC = 2.5;

const MARK_LABEL: Record<CoachMarkKind, string> = {
  GOOD_DECISION: "Good decision",
  REVIEW: "Review this",
  GREAT_EXAMPLE: "Great example",
  WORK_ON: "Work on this",
};

const MARK_RANK: Record<CoachMarkKind, number> = { GREAT_EXAMPLE: 0, GOOD_DECISION: 1, WORK_ON: 2, REVIEW: 3 };

function markClip(mark: CoachMark, durationSec: number | undefined, caption: boolean): ReelClip {
  const end = durationSec ? Math.min(durationSec, mark.endSec + MARK_ROLL_SEC) : mark.endSec + MARK_ROLL_SEC;
  return {
    startSec: Math.max(0, mark.startSec - MARK_ROLL_SEC),
    endSec: end,
    source: "COACH_MARK",
    refId: mark.id,
    caption: caption ? [MARK_LABEL[mark.kind], mark.note].filter(Boolean).join(" · ") : undefined,
  };
}

/** A tap lands just after the play, so the clip mostly looks back. */
function playClip(play: MatchEvent, durationSec: number | undefined): (ReelClip & { rank: number }) | undefined {
  const [caption, rank] =
    play.type === "GOAL" || play.result === "GOAL" ? ["Goal", 0]
    : play.type === "SHOT" && play.result === "ON_TARGET" ? ["Shot on target", 1]
    : play.type === "SAVE" ? ["Save", 1]
    : play.type === "INTERCEPTION" ? ["Interception", 2]
    : play.type === "TACKLE" ? ["Tackle", 2]
    : [undefined, 9] as const;
  if (!caption) return undefined;
  const clip = { startSec: Math.max(0, play.startSec - 5), endSec: Math.min(durationSec ?? Infinity, play.startSec + 2) };
  return clip.endSec - clip.startSec >= MIN_CLIP_SEC ? { ...clip, source: "PLAY", refId: play.id, caption, rank: Number(rank) } : undefined;
}

function inside(stretch: { startSec: number; endSec: number }, startSec: number, endSec: number) {
  return { startSec: Math.max(stretch.startSec, startSec), endSec: Math.min(stretch.endSec, endSec) };
}

/** Machine clips always sit inside a LOCKED stretch. A possible episode is never film of the player. */
function machineClips(game: PlayerGame): { stretches: ReelClip[]; moments: ReelClip[] } {
  const stretches = game.stretches
    .filter((row) => row.endSec - row.startSec >= MIN_CLIP_SEC)
    .map((row) => ({ startSec: row.startSec, endSec: row.endSec, source: "LOCKED_STRETCH" as const, refId: row.trackIds.join(",") }));
  const moments: ReelClip[] = [];
  for (const row of game.moments.filter((item) => item.presence === "LOCKED_PRESENT")) {
    for (const stretch of game.stretches) {
      const clip = inside(stretch, row.startSec - MACHINE_ROLL_SEC, row.endSec + MACHINE_ROLL_SEC);
      if (clip.endSec - clip.startSec >= MIN_CLIP_SEC) {
        moments.push({ ...clip, source: "MOMENT_PRESENT", refId: row.momentId, caption: `${row.label} moment` });
      }
    }
  }
  return { stretches, moments };
}

const SOURCE_PRIORITY: Record<ReelClip["source"], number> = { PLAY: 3, COACH_MARK: 2, MOMENT_PRESENT: 1, LOCKED_STRETCH: 0 };

function sameLabel(a: ReelClip, b: ReelClip) {
  return a.source === b.source && a.refId === b.refId && a.caption === b.caption;
}

/**
 * Overlapping clips share footage once. Each second keeps the label of the clip that owns it: a coach mark
 * over a machine moment over a locked stretch, and the later-starting clip on a tie. A caption never
 * spreads over another clip's time, and machine clips never grow past their own coverage.
 */
function mergeClips(clips: ReelClip[]): ReelClip[] {
  const cuts = [...new Set(clips.flatMap((clip) => [clip.startSec, clip.endSec]))].sort((a, b) => a - b);
  const painted: ReelClip[] = [];
  for (let index = 0; index < cuts.length - 1; index += 1) {
    const [from, to] = [cuts[index], cuts[index + 1]];
    const owner = clips
      .filter((clip) => clip.startSec <= from && clip.endSec >= to)
      .sort((a, b) => SOURCE_PRIORITY[b.source] - SOURCE_PRIORITY[a.source] || b.startSec - a.startSec)[0];
    if (!owner) continue;
    const last = painted[painted.length - 1];
    if (last && last.endSec === from && sameLabel(last, owner)) last.endSec = to;
    else painted.push({ ...owner, startSec: from, endSec: to });
  }
  const out: ReelClip[] = [];
  for (let index = 0; index < painted.length; index += 1) {
    const clip = painted[index];
    if (clip.endSec - clip.startSec >= MIN_CLIP_SEC) {
      out.push(clip);
      continue;
    }
    const prev = out[out.length - 1];
    const next = painted[index + 1];
    if (prev && prev.endSec === clip.startSec && prev.source === "COACH_MARK") prev.endSec = clip.endSec;
    else if (next && next.startSec === clip.endSec && next.source === "COACH_MARK") next.startSec = clip.startSec;
  }
  return out;
}

export function planReelFrom(game: PlayerGame, kind: ReelKind): { clips: ReelClip[]; note: string } {
  const machine = machineClips(game);
  const marks = game.marks;
  const ranked = game.plays.flatMap((row) => playClip(row, game.durationSec) ?? []).sort((a, b) => a.rank - b.rank || a.startSec - b.startSec);
  const plays: ReelClip[] = ranked.map(({ startSec, endSec, source, refId, caption }) => ({ startSec, endSec, source, refId, caption }));
  let clips: ReelClip[] = [];
  if (kind === "BEST") {
    clips = mergeClips([
      ...plays,
      ...marks.filter((row) => row.kind === "GREAT_EXAMPLE" || row.kind === "GOOD_DECISION").map((row) => markClip(row, game.durationSec, true)),
    ]);
  } else if (kind === "COACH") {
    clips = mergeClips(marks.map((row) => markClip(row, game.durationSec, true)));
  } else if (kind === "SIXTY") {
    const order = [
      ...plays,
      ...[...marks]
        .filter((row) => row.kind === "GREAT_EXAMPLE" || row.kind === "GOOD_DECISION")
        .sort((a, b) => MARK_RANK[a.kind] - MARK_RANK[b.kind])
        .map((row) => markClip(row, game.durationSec, true)),
      ...machine.moments,
      ...machine.stretches,
    ];
    let total = 0;
    const picked: ReelClip[] = [];
    for (const clip of order) {
      if (total >= SIXTY_CAP_SEC) break;
      const room = SIXTY_CAP_SEC - total;
      const length = clip.endSec - clip.startSec;
      const trimmed = length > room ? { ...clip, endSec: clip.startSec + room } : clip;
      if (trimmed.endSec - trimmed.startSec < MIN_CLIP_SEC) continue;
      if (picked.some((row) => row.startSec < trimmed.endSec && trimmed.startSec < row.endSec)) continue;
      picked.push(trimmed);
      total += trimmed.endSec - trimmed.startSec;
    }
    clips = picked.sort((a, b) => a.startSec - b.startSec);
  } else {
    const withMarks = marks
      .filter((row) => kind === "GAME_REEL" || row.kind === "GREAT_EXAMPLE" || row.kind === "GOOD_DECISION")
      .map((row) => markClip(row, game.durationSec, kind === "GAME_REEL"));
    clips = mergeClips([...machine.stretches, ...machine.moments, ...withMarks, ...plays]);
    if (kind === "RECRUITING") {
      const joined: ReelClip[] = [];
      for (const clip of clips) {
        const last = joined[joined.length - 1];
        const machine = (row: ReelClip) => row.source !== "COACH_MARK" && row.source !== "PLAY";
        if (last && last.endSec === clip.startSec && machine(last) && machine(clip)) last.endSec = clip.endSec;
        else joined.push({ ...clip });
      }
      clips = joined.map((clip, index) => ({ ...clip, caption: `Clip ${index + 1}` }));
    }
  }
  const total = clips.reduce((sum, clip) => sum + (clip.endSec - clip.startSec), 0);
  const note = clips.length
    ? `${clips.length} clip${clips.length === 1 ? "" : "s"}, ${total.toFixed(1)}s. Only stretches where the player is locked, and moments a coach marked${clips.some((clip) => clip.source === "PLAY") ? " or a viewer tapped" : ""}.`
    : kind === "BEST" || kind === "COACH"
      ? "No coach marks yet. This reel is built only from coach marks."
      : "No locked stretch is long enough for a clip, and no coach marks yet.";
  return { clips, note };
}

export function planReel(matchId: string, playerId: string, kind: ReelKind): HighlightReel {
  const game = buildPlayerGame(matchId, playerId);
  if (!game.videoSourceId) throw new Error("This match has no video.");
  const planned = planReelFrom(game, kind);
  const reel: HighlightReel = {
    id: `reel:${randomUUID()}`,
    matchId,
    videoSourceId: game.videoSourceId,
    playerId,
    kind,
    clips: planned.clips,
    status: "planned",
    note: planned.note,
    createdAt: new Date().toISOString(),
  };
  mutateSport((state) => {
    state.reels = [...(state.reels ?? []), reel];
  });
  return reel;
}

export function reelDir() {
  return path.join(sportUploadDir(), "reels");
}

function fontFile() {
  for (const candidate of ["/System/Library/Fonts/Supplemental/Arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"]) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

function escapeFilterPath(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

/** Trim each clip from the source, add a title card and captions, concatenate. Video only. */
export async function renderReel(reelId: string): Promise<HighlightReel> {
  const state = getSportState();
  const reel = (state.reels ?? []).find((row) => row.id === reelId);
  if (!reel) throw new Error("That reel does not exist.");
  const video = state.videoSources.find((row) => row.id === reel.videoSourceId);
  const player = state.players.find((row) => row.id === reel.playerId);
  if (!video?.storagePath || !existsSync(video.storagePath)) throw new Error("The match video file is missing.");
  if (!reel.clips.length) throw new Error(reel.note);

  const setStatus = (patch: Partial<HighlightReel>) =>
    mutateSport((draft) => {
      const row = (draft.reels ?? []).find((item) => item.id === reelId);
      if (row) Object.assign(row, patch);
      return row!;
    });
  setStatus({ status: "rendering" });

  const started = Date.now();
  const work = mkdtempSync(path.join(tmpdir(), "sport-reel-"));
  try {
    mkdirSync(reelDir(), { recursive: true });
    const out = path.join(reelDir(), `${reelId.replace(/[^\w.-]+/g, "_")}.mp4`);
    const font = fontFile();
    const fontArg = font ? `fontfile='${escapeFilterPath(font)}':` : "";
    const title = path.join(work, "title.txt");
    writeFileSync(title, `${player?.jerseyNumber !== undefined ? `#${player.jerseyNumber} ` : ""}${player?.displayName ?? "Player"}`);
    const sub = path.join(work, "sub.txt");
    writeFileSync(sub, `${reel.clips.length} clip${reel.clips.length === 1 ? "" : "s"} · VIGIL Sport`);

    const filters: string[] = [
      `color=c=0x0b1f14:s=1280x720:d=${TITLE_SEC}:r=30,format=yuv420p,` +
        `drawtext=${fontArg}textfile='${escapeFilterPath(title)}':fontcolor=white:fontsize=64:x=(w-text_w)/2:y=(h-text_h)/2-30,` +
        `drawtext=${fontArg}textfile='${escapeFilterPath(sub)}':fontcolor=0x9fe3b8:fontsize=30:x=(w-text_w)/2:y=(h/2)+50[title]`,
    ];
    const labels = ["[title]"];
    reel.clips.forEach((clip, index) => {
      let chain =
        `[0:v]trim=start=${clip.startSec.toFixed(3)}:end=${clip.endSec.toFixed(3)},setpts=PTS-STARTPTS,` +
        `scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,fps=30,format=yuv420p`;
      if (clip.caption) {
        const file = path.join(work, `cap-${index}.txt`);
        writeFileSync(file, clip.caption);
        chain += `,drawtext=${fontArg}textfile='${escapeFilterPath(file)}':fontcolor=white:fontsize=32:box=1:boxcolor=black@0.55:boxborderw=12:x=40:y=h-80`;
      }
      filters.push(`${chain}[c${index}]`);
      labels.push(`[c${index}]`);
    });
    filters.push(`${labels.join("")}concat=n=${labels.length}:v=1:a=0[out]`);

    await run(
      "ffmpeg",
      ["-y", "-v", "error", "-i", video.storagePath, "-filter_complex", filters.join(";"), "-map", "[out]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-movflags", "+faststart", "-an", out],
      { maxBuffer: 16 * 1024 * 1024, timeout: 10 * 60_000 },
    );
    const probe = probeVideo(out);
    return setStatus({ status: "ready", outputPath: out, durationSec: probe.durationSec, renderMs: Date.now() - started });
  } catch (error) {
    setStatus({ status: "failed", note: `${reel.note} Render failed: ${error instanceof Error ? error.message.slice(0, 300) : "ffmpeg error"}` });
    throw error;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
