import { marengoSentQuery } from "../../src/lib/providers/marengo-query";
import { SPORT_ENTITY_COLLECTION } from "./vigil-reuse";
import { composeEntityQuery } from "./marengo-entity";

/** Dedicated Marengo index. Never TWELVE_LABS_INDEX_ID / vigil-find-uploads. */
export const SPORT_MARENGO_INDEX = "sport-vigil-matches";

export const FIND_ENTITY_COLLECTION = "vigil-find-appearances";

export type SportsMarengoRequest = {
  indexName: string;
  queryText: string;
  sentQuery: string;
  searchOptions: Array<"visual">;
  entityId?: undefined;
  note: string;
};

/**
 * Best Marengo use for soccer:
 * semantic visual search finds candidate moments.
 * Entity search is `<@id>` plus an action, with 3–5 reference images on one entity.
 * The handle is not sent alone when the coach asked for an action.
 * Audio is commentary, not the event.
 */
export function sportsMarengoRequest(input: { action: string; entityId?: string }): SportsMarengoRequest {
  const action = input.action.trim();
  const queryText = input.entityId ? composeEntityQuery(input.entityId, action) : action;
  const sentQuery = marengoSentQuery({
    entityId: input.entityId,
    queryText,
    rawUserQuery: queryText,
  });
  return {
    indexName: SPORT_MARENGO_INDEX,
    queryText,
    sentQuery,
    searchOptions: ["visual"],
    note: input.entityId
      ? "Entity Search candidate window. Not a track and not an event."
      : "Semantic visual candidate. Not an event. No entity was claimed.",
  };
}

export function assertSportsCollection(collectionName: string) {
  if (collectionName === FIND_ENTITY_COLLECTION) {
    throw new Error("Sports entity search must not use the FIND appearance collection.");
  }
  if (collectionName !== SPORT_ENTITY_COLLECTION) {
    throw new Error(`Unexpected entity collection ${collectionName}.`);
  }
}
