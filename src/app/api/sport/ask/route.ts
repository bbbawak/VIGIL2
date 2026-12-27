import { forAccount } from "@/lib/auth";
import { answerFromLedger } from "@sport-vigil/analyst";
import { classifyCoachQuestion } from "@sport-vigil/adapters/openai-plan";
import { reviewSportsClip } from "@sport-vigil/adapters/gemini-review";
import { sportSnapshot } from "@sport-vigil/workspace";

export const runtime = "nodejs";

async function post(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    matchId?: string;
    question?: string;
    reviewEvent?: boolean;
  };
  const matchId = String(body.matchId ?? "");
  const question = String(body.question ?? "").trim();
  if (!matchId || !question) {
    return Response.json({ error: "matchId and question are required." }, { status: 400 });
  }
  const family = classifyCoachQuestion(question);
  const answer = answerFromLedger(matchId, question);
  const gemini = await reviewSportsClip({
    question,
    available: false,
  });
  return Response.json({
    family,
    answer,
    gemini,
    openaiConfigured: Boolean(process.env.OPENAI_API_KEY?.trim()),
    note:
      answer.state === "UNKNOWN"
        ? "OpenAI is not allowed to invent a count. Map the question to a ledger family or label events first."
        : undefined,
    snapshot: sportSnapshot(),
  });
}

export const POST = forAccount(post);
