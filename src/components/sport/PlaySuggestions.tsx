"use client";
import { useEffect, useState } from "react";
import type { PlaySuggestion } from "@sport-vigil/suggestions";
import { clock } from "./CoachSignal";
import { PLAYS, playLabel } from "./QuickLog";

/** Possible plays near the ball. Each one needs a person's answer before it counts. */
export function PlaySuggestions({ matchId, videoSourceId, playerId, teamId, name, busy, act, seek }: { matchId: string; videoSourceId: string; playerId: string; teamId?: string; name: string; busy: boolean; act: (body: Record<string, unknown>) => Promise<unknown>; seek: (t: number) => void }) {
  const [rows, setRows] = useState<PlaySuggestion[] | null>(null);
  const [left, setLeft] = useState(0);
  const [said, setSaid] = useState("");
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    fetch("/api/sport", { method: "POST", signal: stop.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "suggest_plays", matchId, videoSourceId, playerId }) })
      .then(async (res) => {
        const data = (await res.json()) as { suggestions?: PlaySuggestion[]; left?: number; error?: string };
        if (!res.ok || !data.suggestions) throw new Error(data.error);
        setRows(data.suggestions); setLeft(data.left ?? 0);
      })
      .catch(() => { if (!stop.signal.aborted) setSaid("Suggestions could not load. You can still tap plays yourself."); });
    return () => stop.abort();
  }, [matchId, videoSourceId, playerId, asked]);
  async function answer(row: PlaySuggestion, play?: { type: string; result?: string }) {
    try {
      await act({ action: "answer_suggestion", matchId, videoSourceId, playerId, teamId, tSec: row.endSec, play });
      setAsked((n) => n + 1);
    } catch { setSaid("That was not saved. Try again."); }
  }
  return (
    <section className="sport-card" style={{ marginTop: ".75rem" }} aria-label="Suggested plays">
      <h3>Was this a play?</h3>
      <p className="sport-meta">The ball was seen close to {name}. Watch each one, then answer. Nothing counts until you do, and some plays will be missed.</p>
      {!rows && !said ? <p role="status" className="sport-meta">Checking the ball…</p> : null}
      {rows && !rows.length ? <p className="sport-meta">Nothing left to check. Tap anything we missed above.</p> : null}
      {rows?.map((row) => (
        <div key={row.id} className="play-suggestion">
          <p><button type="button" className="sport-chip is-on" onClick={() => seek(Math.max(0, row.startSec - 1.5))}>Watch {clock(row.startSec)}</button> <strong>{row.sure === "LIKELY" ? "Looks like" : "Maybe"}: {playLabel({ type: row.type, result: row.result ?? "OCCURRED" })}</strong></p>
          <p className="sport-meta">{row.seen}</p>
          <div className="sport-form">
            <button type="button" className="sport-btn" disabled={busy} aria-label={`Yes, count it at ${clock(row.startSec)}`} onClick={() => void answer(row, { type: row.type, result: row.result })}>Yes, count it</button>
            <select aria-label={`It was something else at ${clock(row.startSec)}`} value="" disabled={busy} onChange={(event) => { const play = PLAYS.find((item) => item.label === event.target.value); if (play) void answer(row, { type: play.type, result: "result" in play ? play.result : undefined }); }}>
              <option value="">It was something else…</option>
              {PLAYS.map((play) => <option key={play.label} value={play.label}>{play.label}</option>)}
            </select>
            <button type="button" className="sport-btn is-quiet" disabled={busy} aria-label={`Not a play at ${clock(row.startSec)}`} onClick={() => void answer(row)}>Not a play</button>
          </div>
        </div>
      ))}
      {rows && left > rows.length ? <p className="sport-meta">{left - rows.length} more after these.</p> : null}
      {said ? <p role="alert" className="sport-meta">{said}</p> : null}
    </section>
  );
}
