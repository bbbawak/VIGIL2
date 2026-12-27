"use client";
import { useState } from "react";
import { clock } from "./CoachSignal";
import type { FollowFor } from "./DeepReview";
import type { DeepBox } from "@sport-vigil/deep-review";
import type { WhoIsIt } from "@sport-vigil/suggestions";

/** After the player is lost: small pictures of who is on screen next. The viewer picks, the app never does. */
export function FindAgain({ matchId, videoSourceId, player, busy, seek, onPick }: { matchId: string; videoSourceId?: string; player: FollowFor; busy: boolean; seek: (t: number) => void; onPick: (tSec: number, box: DeepBox) => void }) {
  const [who, setWho] = useState<WhoIsIt | null>(null);
  const [looking, setLooking] = useState(false);
  const [said, setSaid] = useState("");
  const { name } = player;
  // The first time the player stops being followed, not the end of the last stretch.
  const rows = [...player.saved].sort((a, b) => a.startSec - b.startSec);
  let lostAt = rows[0]?.endSec ?? 0;
  for (const row of rows) if (row.startSec <= lostAt + 1) lostAt = Math.max(lostAt, row.endSec);
  if (player.durationSec && lostAt >= player.durationSec - 1) return null;
  async function look(fromSec: number) {
    setLooking(true); setSaid("");
    try {
      const res = await fetch("/api/sport", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "who_is_it", matchId, videoSourceId, playerId: player.playerId, fromSec }) });
      const data = (await res.json()) as { who?: WhoIsIt | null; error?: string };
      if (!res.ok) throw new Error(data.error ?? "That did not work. Try again.");
      setWho(data.who ?? null);
      if (data.who) seek(data.who.tSec);
      else setSaid("Nobody was seen after this moment.");
    } catch (e) { setSaid(e instanceof Error ? e.message : "That did not work. Try again."); }
    finally { setLooking(false); }
  }
  return (
    <div className="find-again" role="group" aria-label={`Find ${name} again`}>
      <h4>Find {name} again</h4>
      {!player.analyzed ? <p className="sport-meta">We lost {name} at {clock(lostAt)}. Start the analysis below and we can show you who to pick from next.</p> : who ? (
        <>
          <p><strong>Which one is {name}?</strong> This is {clock(who.tSec)}. Pick only if you are sure.</p>
          <div className="find-people">
            {who.people.map((row, i) => (
              <button key={row.detectionId} type="button" disabled={busy || looking} aria-label={`This is ${name}, person ${i + 1}`} onClick={() => onPick(who.tSec, row.bbox)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={row.picture} alt={`Person ${i + 1}`} />
              </button>
            ))}
          </div>
          <div className="sport-form">
            <button type="button" className="sport-btn is-quiet" disabled={busy || looking} onClick={() => void look(who.tSec + 2)}>{looking ? "Looking…" : "Not here, look later"}</button>
            <button type="button" className="sport-btn is-quiet" onClick={() => setWho(null)}>Close</button>
          </div>
        </>
      ) : (
        <>
          <p className="sport-meta">We lost {name} at {clock(lostAt)}. We can show you who is on screen next, and you tap {name}.</p>
          <button type="button" className="sport-btn" disabled={busy || looking} onClick={() => void look(lostAt + 0.5)}>{looking ? "Looking…" : `Find ${name} again`}</button>
        </>
      )}
      {said ? <p role="status" className="sport-meta">{said}</p> : null}
    </div>
  );
}
