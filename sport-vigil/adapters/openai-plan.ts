export type CoachQueryFamily =
  | "passes_completed"
  | "passes_between"
  | "shots"
  | "how_played"
  | "team_stats"
  | "unknown";

export function classifyCoachQuestion(question: string): CoachQueryFamily {
  const raw = question.trim();
  if (/how many passes did #\d+ complete/i.test(raw) || /#\d+.*(completed passes|passes completed)/i.test(raw)) {
    return "passes_completed";
  }
  if (/pass from #\d+ to #\d+/i.test(raw)) return "passes_between";
  if (/show every shot|how many shots/i.test(raw)) return "shots";
  if (/how did #\d+ play/i.test(raw)) return "how_played";
  if (/team (passes|stats)/i.test(raw)) return "team_stats";
  return "unknown";
}

/** OpenAI may only choose a family. It may not emit a count. */
export function plannedQuestion(family: CoachQueryFamily, original: string): string | undefined {
  if (family === "unknown") return undefined;
  return original.trim();
}
