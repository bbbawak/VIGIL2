"use client";

import { useState, type RefObject } from "react";
import { clock } from "./CoachSignal";
import type { SportSnapshot } from "./types";

export const PLAYS = [
  { label: "Good pass", type: "PASS", result: "COMPLETED" },
  { label: "Missed pass", type: "PASS", result: "INCOMPLETE" },
  { label: "Goal", type: "SHOT", result: "GOAL" },
  { label: "Shot on target", type: "SHOT", result: "ON_TARGET" },
  { label: "Shot off target", type: "SHOT", result: "OFF_TARGET" },
  { label: "Tackle", type: "TACKLE" },
  { label: "Interception", type: "INTERCEPTION" },
  { label: "Lost ball", type: "TURNOVER" },
  { label: "Save", type: "SAVE" },
  { label: "Touch", type: "TOUCH" },
] as const;

type Row = SportSnapshot["state"]["events"][number];

export function playLabel(row: Pick<Row, "type" | "result">) {
  const exact = PLAYS.find((play) => play.type === row.type && (!("result" in play) || play.result === row.result));
  if (exact) return exact.label;
  const word = row.type.charAt(0) + row.type.slice(1).toLowerCase();
  return row.type === "PASS" || row.type === "SHOT" ? `${word}, result not set` : word;
}

/** One tap logs what the viewer saw one player do at the current video time. Totals come only from these taps. */
export function QuickLog({
  snapshot,
  matchId,
  playerId,
  teamId,
  videoRef,
  busy,
  act,
  seek,
}: {
  snapshot: SportSnapshot;
  matchId: string;
  playerId: string;
  teamId?: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  busy: boolean;
  act: (body: Record<string, unknown>) => Promise<unknown>;
  seek: (t: number) => void;
}) {
  const [said, setSaid] = useState("");
  const name = snapshot.state.players.find((row) => row.id === playerId)?.displayName ?? "this player";
  const rows = snapshot.state.events
    .filter((row) => row.matchId === matchId && !row.rejected && (row.fromPlayerId === playerId || row.toPlayerId === playerId))
    .sort((a, b) => a.startSec - b.startSec);
  const stats = snapshot.playerStats.find((row) => row.matchId === matchId && row.playerId === playerId);
  const totals: [string, string | number][] = [
    ["passes completed", stats?.passesAttempted ? `${stats.passesCompleted}/${stats.passesAttempted}` : 0],
    ["goals", stats?.goals ?? 0],
    ["shots", stats?.shots ?? 0],
    ["on target", stats?.shotsOnTarget ?? 0],
    ["tackles", stats?.tackles ?? 0],
    ["interceptions", stats?.interceptions ?? 0],
    ["lost balls", stats?.turnovers ?? 0],
    ["saves", stats?.saves ?? 0],
  ];

  async function log(play: (typeof PLAYS)[number]) {
    const startSec = videoRef.current?.currentTime ?? 0;
    // The ledger names the player who wins the ball as the receiver of an interception.
    const who = play.type === "INTERCEPTION" ? { toPlayerId: playerId } : { fromPlayerId: playerId };
    try {
      await act({ action: "record_event", matchId, teamId, startSec, type: play.type, result: "result" in play ? play.result : undefined, ...who });
      setSaid(`${play.label} saved at ${clock(startSec)}.`);
    } catch {
      setSaid(`${play.label} was not saved. Try again.`);
    }
  }

  async function remove(row: Row) {
    try {
      await act({ action: "remove_event", eventId: row.id });
      setSaid(`${playLabel(row)} at ${clock(row.startSec)} removed.`);
    } catch {
      setSaid("That play was not removed. Try again.");
    }
  }

  return (
    <section className="sport-card" style={{ marginTop: "1rem" }} aria-label="Quick stats">
      <h2>{name}&apos;s stats</h2>
      <p className="sport-meta">Watch the video and tap what {name} does. Each tap is saved at that moment.</p>
      <div className="quick-log">
        {PLAYS.map((play) => (
          <button key={play.label} type="button" className="sport-btn" disabled={busy} onClick={() => void log(play)}>
            {play.label}
          </button>
        ))}
      </div>
      <p role="status" className="sport-meta" style={{ minHeight: "1.5em" }}>{said}</p>
      <div className="sport-stat">
        {totals.map(([label, value]) => (
          <div key={label}>
            <strong>{value}</strong>
            <span className="sport-meta">{label}</span>
          </div>
        ))}
      </div>
      {rows.length ? (
        <div className="sport-list" style={{ marginTop: "0.7rem" }}>
          {rows.map((row) => (
            <div key={row.id} className="sport-row">
              <button type="button" className="sport-chip is-on" onClick={() => seek(row.startSec)}>
                {clock(row.startSec)} {playLabel(row)}
              </button>
              <button type="button" className="sport-chip" disabled={busy} aria-label={`Remove ${playLabel(row)} at ${clock(row.startSec)}`} onClick={() => void remove(row)}>
                Remove
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
