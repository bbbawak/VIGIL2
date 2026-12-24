import type { EvidenceState } from "../types";

export type GeminiEventReview = {
  origin: "GEMINI_REVIEW";
  state: EvidenceState;
  note: string;
  eventType?: string;
};

/**
 * Gemini reviews a targeted clip. It does not create the event.
 * Callers inject the model; this module stays fail-closed without one.
 */
export async function reviewSportsClip(input: {
  question: string;
  available: boolean;
  ask?: () => Promise<{ agrees?: boolean; unknown?: boolean; note: string }>;
}): Promise<GeminiEventReview> {
  if (!input.available || !input.ask) {
    return {
      origin: "GEMINI_REVIEW",
      state: "NOT_COMPARABLE",
      note: "Gemini is unavailable. Event fusion stays with the deterministic engine and human labels.",
    };
  }
  try {
    const result = await input.ask();
    if (result.unknown) return { origin: "GEMINI_REVIEW", state: "UNKNOWN", note: result.note };
    return {
      origin: "GEMINI_REVIEW",
      state: result.agrees ? "AGREES" : "DISAGREES",
      note: result.note,
    };
  } catch (error) {
    return {
      origin: "GEMINI_REVIEW",
      state: "NOT_COMPARABLE",
      note: error instanceof Error ? error.message : "Gemini review failed",
    };
  }
}
