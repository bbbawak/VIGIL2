import { randomUUID } from "crypto";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import sharp from "sharp";
import { embedCropsOnWorker, type EmbedCropsFn } from "./adapters/reid-client";
import { addPlayerReferencePhoto } from "./roster";
import { getSportState, mutateSport } from "./store";
import type { PlayerReferencePhoto, ReidEmbedding } from "./types";
import { sportUploadDir } from "./uploads";

export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
const VIEWS: PlayerReferencePhoto["view"][] = ["front", "back", "side", "running", "match_kit", "unknown"];

export function photoDir() {
  return path.join(sportUploadDir(), "photos");
}

/** Re-encode to JPEG. Location and camera metadata are dropped. A photo is a reference, never a lock. */
export async function savePlayerPhoto(input: {
  playerId: string;
  bytes: Buffer;
  view?: string;
}): Promise<PlayerReferencePhoto> {
  if (!input.bytes.length) throw new Error("The photo is empty.");
  if (input.bytes.length > MAX_PHOTO_BYTES) throw new Error("The photo is larger than 12 MB.");
  if (!getSportState().players.some((row) => row.id === input.playerId)) throw new Error("Player not found");
  let jpeg: Buffer;
  try {
    jpeg = await sharp(input.bytes).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
  } catch {
    throw new Error("That file is not an image this app can read.");
  }
  mkdirSync(photoDir(), { recursive: true });
  const file = path.join(photoDir(), `${input.playerId.replace(/[^\w.-]+/g, "_")}-${randomUUID()}.jpg`);
  writeFileSync(file, jpeg);
  const view = VIEWS.includes(input.view as PlayerReferencePhoto["view"]) ? (input.view as PlayerReferencePhoto["view"]) : "unknown";
  return addPlayerReferencePhoto({ playerId: input.playerId, path: file, view });
}

/** Store photo embeddings only from the person ReID model. Anything else is not kept. */
export async function embedPassport(playerId: string, embed: EmbedCropsFn = embedCropsOnWorker) {
  const state = getSportState();
  const have = new Set(
    (state.reidEmbeddings ?? []).flatMap((row) => (row.ref.kind === "photo" ? [row.ref.photoId] : [])),
  );
  const photos = state.playerPhotos.filter((row) => row.playerId === playerId && !have.has(row.id) && row.path.startsWith(photoDir()));
  if (!photos.length) return { stored: 0, provider: "osnet" as const, note: "Every photo already has an embedding." };
  const res = await embed(photos.map((row) => readFileSync(row.path).toString("base64")));
  if (res.provider !== "osnet") {
    return { stored: 0, provider: "UNAVAILABLE" as const, note: `Person ReID is unavailable (${res.reason}). Photos are saved without embeddings.` };
  }
  const rows: ReidEmbedding[] = [];
  res.items.forEach((item, index) => {
    if (!item.vector?.length) return;
    rows.push({
      id: `reid:${randomUUID()}`,
      ref: { kind: "photo", photoId: photos[index].id },
      playerId,
      provider: "osnet",
      model: res.model,
      vector: item.vector,
      quality: item.quality ?? "poor",
      createdAt: new Date().toISOString(),
    });
  });
  mutateSport((draft) => {
    draft.reidEmbeddings = [...(draft.reidEmbeddings ?? []), ...rows];
  });
  return {
    stored: rows.length,
    provider: "osnet" as const,
    note: "Photo embeddings are stored as reference evidence. They do not vote in rediscovery until photo-to-game matching is measured.",
  };
}

export function passportSummary(playerId: string) {
  const state = getSportState();
  const photos = state.playerPhotos.filter((row) => row.playerId === playerId);
  const photoEmbeddings = (state.reidEmbeddings ?? []).filter((row) => row.ref.kind === "photo" && row.playerId === playerId).length;
  const locks = (state.targetLocks ?? []).filter((row) => row.playerId === playerId);
  return {
    photos: photos.map((row) => ({ id: row.id, view: row.view })),
    photoEmbeddings,
    gameDayCrops: locks.reduce((sum, row) => sum + row.memoryDetectionIds.length, 0),
    matchesTapped: locks.length,
  };
}
