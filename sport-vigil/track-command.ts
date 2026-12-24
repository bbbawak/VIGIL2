import { normalizeLabel } from "./track-labels";

/**
 * Typed track commands: "P23 is Jordan", "Jordan is P23", "P7 is goalkeeper #1", "follow P18", "show P18 and P23".
 * Deterministic. A command only proposes; naming a track still needs the person to confirm the crop.
 * Role words (goalkeeper, captain) are ignored and never stored. Nearby-player questions are not measured here.
 */
export type RosterRef = { id: string; displayName: string; jerseyNumber?: number };

export type TrackCommand =
  | { kind: "IDENTIFY"; label: string; playerId: string }
  | { kind: "NEEDS_PLAYER"; label: string }
  | { kind: "AMBIGUOUS_PLAYER"; label: string; candidates: string[] }
  | { kind: "FOLLOW"; label: string }
  | { kind: "FOLLOW_JERSEY"; jerseyNumber: number; candidates: string[] }
  | { kind: "SHOW"; labels: string[]; timeNotApplied?: true }
  | { kind: "UNSUPPORTED"; reason: string }
  | { kind: "UNKNOWN"; reason: string };

const LABEL_RE = /\b(?:p|player)\s*#?\s*(\d{1,4})\b/gi;
const RELATION_RE = /\b(next to|near|nearby|beside|close to|closest|around|alongside|marking|who was)\b/i;
const TIME_RE = /\b(last|first|final|minutes?|mins?|seconds?|secs?|half|before|after|during|since|until|\d{1,2}:\d{2})\b/i;

export function labelsIn(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(LABEL_RE)) {
    const label = normalizeLabel(`P${match[1]}`);
    if (label && !out.includes(label)) out.push(label);
  }
  return out;
}

function words(text: string) {
  return text.toLowerCase().match(/[a-z][a-z'-]+/g) ?? [];
}

/** Resolves "#10", "number 10", "Jordan", "Jordan Davis" against the roster. Jersey and name must not disagree. */
export function resolvePlayer(text: string, roster: RosterRef[]): { playerId?: string; candidates: string[] } {
  const jerseyMatch = /(?:#|\bnumber\s*|\bno\.?\s*|\bnum\s*)(\d{1,3})\b/i.exec(text);
  const bare = text.match(/\b\d{1,3}\b/g) ?? [];
  const jersey = jerseyMatch ? Number(jerseyMatch[1]) : bare.length === 1 ? Number(bare[0]) : followJerseyNumber(`follow ${text.trim().replace(/^(?:is|=)\s*/i, "")}`);
  const byJersey = jersey !== undefined ? roster.filter((row) => row.jerseyNumber === jersey) : [];

  const onlyJersey=followJerseyNumber(`follow ${text.trim().replace(/^(?:is|=)\s*/i, "")}`);
  if(onlyJersey!==undefined){const ids=[...new Set(roster.filter(p=>p.jerseyNumber===onlyJersey).map(p=>p.id))];return ids.length===1?{playerId:ids[0],candidates:ids}:{candidates:ids};}
  const said = new Set(words(text));
  const byName = roster.filter((row) => {
    const tokens = words(row.displayName);
    return tokens.length > 0 && (tokens.every((token) => said.has(token)) || tokens.some((token) => token.length >= 3 && said.has(token)));
  });
  const full = byName.filter((row) => words(row.displayName).every((token) => said.has(token)));
  const names = full.length ? full : byName;

  if (byJersey.length && names.length) {
    const both = byJersey.filter((row) => names.some((item) => item.id === row.id));
    if (both.length === 1) return { playerId: both[0].id, candidates: [both[0].id] };
    return { candidates: [...new Set([...byJersey, ...names].map((row) => row.id))] };
  }
  const pool = byJersey.length ? byJersey : names;
  if (pool.length === 1) return { playerId: pool[0].id, candidates: [pool[0].id] };
  return { candidates: pool.map((row) => row.id) };
}

/** Accept spoken English number words as transcribed text. Do not turn a track label into a jersey. */
export function followJerseyNumber(text: string): number | undefined {
  const match = /^\s*(?:please\s+)?(?:follow|track|lock)\s+(?:the\s+)?(?:(?:jersey(?:\s+number)?|number|no\.?|#)\s*)?([0-9]{1,2}|[a-z]+(?:[- ]+[a-z]+)?)[.!?]?\s*$/i.exec(text);
  if (!match) return undefined;
  const raw=match[1]!.toLowerCase().replace(/-/g,' ');
  if (/^\d+$/.test(raw)) return Number(raw);
  const small=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
  const direct=small.indexOf(raw);if(direct>=0)return direct;
  const tens=['twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];const [first,second]=raw.split(/\s+/);const ten=tens.indexOf(first!);if(ten<0)return undefined;
  const unit=second?small.indexOf(second):0;return unit>=0&&unit<=9?(ten+2)*10+unit:undefined;
}

export function parseTrackCommand(text: string, roster: RosterRef[]): TrackCommand {
  const trimmed = text.trim();
  const labels = labelsIn(trimmed);
  if (RELATION_RE.test(trimmed)) {
    return {
      kind: "UNSUPPORTED",
      reason: "Who was near whom is not measured in Sport yet. Pitch calibration is missing, so distance on screen is not distance on the pitch.",
    };
  }
  const jersey=followJerseyNumber(trimmed);
  if(jersey!==undefined&&!labels.length)return {kind:"FOLLOW_JERSEY",jerseyNumber:jersey,candidates:roster.filter(p=>p.jerseyNumber===jersey).map(p=>p.id)};
  if (!labels.length) {
    return { kind: "UNKNOWN", reason: "Name a player box by its label, like P23." };
  }
  if (/^\s*(follow|track|lock)\b/i.test(trimmed)) return { kind: "FOLLOW", label: labels[0] };
  if (/^\s*(show|play|watch|find|where)\b/i.test(trimmed)) {
    return TIME_RE.test(trimmed.replace(LABEL_RE, " ")) ? { kind: "SHOW", labels, timeNotApplied: true } : { kind: "SHOW", labels };
  }
  if (labels.length > 1) {
    return { kind: "UNKNOWN", reason: "Name one box at a time, like “P23 is Jordan”." };
  }
  const rest = trimmed.replace(LABEL_RE, " ");
  const resolved = resolvePlayer(rest, roster);
  if (resolved.playerId) return { kind: "IDENTIFY", label: labels[0], playerId: resolved.playerId };
  if (resolved.candidates.length > 1) return { kind: "AMBIGUOUS_PLAYER", label: labels[0], candidates: resolved.candidates };
  return { kind: "NEEDS_PLAYER", label: labels[0] };
}
