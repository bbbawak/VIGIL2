"use client";

import Link from "next/link";
import { useState } from "react";
import { useSport } from "./useSport";

export function SportHome() {
  const { snapshot, error, busy, act, refresh } = useSport();
  const [name, setName] = useState("");
  const [jersey, setJersey] = useState("");
  const [position, setPosition] = useState("CM");
  const [matchName, setMatchName] = useState("");

  if (!snapshot) {
    return <p className="sport-meta">{error || "Opening VIGIL2…"}</p>;
  }

  const team = snapshot.state.teams[0];
  const coach = snapshot.state.coaches[0];

  return (
    <div>
      <p className="sport-kicker">Coach workspace</p>
      <h1 style={{ fontFamily: "var(--font-serif), serif", fontSize: "2rem", margin: "0.2rem 0 0.6rem" }}>
        {team?.name ?? "VIGIL2"}
      </h1>
      <p className="sport-meta" style={{ marginBottom: "1rem" }}>
        {coach ? `Coach ${coach.name}` : "No coach yet"} · status {snapshot.status.SPORT_VIGIL_STATUS} · phase {snapshot.status.PHASE_COMPLETE}
      </p>
      <div className="sport-banner">
        Numbers appear only from the event ledger. Player/ball boxes appear only after a processed video. A green synthetic clip is for playback testing, not soccer analytics.
      </div>
      {error ? <p className="sport-banner">{error}</p> : null}

      <div className="sport-grid cols-3">
        <section className="sport-card" id="matches">
          <h2>Matches</h2>
          <div className="sport-list">
            {snapshot.state.matches.map((match) => (
              <Link key={match.id} href={`/sport/match/${encodeURIComponent(match.id)}`}>
                <span>{match.name}</span>
                <span className="sport-meta">{match.videoSourceIds.length} video</span>
              </Link>
            ))}
          </div>
          <form
            className="sport-form"
            style={{ marginTop: "0.8rem" }}
            onSubmit={async (event) => {
              event.preventDefault();
              await act({ action: "create_match", name: matchName || "New match" });
              setMatchName("");
            }}
          >
            <input value={matchName} onChange={(e) => setMatchName(e.target.value)} placeholder="Match name" />
            <button type="submit" disabled={busy}>
              Create match
            </button>
          </form>
        </section>

        <section className="sport-card" id="players">
          <h2>Roster</h2>
          <div className="sport-list">
            {snapshot.state.players.map((player) => (
              <Link key={player.id} href={`/sport/player/${encodeURIComponent(player.id)}`}>
                <span>
                  {player.jerseyNumber !== undefined ? `#${player.jerseyNumber} ` : ""}
                  {player.displayName}
                </span>
                <span className="sport-meta">{player.primaryPosition}</span>
              </Link>
            ))}
          </div>
          <form
            className="sport-form"
            style={{ marginTop: "0.8rem" }}
            onSubmit={async (event) => {
              event.preventDefault();
              await act({ action: "add_player", displayName: name, jerseyNumber: jersey, position });
              setName("");
              setJersey("");
            }}
          >
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Player name" required />
            <input value={jersey} onChange={(e) => setJersey(e.target.value)} placeholder="#" style={{ width: 64 }} />
            <select value={position} onChange={(e) => setPosition(e.target.value)}>
              {["GK", "RB", "CB", "LB", "DM", "CM", "AM", "RW", "LW", "ST"].map((pos) => (
                <option key={pos}>{pos}</option>
              ))}
            </select>
            <button type="submit" disabled={busy}>
              Add player
            </button>
          </form>
        </section>

        <section className="sport-card" id="training">
          <h2>Training</h2>
          {snapshot.state.drills.length ? (
            <div className="sport-list">
              {snapshot.state.drills.map((drill) => (
                <div key={drill.id}>
                  <strong>{drill.name}</strong>
                  <p className="sport-meta">{drill.whyThisPlayer}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="sport-meta">No drills yet. Label match events, write an observation that cites them, then generate a drill.</p>
          )}
          <button type="button" className="sport-btn" style={{ marginTop: "0.8rem" }} onClick={() => refresh()} disabled={busy}>
            Refresh
          </button>
        </section>
      </div>
    </div>
  );
}
