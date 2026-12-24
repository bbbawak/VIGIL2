import { randomUUID } from "crypto";
import { generateDrill, recordObservation } from "./coaching";
import { DRILL_LIBRARY } from "./drill-library";
import { getSportState, mutateSport } from "./store";
import type { CoachMark, CoachMarkKind, Drill } from "./types";

export const MARK_KINDS: CoachMarkKind[] = ["GOOD_DECISION", "REVIEW", "GREAT_EXAMPLE", "WORK_ON"];

export function addCoachMark(input: {
  matchId: string;
  playerId: string;
  videoSourceId: string;
  startSec: number;
  endSec?: number;
  kind: CoachMarkKind;
  note?: string;
}): CoachMark {
  if (!MARK_KINDS.includes(input.kind)) throw new Error("Unknown coach mark.");
  const startSec = Number(input.startSec);
  const endSec = input.endSec !== undefined ? Number(input.endSec) : startSec + 6;
  if (!Number.isFinite(startSec) || startSec < 0 || !Number.isFinite(endSec) || endSec <= startSec) {
    throw new Error("A coach mark needs a start before its end.");
  }
  return mutateSport((state) => {
    const match = state.matches.find((row) => row.id === input.matchId);
    if (!match) throw new Error("That match is not in this workspace.");
    const video = state.videoSources.find((row) => row.id === input.videoSourceId && row.matchId === input.matchId);
    if (!video) throw new Error("That video is not part of this match.");
    const teamIds = new Set(match.teams.map((side) => side.teamId));
    if (!state.rosters.some((row) => row.active && row.playerId === input.playerId && teamIds.has(row.teamId))) {
      throw new Error("That player is not on this match roster.");
    }
    const mark: CoachMark = {
      id: `mark:${randomUUID()}`,
      matchId: input.matchId,
      videoSourceId: input.videoSourceId,
      playerId: input.playerId,
      startSec,
      endSec: video.durationSec ? Math.min(endSec, video.durationSec) : endSec,
      kind: input.kind,
      note: input.note?.trim() || undefined,
      createdAt: new Date().toISOString(),
    };
    state.coachMarks = [...(state.coachMarks ?? []), mark];
    return mark;
  });
}

export function removeCoachMark(markId: string) {
  mutateSport((state) => {
    const cited = state.observations.some((row) => (row.markIds ?? []).includes(markId));
    if (cited) throw new Error("A drill cites this mark. Remove the drill first.");
    state.coachMarks = (state.coachMarks ?? []).filter((row) => row.id !== markId);
  });
}

export type CoachMeAnswer = {
  state: "SUPPORTED" | "UNKNOWN";
  question: string;
  text: string;
  marks: CoachMark[];
  drills: Drill[];
  source: "COACH_MARKS" | "OPENAI_ON_COACH_MARKS";
  proseRejected?: string;
};

export type CoachProseFn = (input: {
  question: string;
  playerName: string;
  marks: Array<{ id: string; kind: CoachMarkKind; note?: string }>;
}) => Promise<{ answer: string; citedMarkIds: string[] } | undefined>;

const LABEL: Record<CoachMarkKind, string> = {
  GOOD_DECISION: "Good decision",
  REVIEW: "Review this",
  GREAT_EXAMPLE: "Great example",
  WORK_ON: "Work on this",
};

function clock(sec: number) {
  const whole = Math.max(0, Math.floor(sec));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Counting and stat questions belong to the ledger. Marks are a coach's picks, not a tally. */
function asksForCount(question: string): boolean {
  const q = question.toLowerCase();
  return (
    /\b(how many|how much|how often|number of|count|total|stats?|statistics|percentage|percent|rate|average|times did)\b/.test(q) ||
    /\b(score[ds]?|scoring)\b/.test(q)
  );
}

/** Which marks a question is about. Words map to mark kinds, never to new claims. */
function kindsFor(question: string): CoachMarkKind[] {
  const q = question.toLowerCase();
  if (/(work on|practice|practise|improve|better|mistake|wrong|tomorrow|train)/.test(q)) return ["WORK_ON", "REVIEW"];
  if (/(well|good|best|great|strength)/.test(q)) return ["GREAT_EXAMPLE", "GOOD_DECISION"];
  return MARK_KINDS;
}

/**
 * Coach Me answers only from coach marks. A model may phrase the answer, but it must cite marks from the
 * returned set and state no times or numbers of its own. Otherwise the deterministic list is shown.
 */
export async function coachMe(
  matchId: string,
  playerId: string,
  question: string,
  deps: { prose?: CoachProseFn } = {},
): Promise<CoachMeAnswer> {
  const state = getSportState();
  const player = state.players.find((row) => row.id === playerId);
  const asked = question.trim();
  const all = (state.coachMarks ?? []).filter((row) => row.matchId === matchId && row.playerId === playerId);
  const kinds = kindsFor(asked);
  const marks = all.filter((row) => kinds.includes(row.kind)).sort((a, b) => a.startSec - b.startSec);
  const markIds = new Set(marks.map((row) => row.id));
  const drills = state.drills.filter((row) => row.matchEvidenceIds.some((id) => markIds.has(id)));
  const name = player?.displayName ?? "This player";
  if (asksForCount(asked)) {
    return {
      state: "UNKNOWN",
      question: asked,
      text: "Coach Me does not count goals, passes, shots, or touches. Counts come only from events labeled in the match ledger.",
      marks: [],
      drills: [],
      source: "COACH_MARKS",
    };
  }
  if (!all.length) {
    return {
      state: "UNKNOWN",
      question: asked,
      text: "No coach-marked moments yet. Coach Me only talks about moments a coach marked on the film.",
      marks: [],
      drills: [],
      source: "COACH_MARKS",
    };
  }
  if (!marks.length) {
    return {
      state: "UNKNOWN",
      question: asked,
      text: `The coach has not marked a moment of that kind for ${name}.`,
      marks: [],
      drills: [],
      source: "COACH_MARKS",
    };
  }
  const deterministic = [
    `${name}: ${marks.length} coach-marked moment${marks.length === 1 ? "" : "s"}.`,
    ...marks.map((row) => `${clock(row.startSec)} ${LABEL[row.kind]}${row.note ? ` — ${row.note}` : ""}`),
    ...(drills.length ? [`Drill: ${drills.map((row) => row.name).join(", ")}.`] : []),
  ].join("\n");

  if (!deps.prose) return { state: "SUPPORTED", question: asked, text: deterministic, marks, drills, source: "COACH_MARKS" };

  let proseRejected: string | undefined;
  try {
    const prose = await deps.prose({
      question: asked,
      playerName: name,
      marks: marks.map((row) => ({ id: row.id, kind: row.kind, note: row.note })),
    });
    if (!prose) proseRejected = "model unavailable";
    else if (!prose.citedMarkIds.length) proseRejected = "the answer cited no coach mark";
    else if (prose.citedMarkIds.some((id) => !markIds.has(id))) proseRejected = "the answer cited a mark that is not in this set";
    else if (/\d/.test(prose.answer)) proseRejected = "the answer stated a time or number of its own";
    else {
      const cited = marks.filter((row) => prose.citedMarkIds.includes(row.id));
      return {
        state: "SUPPORTED",
        question: asked,
        text: prose.answer.trim(),
        marks: cited,
        drills: drills.filter((row) => row.matchEvidenceIds.some((id) => prose.citedMarkIds.includes(id))),
        source: "OPENAI_ON_COACH_MARKS",
      };
    }
  } catch (error) {
    proseRejected = error instanceof Error ? error.message : "model error";
  }
  return { state: "SUPPORTED", question: asked, text: deterministic, marks, drills, source: "COACH_MARKS", proseRejected };
}



export function drillFromMark(markId: string, libraryId: string): Drill {
  const state = getSportState();
  const mark = (state.coachMarks ?? []).find((row) => row.id === markId);
  if (!mark) throw new Error("That coach mark does not exist.");
  if (mark.kind !== "WORK_ON") throw new Error("Drills come from a Work on this mark.");
  const template = DRILL_LIBRARY.find((row) => row.id === libraryId);
  if (!template) throw new Error("Unknown drill.");
  const observation = recordObservation({
    matchId: mark.matchId,
    playerId: mark.playerId,
    summary: mark.note ? `Coach: ${mark.note}` : "Coach marked this moment to work on.",
    eventIds: [],
    markIds: [mark.id],
    priority: "HIGH",
  });
  return generateDrill({
    playerId: mark.playerId,
    observationIds: [observation.id],
    name: template.name,
    objective: template.objective,
    whyThisPlayer: `The coach marked ${clock(mark.startSec)} as work on this${mark.note ? `: ${mark.note}` : "."}`,
    setup: template.setup,
    instructions: template.instructions,
    coachingPoints: [...template.coachingPoints],
    successMetrics: [...template.successMetrics],
  });
}
