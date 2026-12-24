"use client";

import { DRILL_LIBRARY } from "@sport-vigil/drill-library";
import { useState } from "react";
import type { SportSnapshot } from "./types";

export const MARK_BUTTONS = [
  { kind: "GOOD_DECISION", label: "Good decision" },
  { kind: "REVIEW", label: "Review this" },
  { kind: "GREAT_EXAMPLE", label: "Great example" },
  { kind: "WORK_ON", label: "Work on this" },
] as const;

export function markLabel(kind: string) {
  return MARK_BUTTONS.find((row) => row.kind === kind)?.label ?? kind;
}

export function clock(sec: number) {
  const whole = Math.max(0, Math.floor(sec));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Coach labels the playhead for one roster player. A mark is the coach's eyes, not a ledger event. */
export function CoachSignal({
  snapshot,
  matchId,
  videoSourceId,
  playerId,
  time,
  busy,
  act,
  seek,
}: {
  snapshot: SportSnapshot;
  matchId: string;
  videoSourceId?: string;
  playerId: string;
  time: number;
  busy: boolean;
  act: (body: Record<string, unknown>) => Promise<unknown>;
  seek: (t: number) => void;
}) {
  const [note, setNote] = useState("");
  const [drillPick, setDrillPick] = useState<Record<string, string>>({});
  const player = snapshot.state.players.find((row) => row.id === playerId);
  const marks = (snapshot.state.coachMarks ?? [])
    .filter((row) => row.matchId === matchId && row.playerId === playerId)
    .sort((a, b) => a.startSec - b.startSec);
  const drills = snapshot.state.drills.filter((row) => row.playerId === playerId);

  return (
    <section className="sport-card">
      <h2>Coach signal</h2>
      {!playerId || !videoSourceId ? (
        <p className="sport-meta">Choose a roster player above. Marks go on that player at the playhead.</p>
      ) : (
        <>
          <p className="sport-meta">
            Marks {player?.displayName ?? "this player"} at {clock(time)}. Six seconds from the playhead. A mark is your call, not a detected event.
          </p>
          <div className="sport-form" style={{ marginTop: "0.5rem" }}>
            <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Note (optional)" style={{ flex: 1, minWidth: 160 }} />
          </div>
          <div className="sport-timeline" style={{ marginTop: "0.5rem" }}>
            {MARK_BUTTONS.map((button) => (
              <button
                key={button.kind}
                type="button"
                className="sport-btn"
                disabled={busy}
                onClick={async () => {
                  await act({ action: "coach_mark", matchId, playerId, videoSourceId, startSec: time, kind: button.kind, note: note || undefined });
                  setNote("");
                }}
              >
                {button.label}
              </button>
            ))}
          </div>
          <div className="sport-list" style={{ marginTop: "0.7rem" }}>
            {marks.length ? (
              marks.map((mark) => {
                const drill = drills.find((row) => (row.matchEvidenceIds ?? []).includes(mark.id));
                return (
                  <div key={mark.id} className="sport-row">
                    <button type="button" className="sport-chip is-on" onClick={() => seek(mark.startSec)}>
                      {clock(mark.startSec)} {markLabel(mark.kind)}
                    </button>
                    {mark.note ? <span className="sport-meta">{mark.note}</span> : null}
                    {mark.kind === "WORK_ON" ? (
                      drill ? (
                        <span className="sport-meta">Drill: {drill.name}</span>
                      ) : (
                        <span className="sport-form">
                          <select
                            aria-label="Drill for this mark"
                            value={drillPick[mark.id] ?? ""}
                            onChange={(event) => setDrillPick((current) => ({ ...current, [mark.id]: event.target.value }))}
                          >
                            <option value="">Attach a drill…</option>
                            {DRILL_LIBRARY.map((row) => (
                              <option key={row.id} value={row.id}>
                                {row.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={busy || !drillPick[mark.id]}
                            onClick={() => act({ action: "drill_from_mark", markId: mark.id, drillId: drillPick[mark.id] })}
                          >
                            Add drill
                          </button>
                        </span>
                      )
                    ) : null}
                    {!drill ? (
                      <button type="button" className="sport-chip" disabled={busy} onClick={() => act({ action: "remove_mark", markId: mark.id })}>
                        Remove
                      </button>
                    ) : null}
                  </div>
                );
              })
            ) : (
              <p className="sport-meta">No marks for this player yet.</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
