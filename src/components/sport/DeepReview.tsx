"use client";
import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { clock } from "./CoachSignal";
import { FindAgain } from "./FindAgain";
import type { DeepBox, DeepReviewView } from "@sport-vigil/deep-review";

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const place = (b: DeepBox) => ({ left: `${b[0] * 100}%`, top: `${b[1] * 100}%`, width: `${(b[2] - b[0]) * 100}%`, height: `${(b[3] - b[1]) * 100}%` });

export function useDeepReview(matchId: string, videoSourceId?: string) {
  const [enabled, setEnabled] = useState(false);
  const [latest, setJob] = useState<DeepReviewView | null>(null);
  // Never show one video's result over another while the next one loads.
  const job = latest?.videoSourceId === videoSourceId ? latest : null;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [marking, setMarking] = useState(false);
  const [mark, setMark] = useState<{ t: number; box: DeepBox } | null>(null);
  const active = job?.status === "QUEUED" || job?.status === "RUNNING";
  const load = useCallback(async (signal?: AbortSignal) => {
    if (!videoSourceId) return;
    try {
      const res = await fetch(`/api/sport/deep-review?${new URLSearchParams({ matchId, videoSourceId })}`, { cache: "no-store", signal });
      const data = await res.json();
      if (res.ok) { setEnabled(data.enabled); setJob(data.job); }
    } catch { /* keep the last known state; the next poll retries */ }
  }, [matchId, videoSourceId]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    const timer = active ? setInterval(() => void load(controller.signal), 1500) : undefined;
    return () => { controller.abort(); clearInterval(timer); };
  }, [load, active]);
  async function send(body: Record<string, unknown>) {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/sport/deep-review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ matchId, videoSourceId, ...body }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Deep review failed");
      setJob(data.job); setMark(null); setMarking(false);
    } catch (e) { setError(e instanceof Error ? e.message : "Deep review failed"); }
    finally { setBusy(false); }
  }
  async function call(body: Record<string, unknown>) {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/sport/deep-review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ matchId, videoSourceId, ...body }) });
      if (!res.ok) throw new Error((await res.json()).error ?? "That did not work");
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : "That did not work"); return false; }
    finally { setBusy(false); }
  }
  return { matchId, videoSourceId, call, enabled, job, error, busy, marking, setMarking, mark, setMark, active, send };
}
type Deep = ReturnType<typeof useDeepReview>;

type Saved = { id: string; startSec: number; endSec: number; path: [number, number, number, number, number][] };

export function DeepReviewOverlay({ deep, time, videoRef, saved = [], name }: { deep: Deep; saved?: Saved[]; name?: string; time: number; videoRef: RefObject<HTMLVideoElement | null> }) {
  const from = useRef<[number, number] | null>(null);
  const { job, marking, mark, setMark } = deep;
  const at = (e: PointerEvent<HTMLDivElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  };
  if (marking) return (
    <div className="deep-draw" aria-label="Drag a box around the player"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); videoRef.current?.pause(); from.current = at(e); setMark(null); }}
      onPointerMove={(e) => {
        const a = from.current; if (!a) return;
        const b = at(e);
        setMark({ t: videoRef.current?.currentTime ?? time, box: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])] });
      }}
      onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }}>
      {mark ? <div className="deep-box is-marking" style={place(mark.box)} /> : null}
    </div>
  );
  const row = job?.status === "COMPLETE" ? job.observations?.reduce<NonNullable<DeepReviewView["observations"]>[number] | undefined>((best, o) => (!best || Math.abs(o.t - time) < Math.abs(best.t - time) ? o : best), undefined) : undefined;
  if (!row?.box || Math.abs(row.t - time) > 0.2) {
    const kept = saved.find((item) => time >= item.startSec - 0.2 && time <= item.endSec + 0.2);
    const at = kept?.path.reduce((best, item) => (Math.abs(item[0] - time) < Math.abs(best[0] - time) ? item : best));
    return at ? <div aria-hidden="true" className="deep-box" style={place([at[1], at[2], at[3], at[4]])}><span>{name ?? "Marked player"}</span></div> : null;
  }
  return <div aria-hidden="true" className={`deep-box ${row.state === "FOUND" ? "" : "is-unsure"}`} style={place(row.box)}><span>{row.state === "FOUND" ? "Marked player" : "Not confirmed"}</span></div>;
}

export type FollowFor = { playerId: string; name: string; time: number; saved: Saved[]; analyzed: boolean; durationSec: number; onSaved: () => Promise<unknown> };

export function DeepReviewPanel({ deep, selected, seek, videoRef, player }: { deep: Deep; player?: FollowFor; selected?: { tSec: number; bbox: DeepBox }; seek: (t: number) => void; videoRef: RefObject<HTMLVideoElement | null> }) {
  const { enabled, job, error, busy, marking, setMarking, mark, setMark, active, send } = deep;
  const [said, setSaid] = useState("");
  if (!enabled) return null;
  const savedJob = player?.saved.find((row) => row.id === `follow:${job?.id}`);
  async function keep(untilSec?: number) {
    if (!player || !job) return;
    const ok = await deep.call({ action: "confirm", playerId: player.playerId, reviewId: job.id, untilSec });
    if (ok) { await player.onSaved(); setSaid(`Saved as ${player.name}.`); }
  }
  async function drop(followId: string) {
    if (await deep.call({ action: "remove", followId })) { await player?.onSaved(); setSaid("Removed."); }
  }
  const rows = job?.observations ?? [];
  const found = rows.filter((r) => r.state === "FOUND");
  const stop = job?.stoppedAtSec;
  return (
    <section className="sport-card" style={{ marginTop: ".75rem" }} aria-label="Deep review">
      <h3>{player ? `Follow ${player.name} through the game` : "Deep review (experimental)"}</h3>
      <p className="sport-meta">{player ? `Mark ${player.name} once. We follow them until they are hidden or leave the picture, up to ten minutes at a time. You check it before it counts.` : "Mark one player and follow them until they are lost, up to ten minutes at a time. It runs on this computer. It does not identify anyone or change stats."}</p>
      {active ? (
        <>
          <p role="status" className="sport-meta">{job!.status === "QUEUED" ? "Waiting for the analysis worker" : `Following the player · reached ${clock(job!.startSec + job!.done * 0.25)} in the video`}</p>
          <progress {...(job!.total > 240 ? {} : { value: job!.done, max: job!.total })} style={{ width: "100%", accentColor: "#8df5ba" }} aria-label="Deep review progress" />
          <button type="button" className="sport-btn" disabled={busy} onClick={() => void send({ action: "cancel" })}>Cancel deep review</button>
        </>
      ) : marking ? (
        <>
          <p role="status" className="sport-meta">{mark ? `Player marked at ${mark.t.toFixed(2)}s. Drag again to change it.` : "Drag a close box around the player on the video. To move the video first, choose Stop marking."}</p>
          <div className="sport-form">
            <button type="button" className="sport-btn" disabled={busy || !mark} onClick={() => mark && void send({ action: "start", startSec: mark.t, box: mark.box })}>Follow this player</button>
            <button type="button" className="sport-btn is-quiet" onClick={() => { setMarking(false); setMark(null); }}>Stop marking</button>
          </div>
        </>
      ) : (
        <>
          {job?.status === "COMPLETE" ? (
            <div role="status">
              <p>Box shown in {found.length} of {rows.length} samples, {job.startSec.toFixed(1)}s to {(found.at(-1)?.t ?? job.startSec).toFixed(1)}s.</p>
              <p className="sport-meta">{stop != null ? `Stopped at ${stop.toFixed(1)}s because the camera cut, the player was hidden or the box jumped. Mark them again when they are clear to continue.` : "Watch it back to check the box stays on the right player, especially in crowds."}</p>
              <div className="sport-timeline">
                <button type="button" className="sport-chip" onClick={() => seek(job.startSec)}>View start</button>
                {stop != null ? <button type="button" className="sport-chip" onClick={() => seek(stop)}>View stop {stop.toFixed(1)}s</button> : null}
              </div>
              {player && found.length > 1 ? (
                savedJob ? <p className="sport-meta">Counted for {player.name}: {clock(savedJob.startSec)} to {clock(savedJob.endSec)}.</p> : (
                  <div style={{ marginTop: ".5rem" }}>
                    <p><strong>Play it back. Is the box on {player.name} the whole time?</strong></p>
                    <div className="sport-form">
                      <button type="button" className="sport-btn" disabled={busy} onClick={() => void keep()}>Yes, count all of it</button>
                      <button type="button" className="sport-btn is-quiet" disabled={busy || player.time < job.startSec + 0.25 || player.time > found.at(-1)!.t} onClick={() => void keep(player.time)}>Only up to {clock(player.time)}</button>
                    </div>
                  </div>
                )
              ) : null}
            </div>
          ) : null}
          {job?.status === "FAILED" ? <p role="status" className="sport-meta">{job.note}</p> : null}
          <div className="sport-form">
            <button type="button" className="sport-btn" disabled={busy} onClick={() => { videoRef.current?.pause(); setMarking(true); }}>{job?.status === "COMPLETE" ? "Mark a player again" : "Mark a player"}</button>
            {selected ? <button type="button" className="sport-btn is-quiet" disabled={busy} onClick={() => void send({ action: "start", startSec: selected.tSec, box: selected.bbox })}>Follow the selected box</button> : null}
          </div>
        </>
      )}
      {said ? <p role="status" className="sport-meta">{said}</p> : null}
      {player && player.saved.length && !active && !marking && (job?.status !== "COMPLETE" || savedJob) ? (
        <FindAgain key={player.saved.map((row) => row.id + row.endSec).join()} matchId={deep.matchId} videoSourceId={deep.videoSourceId} player={player} busy={busy} seek={seek}
          onPick={(tSec, box) => void send({ action: "start", startSec: tSec, box })} />
      ) : null}
      {player?.saved.length ? (
        <div className="sport-list">
          {player.saved.map((row) => (
            <div key={row.id} className="sport-row">
              <button type="button" className="sport-chip is-on" onClick={() => seek(row.startSec)}>{clock(row.startSec)}–{clock(row.endSec)} {player.name}</button>
              <button type="button" className="sport-chip" onClick={() => seek(row.endSec)}>Go to end</button>
              <button type="button" className="sport-chip" disabled={busy} aria-label={`Remove ${clock(row.startSec)} to ${clock(row.endSec)}`} onClick={() => void drop(row.id)}>Remove</button>
            </div>
          ))}
        </div>
      ) : null}
      {error ? <p role="alert" className="sport-meta">{error}</p> : null}
    </section>
  );
}
