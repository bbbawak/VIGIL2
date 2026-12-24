import { SPORT_ENTITY_COLLECTION } from "./vigil-reuse";

export type MarengoCandidateWindow = {
  origin: "MARENGO_ENTITY";
  entityId: string;
  query: string;
  startSec: number;
  endSec: number;
  score?: number;
  note: string;
};

export type SportMarengoClient = {
  available(): boolean;
  ensureEntityCollection(name: string): Promise<string>;
  createEntity(collectionId: string, name: string, imageB64: string): Promise<{ entityId: string }>;
  searchEntity(input: { entityId: string; action?: string; indexedAssetIds?: string[] }): Promise<MarengoCandidateWindow[]>;
};

export function composeEntityQuery(entityId: string, action?: string) {
  const handle = `<@${entityId}>`;
  return action?.trim() ? `${handle} ${action.trim()}` : handle;
}

export async function registerPlayerEntity(
  client: SportMarengoClient,
  name: string,
  imageB64: string,
): Promise<{ entityId: string } | { unavailable: true; note: string }> {
  if (!client.available()) {
    return { unavailable: true, note: "Marengo Entity Search is unavailable. Identity falls back to jersey/track/ReID evidence." };
  }
  const collectionId = await client.ensureEntityCollection(SPORT_ENTITY_COLLECTION);
  return client.createEntity(collectionId, name, imageB64);
}

export async function searchPlayerCandidate(
  client: SportMarengoClient,
  entityId: string,
  action?: string,
): Promise<MarengoCandidateWindow[] | { unavailable: true; note: string }> {
  if (!client.available()) {
    return { unavailable: true, note: "Marengo unavailable. Do not invent player appearances." };
  }
  const windows = await client.searchEntity({ entityId, action });
  return windows.map((window) => ({
    ...window,
    origin: "MARENGO_ENTITY",
    query: composeEntityQuery(entityId, action),
    note: "Candidate retrieval window. Not a track, not a completed event, not identity authority.",
  }));
}
