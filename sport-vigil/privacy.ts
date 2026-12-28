/** Deleting and exporting, always for the signed-in family only (see family.ts). */
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { forgetAnalysis } from "./analysis-jobs";
import { forgetDeepReview } from "./deep-review";
import { forgetGallery } from "./player-gallery";
import { getSportState, mutateSport } from "./store";
import type { SportState } from "./types";
import { sportUploadDir } from "./uploads";

type Row = { id?: string; matchId?: string; playerId?: string };
/** Only files inside this family's own upload folder are ever removed. */
function removeFiles(files: (string | undefined)[]) {
  const root = path.resolve(sportUploadDir()) + path.sep;
  for (const file of files) if (file && path.resolve(file).startsWith(root)) rmSync(file, { force: true });
}
function dropRows(state: SportState, gone: (row: Row) => boolean) {
  const lists = state as unknown as Record<string, Row[]>;
  for (const key of Object.keys(lists)) if (Array.isArray(lists[key])) lists[key] = lists[key]!.filter((row) => !gone(row));
}
function dropLoose(state: SportState) {
  const watched = new Set(state.observations.map((row) => row.id));
  state.drills = state.drills.filter((row) => row.observationIds.every((id) => watched.has(id)));
  const boxes = new Set(state.detections.map((row) => row.id)), photos = new Set(state.playerPhotos.map((row) => row.id));
  state.reidEmbeddings = state.reidEmbeddings.filter((row) => (row.ref.kind === "detection" ? boxes.has(row.ref.detectionId) : photos.has(row.ref.photoId)));
}

/** Pieces of unfinished uploads, and the name of the file that was sent. */
function removeUploadPieces(matchId: string) {
  const root = path.join(sportUploadDir(), ".resumable");
  if (!existsSync(root)) return;
  for (const name of readdirSync(root)) {
    const file = path.join(root, name, "session.json");
    if (existsSync(file) && (JSON.parse(readFileSync(file, "utf8")) as { matchId?: string }).matchId === matchId) rmSync(path.join(root, name), { recursive: true, force: true });
  }
}

/** The recording, everything measured from it, its plays, its highlights and any running work. */
export function deleteMatch(matchId: string) {
  const before = getSportState();
  if (!before.matches.some((row) => row.id === matchId)) throw new Error("Match not found.");
  const videos = before.videoSources.filter((row) => row.matchId === matchId);
  for (const video of videos) { forgetAnalysis(video.id); forgetDeepReview(video.id); forgetGallery(video.id); }
  const files = mutateSport((state) => {
    const out = [...state.videoSources.filter((row) => row.matchId === matchId).map((row) => row.storagePath), ...state.reels.filter((row) => row.matchId === matchId).map((row) => row.outputPath)];
    dropRows(state, (row) => row.matchId === matchId);
    state.matches = state.matches.filter((row) => row.id !== matchId);
    dropLoose(state);
    return out;
  });
  removeFiles(files);
  removeUploadPieces(matchId);
}

/** A player's name, photos, follows, stats, notes and highlights. Match recordings stay; delete the match to remove those. */
export function deletePlayer(playerId: string) {
  if (!getSportState().players.some((row) => row.id === playerId)) throw new Error("Player not found.");
  const files = mutateSport((state) => {
    const out = [...state.playerPhotos.filter((row) => row.playerId === playerId).map((row) => row.path), ...state.reels.filter((row) => row.playerId === playerId).map((row) => row.outputPath)];
    const events = new Set(state.events.filter((row) => row.fromPlayerId === playerId || (row.toPlayerId === playerId && !row.fromPlayerId)).map((row) => row.id));
    const evidence = new Set(state.events.filter((row) => events.has(row.id)).flatMap((row) => row.evidenceIds));
    state.evidence = state.evidence.filter((row) => !evidence.has(row.id));
    state.events = state.events.filter((row) => !events.has(row.id));
    for (const row of state.events) if (row.toPlayerId === playerId) delete row.toPlayerId;
    for (const row of state.videoSources) if (row.captureTarget?.playerId === playerId) delete row.captureTarget;
    dropRows(state, (row) => row.playerId === playerId);
    state.players = state.players.filter((row) => row.id !== playerId);
    dropLoose(state);
    return out;
  });
  removeFiles(files);
}

export function storageUsed(folder = sportUploadDir()): number {
  if (!existsSync(folder)) return 0;
  return readdirSync(folder, { withFileTypes: true }).reduce((sum, row) => {
    const at = path.join(folder, row.name);
    return sum + (row.isDirectory() ? storageUsed(at) : row.isFile() ? lstatSync(at).size : 0);
  }, 0);
}

/** Everything typed, tapped or measured, without file paths. Recordings and highlights download from the app. */
export function exportData() {
  const { detections, ballDetections, tracks, reidEmbeddings, ...state } = getSportState();
  return {
    exportedAt: new Date().toISOString(),
    note: "Detected boxes are left out. They are temporary measurements and name nobody.",
    counts: { detections: detections.length, ballDetections: ballDetections.length, tracks: tracks.length, reidEmbeddings: reidEmbeddings.length },
    ...state,
    videoSources: state.videoSources.map((row) => ({ ...row, storagePath: undefined })),
    playerPhotos: state.playerPhotos.map((row) => ({ ...row, path: undefined })),
    reels: state.reels.map((row) => ({ ...row, outputPath: undefined })),
  };
}

/** Matches whose recording was added longer ago than the family chose to keep. */
export function expireMatches(days: number, now = Date.now()): string[] {
  const state = getSportState();
  const old = state.matches.filter((match) => {
    const videos = state.videoSources.filter((row) => row.matchId === match.id && row.storagePath);
    return videos.length > 0 && videos.every((row) => now - Date.parse(row.createdAt) > days * 24 * 60 * 60_000);
  });
  for (const match of old) deleteMatch(match.id);
  return old.map((row) => row.id);
}
