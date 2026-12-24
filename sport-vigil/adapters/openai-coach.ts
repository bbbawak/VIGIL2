import type { CoachProseFn } from "../coach-marks";

/**
 * Phrases a Coach Me answer from coach marks only. The caller passes the kill switch state.
 * The model never sees video and never adds times, numbers, or moments.
 */
export function openAiCoachProse(disabled: boolean): CoachProseFn | undefined {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (disabled || !apiKey) return undefined;
  const model = process.env.OPENAI_ASK_MODEL?.trim() || "gpt-4o";
  return async ({ question, playerName, marks }) => {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal: AbortSignal.timeout(12_000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "sport_coach_me",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                answer: { type: "string" },
                citedMarkIds: { type: "array", items: { type: "string" } },
              },
              required: ["answer", "citedMarkIds"],
            },
          },
        },
        messages: [
          {
            role: "system",
            content:
              "You speak to a youth soccer player about moments their coach marked. Use only the coach marks given. " +
              "Do not describe anything a mark does not say. Do not write any digits, times, or counts. " +
              "Cite the mark ids you used. Two or three short sentences, encouraging and specific to the notes.",
          },
          {
            role: "user",
            content: JSON.stringify({ question, player: playerName, coachMarks: marks }),
          },
        ],
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: { code?: string; type?: string } };
      throw new Error(`OpenAI returned ${res.status}${body.error?.code ? ` (${body.error.code})` : body.error?.type ? ` (${body.error.type})` : ""}`);
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content;
    if (!text) return undefined;
    const parsed = JSON.parse(text) as { answer?: string; citedMarkIds?: string[] };
    if (typeof parsed.answer !== "string" || !Array.isArray(parsed.citedMarkIds)) return undefined;
    return { answer: parsed.answer, citedMarkIds: parsed.citedMarkIds.map(String) };
  };
}
