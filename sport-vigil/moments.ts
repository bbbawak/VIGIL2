import { randomUUID } from "crypto";
import { sportsMarengoRequest, SPORT_MARENGO_INDEX } from "./adapters/marengo-sports";
import { getSportState, mutateSport } from "./store";
import type { SportMoment, VideoSource } from "./types";

/** Registered retrievals. Each string is sent to Marengo unchanged. None of these is an event. */
export const MOMENT_CATALOG = [
  { id: "pass", label: "Pass", query: "player passing the soccer ball to a teammate" },
  { id: "dribble", label: "Dribble", query: "player dribbling the soccer ball" },
  { id: "corner", label: "Corner", query: "player taking a corner kick" },
  { id: "shot", label: "Shot", query: "player shooting the soccer ball toward the goal" },
  { id: "dive", label: "Keeper dive", query: "goalkeeper diving" },
  { id: "celebration", label: "Celebration", query: "soccer players celebrating a goal" },
] as const;

export type MomentHit = { start: number; end: number; rank?: number };

export type MomentSearchClient = {
  available(): boolean;
  ensureNamedIndex(name: string): Promise<string>;
  createAsset(storagePath: string, filename: string): Promise<{ assetId: string; status: string }>;
  retrieveAsset(assetId: string): Promise<{ status: string; error?: string }>;
  createIndexedAssetOn(
    indexId: string,
    assetId: string,
    metadata?: Record<string, string | number | boolean>,
  ): Promise<{ indexedAssetId: string; status: string }>;
  retrieveIndexedAssetOn(indexId: string, indexedAssetId: string): Promise<{ status: string; error?: string }>;
  searchPage(input: {
    rawUserQuery: string;
    queryText: string;
    searchRequestId: string;
    indexId: string;
    indexedAssetIds: string[];
    searchOptions: Array<"visual">;
    pageLimit: number;
  }): Promise<{ state: string; hits: MomentHit[]; sentQuery: string; error?: string }>;
};

export function momentsFromHits(input: {
  matchId: string;
  videoSourceId: string;
  label: string;
  query: string;
  hits: MomentHit[];
}): SportMoment[] {
  const request = sportsMarengoRequest({ action: input.query });
  return input.hits
    .filter((hit) => hit.end > hit.start || hit.end === hit.start)
    .slice(0, 3)
    .map((hit) => ({
      id: `moment:${randomUUID()}`,
      matchId: input.matchId,
      videoSourceId: input.videoSourceId,
      label: input.label,
      query: request.sentQuery,
      startSec: hit.start,
      endSec: Math.max(hit.end, hit.start),
      rank: hit.rank,
      origin: "MARENGO_SEARCH" as const,
      note: "Candidate clip. Not a pass, shot, goal, or named player.",
    }));
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function untilReady(
  read: () => Promise<{ status: string; error?: string }>,
  maxPolls: number,
  pauseMs: number,
): Promise<{ ready: boolean; error?: string }> {
  for (let attempt = 0; attempt < maxPolls; attempt += 1) {
    const status = await read();
    if (status.status === "ready") return { ready: true };
    if (status.status === "failed") return { ready: false, error: status.error ?? "Marengo indexing failed" };
    if (attempt < maxPolls - 1) await sleep(pauseMs);
  }
  return { ready: false };
}

/**
 * Index the match on the sports Marengo index and retrieve candidate clips.
 * Does not write events or statistics.
 */
export async function collectMatchMoments(
  matchId: string,
  videoSourceId: string,
  client: MomentSearchClient,
  options?: { maxPolls?: number; pauseMs?: number },
): Promise<{ status: "ready" | "indexing" | "unavailable" | "refused"; note: string; moments: SportMoment[] }> {
  const video = getSportState().videoSources.find((row) => row.id === videoSourceId && row.matchId === matchId);
  const finish = (status: "ready" | "unavailable" | "refused", note: string, moments: SportMoment[]) => {
    mutateSport((state) => {
      const row = state.videoSources.find((item) => item.id === videoSourceId);
      if (row) row.momentSearch = { status, at: new Date().toISOString() };
    });
    return { status, note, moments };
  };
  if (!video) return { status: "refused", note: "Match video not found.", moments: [] };
  if (/synthetic/i.test(video.label)) {
    return finish("refused", "The synthetic pitch clip is not a match. Moment search stays off.", []);
  }
  if (!video.storagePath) return finish("refused", "Upload a match video first.", []);
  if (!client.available()) {
    return finish("unavailable", "Marengo is unavailable. No moments were invented.", []);
  }

  const maxPolls = options?.maxPolls ?? 20;
  const pauseMs = options?.pauseMs ?? 3000;
  const indexId = video.marengoIndexId || (await client.ensureNamedIndex(SPORT_MARENGO_INDEX));
  if (indexId !== video.marengoIndexId) {
    mutateSport((state) => {
      const row = state.videoSources.find((item) => item.id === videoSourceId);
      if (row) row.marengoIndexId = indexId;
    });
  }

  let assetId = video.marengoAssetId;
  if (!assetId) {
    const created = await client.createAsset(video.storagePath, video.label || "match.mp4");
    assetId = created.assetId;
    mutateSport((state) => {
      const row = state.videoSources.find((item) => item.id === videoSourceId);
      if (row) row.marengoAssetId = assetId;
    });
  }
  const asset = await untilReady(() => client.retrieveAsset(assetId!), maxPolls, pauseMs);
  if (!asset.ready) {
    return { status: "indexing", note: asset.error ?? "Marengo is still preparing the video. Try again in a minute.", moments: [] };
  }

  let indexedId = getSportState().videoSources.find((row) => row.id === videoSourceId)?.marengoIndexedAssetId;
  if (!indexedId) {
    const indexed = await client.createIndexedAssetOn(indexId, assetId, { domain: "sport-vigil", matchId });
    indexedId = indexed.indexedAssetId;
    mutateSport((state) => {
      const row = state.videoSources.find((item) => item.id === videoSourceId);
      if (row) row.marengoIndexedAssetId = indexedId;
    });
  }
  const indexed = await untilReady(() => client.retrieveIndexedAssetOn(indexId, indexedId!), maxPolls, pauseMs);
  if (!indexed.ready) {
    return { status: "indexing", note: indexed.error ?? "Marengo is still indexing this match.", moments: [] };
  }

  const moments: SportMoment[] = [];
  const sent: string[] = [];
  for (const item of MOMENT_CATALOG) {
    const request = sportsMarengoRequest({ action: item.query });
    const page = await client.searchPage({
      rawUserQuery: request.queryText,
      queryText: request.sentQuery,
      searchRequestId: `sport-moment-${item.id}`,
      indexId,
      indexedAssetIds: [indexedId],
      searchOptions: ["visual"],
      pageLimit: 3,
    });
    sent.push(page.sentQuery);
    if (page.state === "ok") {
      moments.push(...momentsFromHits({ matchId, videoSourceId, label: item.label, query: item.query, hits: page.hits }));
    }
  }
  mutateSport((state) => {
    state.moments = (state.moments ?? []).filter((row) => row.videoSourceId !== videoSourceId);
    state.moments.push(...moments);
  });
  return finish(
    "ready",
    moments.length
      ? `Found ${moments.length} candidate clips. They are not statistics and they do not name a player.`
      : "Marengo returned no candidate clips. Nothing was counted.",
    moments,
  );
}

export function videoReadyForMoments(video: VideoSource | undefined): boolean {
  return Boolean(video?.storagePath) && !/synthetic/i.test(video?.label ?? "");
}
