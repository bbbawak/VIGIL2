"use client";

import Link from "next/link";
import { DRILL_LIBRARY } from "@sport-vigil/drill-library";
import { useState } from "react";
import { playLabel } from "./QuickLog";
import { clock, MARK_BUTTONS, markLabel } from "./CoachSignal";
import type { SportSnapshot } from "./types";
import { useSport } from "./useSport";

export function PlayerDesk({ playerId }: { playerId: string }) {
  const { snapshot, error, busy, act } = useSport();
  const [summary, setSummary] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [drillName, setDrillName] = useState("Pressure receiving");

  const player = snapshot?.state.players.find((row) => row.id === playerId);
  const events = (snapshot?.state.events ?? []).filter(
    (row) => !row.rejected && (row.fromPlayerId === playerId || row.toPlayerId === playerId),
  );
  const observations = (snapshot?.state.observations ?? []).filter((row) => row.playerId === playerId);
  const drills = (snapshot?.state.drills ?? []).filter((row) => row.playerId === playerId);
  const stats = (snapshot?.playerStats ?? []).filter((row) => row.playerId === playerId);

  if (!snapshot) return <p className="sport-meta">{error || "Loading player…"}</p>;
  if (!player) return <p className="sport-meta">That player is not on the roster.</p>;

  return (
    <div>
      <p className="sport-kicker">Player profile</p>
      <h1 style={{ fontFamily: "var(--font-serif), serif", fontSize: "1.8rem" }}>
        {player.jerseyNumber !== undefined ? `#${player.jerseyNumber} ` : ""}
        {player.displayName}
      </h1>
      <p className="sport-meta">
        {player.primaryPosition} · <Link href="/sport">Roster</Link> · <Link href={`/sport/film?player=${encodeURIComponent(player.id)}`}>Game video and stats</Link>
      </p>
      <div className="sport-banner" style={{ marginTop: "0.8rem" }}>
        This is a roster hypothesis inside one team, not a biometric identity. Stats click back to labeled events only.
      </div>

      <div className="sport-grid cols-3" style={{ marginTop: "1rem" }}>
        <section className="sport-card">
          <h2>Ledger stats</h2>
          {stats.length ? (
            stats.map((row) => (
              <div key={row.matchId} className="sport-list">
                <p>
                  Passes {row.passesCompleted}/{row.passesAttempted}
                </p>
                <p>Shots {row.shots} · on target {row.shotsOnTarget} · goals {row.goals}</p>
                <p>Tackles {row.tackles} · interceptions {row.interceptions} · saves {row.saves}</p>
                <p>Lost balls {row.turnovers} · touches {row.touches}</p>
                {row.unsupported.length ? <p className="sport-meta">Unsupported: {row.unsupported.join(", ")}</p> : null}
              </div>
            ))
          ) : (
            <p className="sport-meta">No events name this player yet.</p>
          )}
        </section>

        <section className="sport-card">
          <h2>Events</h2>
          <div className="sport-list">
            {events.map((event) => (
              <label key={event.id} className="sport-meta" style={{ display: "flex", gap: "0.4rem" }}>
                <input
                  type="checkbox"
                  checked={selected.includes(event.id)}
                  onChange={() =>
                    setSelected((current) => (current.includes(event.id) ? current.filter((id) => id !== event.id) : [...current, event.id]))
                  }
                />
                {playLabel(event)} at {clock(event.startSec)}
              </label>
            ))}
          </div>
          <form
            className="sport-form"
            style={{ marginTop: "0.7rem" }}
            onSubmit={async (event) => {
              event.preventDefault();
              const matchId = events.find((row) => selected.includes(row.id))?.matchId ?? snapshot.state.matches[0]?.id;
              if (!matchId) return;
              await act({ action: "observe", matchId, playerId, summary, eventIds: selected });
              setSummary("");
            }}
          >
            <input value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Observation citing checked events" />
            <button type="submit" disabled={busy || !selected.length}>
              Save observation
            </button>
          </form>
        </section>

        <section className="sport-card">
          <h2>Drills</h2>
          {observations.map((row) => (
            <p key={row.id} className="sport-meta">
              {row.summary}
            </p>
          ))}
          <form
            className="sport-form"
            style={{ marginTop: "0.7rem" }}
            onSubmit={async (event) => {
              event.preventDefault();
              await act({
                action: "drill",
                playerId,
                observationIds: observations.map((row) => row.id),
                name: drillName,
                objective: "Improve the observed pattern",
                whyThisPlayer: observations[0]?.summary ?? "",
                setup: "As supplied by coach",
                instructions: "Rehearse the cited match pattern",
                coachingPoints: ["Stay with observable performance"],
                successMetrics: ["Same event pattern on the next comparable match"],
              });
            }}
          >
            <input value={drillName} onChange={(e) => setDrillName(e.target.value)} />
            <button type="submit" disabled={busy || !observations.length}>
              Generate drill
            </button>
          </form>
          {drills.map((drill) => (
            <div key={drill.id} style={{ marginTop: "0.6rem" }}>
              <strong>{drill.name}</strong>
              <p className="sport-meta">{drill.whyThisPlayer}</p>
            </div>
          ))}
        </section>
      </div>

      <Journey snapshot={snapshot} playerId={playerId} busy={busy} act={act} />
    </div>
  );
}

function lockedSeconds(lock: NonNullable<SportSnapshot["state"]["targetLocks"]>[number] | undefined) {
  if (!lock) return 0;
  const spans = lock.appearances
    .filter((row) => row.coachDecision !== "REJECTED" && (row.state === "LOCKED" || row.coachDecision === "CONFIRMED"))
    .map((row) => [row.startSec, row.endSec] as const)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let open: [number, number] | null = null;
  for (const [start, end] of spans) {
    if (open && start <= open[1]) open[1] = Math.max(open[1], end);
    else {
      if (open) total += open[1] - open[0];
      open = [start, end];
    }
  }
  if (open) total += open[1] - open[0];
  return total;
}

/** Season view built only from locks, coach marks, and drills. No trend line without marks on both sides. */
function Journey({
  snapshot,
  playerId,
  busy,
  act,
}: {
  snapshot: SportSnapshot;
  playerId: string;
  busy: boolean;
  act: (body: Record<string, unknown>) => Promise<unknown>;
}) {
  const [pick, setPick] = useState<Record<string, string>>({});
  const marks = (snapshot.state.coachMarks ?? []).filter((row) => row.playerId === playerId);
  const drills = snapshot.state.drills.filter((row) => row.playerId === playerId);
  const photos = snapshot.state.playerPhotos.filter((row) => row.playerId === playerId);
  const rows = snapshot.state.matches
    .map((match) => {
      const lock = (snapshot.state.targetLocks ?? []).find((row) => row.matchId === match.id && row.playerId === playerId);
      const matchMarks = marks.filter((row) => row.matchId === match.id).sort((a, b) => a.startSec - b.startSec);
      const markIds = new Set(matchMarks.map((row) => row.id));
      const matchDrills = drills.filter((row) => (row.matchEvidenceIds ?? []).some((id) => markIds.has(id)));
      return { match, lock, seconds: lockedSeconds(lock), marks: matchMarks, drills: matchDrills, when: match.playedOn ?? match.createdAt ?? "" };
    })
    .filter((row) => row.lock || row.marks.length)
    .sort((a, b) => b.when.localeCompare(a.when));
  const marked = rows.filter((row) => row.marks.length);
  const kinds = MARK_BUTTONS.map((row) => row.kind);

  return (
    <section className="sport-card" style={{ marginTop: "1rem" }}>
      <h2>Season journey</h2>
      <p className="sport-meta">
        {photos.length} reference photo(s). Each game shows time confirmed on film, the coach&apos;s marks, and drills that came from them.
      </p>
      {!rows.length ? <p className="sport-meta" style={{ marginTop: "0.5rem" }}>No game has this player tapped or marked yet.</p> : null}
      {rows.map((row) => (
        <div key={row.match.id} style={{ marginTop: "0.8rem" }}>
          <h3>
            <Link href={`/sport/film?player=${encodeURIComponent(playerId)}&match=${encodeURIComponent(row.match.id)}`}>{row.match.name}</Link>
            {row.match.playedOn ? <span className="sport-meta"> · {row.match.playedOn}</span> : null}
          </h3>
          <p className="sport-meta">
            {row.lock ? `${(row.seconds / 60).toFixed(1)} min confirmed on film (${Math.round(row.seconds)}s)` : "Not tapped in this game"}
            {" · "}
            {row.marks.length} coach mark(s) · {row.drills.length} drill(s)
          </p>
          {row.marks.map((mark) => {
            const drill = row.drills.find((d) => (d.matchEvidenceIds ?? []).includes(mark.id));
            return (
              <div key={mark.id} className="sport-row">
                <span className="sport-chip">
                  {clock(mark.startSec)} {markLabel(mark.kind)}
                </span>
                {mark.note ? <span className="sport-meta">{mark.note}</span> : null}
                {drill ? <span className="sport-meta">Drill: {drill.name}</span> : null}
                {mark.kind === "WORK_ON" && !drill ? (
                  <span className="sport-form">
                    <select
                      aria-label="Drill for this mark"
                      value={pick[mark.id] ?? ""}
                      onChange={(event) => setPick((current) => ({ ...current, [mark.id]: event.target.value }))}
                    >
                      <option value="">Attach a drill…</option>
                      {DRILL_LIBRARY.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busy || !pick[mark.id]}
                      onClick={() => act({ action: "drill_from_mark", markId: mark.id, drillId: pick[mark.id] })}
                    >
                      Add drill
                    </button>
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      ))}
      {marked.length >= 2 ? (
        <div style={{ marginTop: "1rem" }}>
          <h3>
            {marked[1].match.name} → {marked[0].match.name}
          </h3>
          <p className="sport-meta">Counts of the coach&apos;s own marks. They compare what the coach chose to mark, not how the player performed.</p>
          {kinds.map((kind) => (
            <p key={kind} className="sport-meta">
              {markLabel(kind)}: {marked[1].marks.filter((m) => m.kind === kind).length} → {marked[0].marks.filter((m) => m.kind === kind).length}
            </p>
          ))}
        </div>
      ) : (
        <p className="sport-meta" style={{ marginTop: "0.8rem" }}>
          A game-to-game comparison appears once two games have coach marks.
        </p>
      )}
    </section>
  );
}
