"use client";

import { useState } from "react";
import { parseTrackCommand } from "@sport-vigil/track-command";
import { busiestFrame, clearestDetection, trackClaims, trackForLabel, type TrackClaim } from "@sport-vigil/track-labels";
import { clock } from "./CoachSignal";
import type { SportSnapshot } from "./types";

type Act = (body: Record<string, unknown>) => Promise<unknown>;
type Box = { id: string; tSec: number; bbox: [number, number, number, number]; trackId?: string; videoSourceId: string };
type Player = SportSnapshot["state"]["players"][number];
type SearchResult = {
  provider: string;
  locked: number;
  provisional: number;
  forward?: { windows: number };
  backward?: { windows: number };
  notes: string[];
};

export function playerTag(player?: Player) {
  if (!player) return "unknown player";
  return `${player.displayName}${player.jerseyNumber !== undefined ? ` · #${player.jerseyNumber}` : ""}`;
}

export function searchNote(result: SearchResult | undefined, name: string) {
  if (!result) return "";
  if (result.provider !== "osnet") {
    return `The body-match model is not running, so ${name} was only shown where a person identified them.`;
  }
  const where = `Searched ${result.backward?.windows ? "before and after" : "after"} the identified boxes.`;
  if (result.locked || result.provisional) {
    return `${where} Found ${result.locked} more confirmed and ${result.provisional} possible stretch(es) of ${name}. Possible stretches are not counted until checked.`;
  }
  return `${where} Other players looked just as similar to ${name}, so nothing else was claimed.`;
}

/** Name a tapped track, then search the whole match before and after it. One track belongs to one player. */
export async function identifyTrack(
  act: Act,
  snapshot: SportSnapshot,
  input: { matchId: string; playerId: string; box: Box; mode?: "replace" | "add" },
): Promise<string> {
  const { matchId, playerId, box } = input;
  const existing = snapshot.state.targetLocks?.find((row) => row.matchId === matchId && row.playerId === playerId);
  const mode = input.mode ?? (existing ? "add" : "replace");
  const data = (await act({
    action: "lock_target",
    matchId,
    playerId,
    videoSourceId: box.videoSourceId,
    trackId: box.trackId,
    detectionId: box.id,
    tSec: box.tSec,
    mode,
  })) as SportSnapshot;
  const lock = data.state.targetLocks?.find((row) => row.matchId === matchId && row.playerId === playerId);
  if (!lock) return "";
  return "Track confirmed from the visible player. Re-entry must be visually confirmed; no body-match inference was run.";
}

function claimText(row: TrackClaim, label: string) {
  if (row.claim === "NOT_THEM") return `${label} · not them`;
  const kind = row.claim === "VERIFIED" ? (row.identifiedByPerson ? "identified" : "verified") : "possible";
  return `${label} · ${clock(row.startSec)}–${clock(row.endSec)} · ${kind}`;
}

export function IdentifyPanel({
  snapshot,
  matchId,
  detections,
  labels,
  busy,
  act,
  seek,
  propose,
  onFollow,
}: {
  snapshot: SportSnapshot;
  matchId: string;
  detections: Box[];
  labels: Map<string, string>;
  busy: boolean;
  act: Act;
  seek: (at: number) => void;
  propose: (detectionId: string, playerId?: string) => void;
  onFollow: (playerId: string) => void;
}) {
  const [command, setCommand] = useState("");
  const [note, setNote] = useState("");
  const [proposal, setProposal] = useState("");
  const [shown, setShown] = useState<Array<{ label: string; trackId: string; startSec: number; endSec: number; owner?: string }>>([]);
  const players = snapshot.state.players;
  const claims = trackClaims(snapshot.state.targetLocks ?? [], matchId);
  const teamIds=new Set(snapshot.state.matches.find(m=>m.id===matchId)?.teams.map(t=>t.teamId)??[]);
  const roster=snapshot.state.rosters.filter(r=>teamIds.has(r.teamId)&&r.active!==false).flatMap(r=>{const p=players.find(p=>p.id===r.playerId&&p.active);return p?[{id:p.id,displayName:p.displayName,jerseyNumber:r.jerseyNumber??p.jerseyNumber}]:[];});
  const claimsKey = claims.map((row) => `${row.lockId}:${row.trackId}:${row.claim}`).join("|");
  const [seenClaims, setSeenClaims] = useState(claimsKey);
  if (seenClaims !== claimsKey) {
    setSeenClaims(claimsKey);
    setProposal("");
  }
  const ownerOf = (trackId: string) => claims.find((row) => row.trackId === trackId && row.claim === "VERIFIED")?.playerId;
  const name = (id?: string) => players.find((row) => row.id === id)?.displayName ?? "unknown player";
  const labelOf = (trackId: string) => labels.get(trackId) ?? "P?";
  const busiest = busiestFrame(detections);

  function focus(label: string, playerId?: string) {
    const trackId = trackForLabel(labels, label);
    const row = trackId ? clearestDetection(detections, trackId) : undefined;
    if (!row) {
      setNote(`No ${label} in this video.`);
      return undefined;
    }
    seek(row.tSec);
    propose(row.id, playerId);
    return trackId;
  }

  function run() {
    setShown([]);
    setNote("");
    setProposal("");
    const parsed = parseTrackCommand(
      command,
      roster,
    );
    if (parsed.kind === "UNSUPPORTED" || parsed.kind === "UNKNOWN") {
      setNote(parsed.reason);
      return;
    }
    if (parsed.kind === "IDENTIFY") {
      if (focus(parsed.label, parsed.playerId)) setProposal(`Check the crop: is ${parsed.label} ${playerTag(players.find((row) => row.id === parsed.playerId))}?`);
      return;
    }
    if (parsed.kind === "NEEDS_PLAYER") {
      if (focus(parsed.label)) setProposal(`Who is ${parsed.label}? Pick the player under the video.`);
      return;
    }
    if (parsed.kind === "AMBIGUOUS_PLAYER") {
      if (focus(parsed.label)) {
        setProposal(`${parsed.label} could be ${parsed.candidates.map((id) => playerTag(players.find((row) => row.id === id))).join(" or ")}. Pick one under the video.`);
      }
      return;
    }
    if(parsed.kind==="FOLLOW_JERSEY"){
      const ids=[...new Set(parsed.candidates)];
      if(ids.length!==1){setNote(ids.length?`Jersey #${parsed.jerseyNumber} belongs to multiple match roster players. Pick the correct player and confirm their visible jersey; no one was selected.`:`Jersey #${parsed.jerseyNumber} is not on the match roster. Add the player before following.`);return;}
      const id=ids[0]!; const verified=claims.filter(c=>c.playerId===id&&c.claim==="VERIFIED"&&c.identifiedByPerson&&detections.some(d=>d.trackId===c.trackId));
      const first=verified[0];if(first){onFollow(id);seek(first.startSec);setNote(`Following jersey #${parsed.jerseyNumber} through visually confirmed tracks. Unconfirmed re-entry and occlusion remain unknown.`);}
      else{setProposal(`Jersey #${parsed.jerseyNumber}: tap the visible player in the video, choose ${name(id)}, and confirm their jersey. Roster number alone does not identify a box.`);}
      return;
    }
    if (parsed.kind === "FOLLOW") {
      const trackId = focus(parsed.label);
      if (!trackId) return;
      const owner = ownerOf(trackId);
      if (owner) {
        onFollow(owner);
        setNote(`Following ${name(owner)}.`);
      } else {
        setProposal(`${parsed.label} is not identified yet. Who is ${parsed.label}? Pick the player under the video.`);
      }
      return;
    }
    const rows = parsed.labels.flatMap((label) => {
      const trackId = trackForLabel(labels, label);
      if (!trackId) return [];
      const times = detections.filter((row) => row.trackId === trackId).map((row) => row.tSec);
      const owner = ownerOf(trackId);
      return [{ label, trackId, startSec: Math.min(...times), endSec: Math.max(...times), owner: owner ? name(owner) : undefined }];
    });
    const missing = parsed.labels.filter((label) => !rows.some((row) => row.label === label));
    setShown(rows);
    setNote(
      [
        missing.length ? `Not in this video: ${missing.join(", ")}.` : "",
        parsed.timeNotApplied ? "The time range in your request was not applied. Every stretch of these boxes is shown." : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
  }

  const byPlayer = new Map<string, TrackClaim[]>();
  for (const row of claims) byPlayer.set(row.playerId, [...(byPlayer.get(row.playerId) ?? []), row]);

  return (
    <section className="sport-card">
      <h2>Identify &amp; Follow</h2>
      <p className="sport-meta">
        Tap a player OR enter their visible Player ID. P-numbers name a box the tracker followed, not a person. One player can have many
        boxes; a box never turns into another box.
      </p>
      <div className="sport-form" style={{ marginTop: "0.5rem" }}>
        <button type="button" className="sport-btn is-quiet" disabled={busiest === undefined} onClick={() => busiest !== undefined && seek(busiest)}>
          Jump to a frame with many players
        </button>
      </div>
      <form
        className="sport-form"
        style={{ marginTop: "0.5rem" }}
        onSubmit={(event) => {
          event.preventDefault();
          run();
        }}
      >
        <input
          value={command}
          onChange={(event) => setCommand(event.target.value)}
          placeholder="Follow number seven · P23 is number seven"
          aria-label="Track command"
          style={{ flex: 1, minWidth: 220 }}
        />
        <button type="submit" className="sport-btn">
          Go
        </button>
      </form>
      {proposal ? <p className="sport-meta" style={{ marginTop: "0.5rem" }}>{proposal}</p> : null}
      {note ? <p className="sport-meta" style={{ marginTop: "0.5rem" }}>{note}</p> : null}
      {shown.length ? (
        <div className="sport-timeline" style={{ marginTop: "0.4rem" }}>
          {shown.map((row) => (
            <button key={row.trackId} type="button" className="sport-chip" onClick={() => focus(row.label)}>
              {row.label} {clock(row.startSec)}–{clock(row.endSec)}
              {row.owner ? ` · ${row.owner}` : " · not identified"}
            </button>
          ))}
        </div>
      ) : null}

      <h3 style={{ marginTop: "1rem" }}>Identified players</h3>
      {byPlayer.size ? null : <p className="sport-meta">Nobody identified yet. Three to five identified players help the search tell teammates apart.</p>}
      {[...byPlayer.entries()].map(([playerId, rows]) => {
        const counted = rows.filter((row) => row.claim !== "NOT_THEM");
        const verified = counted.filter((row) => row.claim === "VERIFIED").length;
        const check = counted.length - verified;
        const lockId = rows[0].lockId;
        return (
          <div key={playerId} className="sport-row" style={{ display: "block", marginTop: "0.6rem" }}>
            <p>
              <strong>{playerTag(players.find((row) => row.id === playerId))}</strong>
            </p>
            <p className="sport-meta">
              Found in {counted.length} appearance period{counted.length === 1 ? "" : "s"}: {verified} verified
              {check ? `, ${check} need${check === 1 ? "s" : ""} a quick check` : ""}.
            </p>
            <div className="sport-timeline">
              {rows.map((row) => (
                <span key={`${row.trackId}:${row.index}`}>
                  <button
                    type="button"
                    className={row.claim === "VERIFIED" ? "sport-chip is-on" : "sport-chip"}
                    style={row.claim === "NOT_THEM" ? { opacity: 0.55 } : undefined}
                    onClick={() => seek(row.startSec)}
                  >
                    {claimText(row, labelOf(row.trackId))}
                  </button>
                  {row.claim === "POSSIBLE" ? (
                    <>
                      <button
                        type="button"
                        className="sport-chip"
                        disabled={busy}
                        onClick={() => act({ action: "decide_episode", lockId, index: row.index, decision: "CONFIRMED" }).catch(() => undefined)}
                      >
                        It&apos;s {name(playerId)}
                      </button>
                      <button
                        type="button"
                        className="sport-chip"
                        disabled={busy}
                        onClick={() => act({ action: "decide_episode", lockId, index: row.index, decision: "REJECTED" }).catch(() => undefined)}
                      >
                        Not them
                      </button>
                    </>
                  ) : null}
                  {row.identifiedByPerson ? (
                    <button
                      type="button"
                      className="sport-chip"
                      disabled={busy}
                      onClick={() => act({ action: "remove_identity", lockId, trackId: row.trackId }).catch(() => undefined)}
                    >
                      Remove
                    </button>
                  ) : null}
                </span>
              ))}
            </div>
            <div className="sport-form" style={{ marginTop: "0.4rem" }}>
              <button type="button" className="sport-btn is-quiet" onClick={() => onFollow(playerId)}>
                Follow
              </button>
              <button
                type="button"
                className="sport-btn is-quiet"
                disabled={busy}
                onClick={async () => {
                  const found = (await act({ action: "rediscover", lockId }).catch(() => undefined)) as { result?: SearchResult } | undefined;
                  setNote(searchNote(found?.result, name(playerId)));
                }}
              >
                Search again
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}
