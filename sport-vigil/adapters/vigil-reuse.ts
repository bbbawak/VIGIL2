/**
 * Allowlisted VIGIL reuse surface for Sport Vigil.
 * Import providers from here — not FIND pipeline internals.
 *
 * Player/ball detect: src/lib/providers/detection-provider.ts (YoloDetectionProvider)
 * Marengo + Entity Search: src/lib/providers/twelvelabs-marengo30-provider.ts
 * ReID cosine (not identity): src/lib/find/reid-provider.ts
 * Uploads on disk: src/lib/videos/library.ts
 * Security: src/lib/agent/security-gateway.ts
 *
 * Do not import FIND parsers, constraint fusion, TRACE, or investigation Person IDs.
 */

export const SPORT_ENTITY_COLLECTION = "sport-vigil-player-entities";

export const REUSED_VIGIL = [
  "video upload disk listing",
  "YOLO detection worker",
  "Twelve Labs Marengo search + Entity Search",
  "Gemini targeted clip review (future adapter)",
  "OpenAI via security gateway (future tools)",
  "ReID cosine as appearance similarity",
] as const;

export const FORBIDDEN_VIGIL_IMPORTS = [
  "src/lib/find/pipeline/run",
  "src/lib/find/pipeline/canonical",
  "src/lib/investigation/session",
  "src/lib/store",
] as const;
