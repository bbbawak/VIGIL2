export const SPORT_MODEL_AUTHORITY = {
  detector: "player/referee boxes. Class is not team or player identity. Ball may be insufficient.",
  tracker: "temporal continuity of a body. TRACK != PLAYER.",
  jersey_ocr: "identity evidence after multi-frame quality voting. Not automatic identity.",
  kit: "TEAM_A / TEAM_B / REFEREE hypothesis. Multi-frame only.",
  reid: "appearance similarity. NEVER identity.",
  marengo_entity_search: "semantic visual candidates, or <@entity> plus an action after 3-5 reference images. Sports index only. NEVER frame track or event truth.",
  gemini: "targeted clip review. NEVER creates PASS/SHOT/GOAL.",
  openai: "analyst, planner, drill prose. NEVER scorekeeper or identity authority.",
  event_engine: "state machine over ball + control + identity quality.",
  ledger: "only source of statistics.",
  coach: "only path that may link an appearance to a roster player as COACH_LINKED.",
} as const;
