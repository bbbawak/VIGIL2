"use client";
import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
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
  return { enabled, job, error, busy, marking, setMarking, mark, setMark, active, send };
}
type Deep = ReturnType<typeof useDeepReview>;

export function DeepReviewOverlay({ deep, time, videoRef }: { deep: Deep; time: number; videoRef: RefObject<HTMLVideoElement | null> }) {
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
  if (!row?.box || Math.abs(row.t - time) > 0.2) return null;
  return <div aria-hidden="true" className={`deep-box ${row.state === "FOUND" ? "" : "is-unsure"}`} style={place(row.box)}><span>{row.state === "FOUND" ? "Marked player" : "Not confirmed"}</span></div>;
}

export function DeepReviewPanel({ deep, selected, seek, videoRef }: { deep: Deep; selected?: { tSec: number; bbox: DeepBox }; seek: (t: number) => void; videoRef: RefObject<HTMLVideoElement | null> }) {
  const { enabled, job, error, busy, marking, setMarking, mark, setMark, active, send } = deep;
  if (!enabled) return null;
  const rows = job?.observations ?? [];
  const found = rows.filter((r) => r.state === "FOUND");
  const stop = job?.stoppedAtSec;
  return (
    <section className="sport-card" style={{ marginTop: ".75rem" }} aria-label="Deep review">
      <h3>Deep review (experimental)</h3>
      <p className="sport-meta">Mark one player and follow them for up to 30 seconds. It runs on this computer and takes a minute or two. It does not identify anyone or change stats.</p>
      {active ? (
        <>
          <p role="status" className="sport-meta">{job!.status === "QUEUED" ? "Waiting for the analysis worker" : `Following the player · ${job!.done} / ${job!.total}`}</p>
          <progress value={job!.done} max={job!.total} style={{ width: "100%", accentColor: "#8df5ba" }} aria-label="Deep review progress" />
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
              <p className="sport-meta">{stop != null ? `Stopped at ${stop.toFixed(1)}s because the player was hidden or the box jumped. Mark them again there to continue.` : "Watch it back to check the box stays on the right player, especially in crowds."}</p>
              <div className="sport-timeline">
                <button type="button" className="sport-chip" onClick={() => seek(job.startSec)}>View start</button>
                {stop != null ? <button type="button" className="sport-chip" onClick={() => seek(stop)}>View stop {stop.toFixed(1)}s</button> : null}
              </div>
            </div>
          ) : null}
          {job?.status === "FAILED" ? <p role="status" className="sport-meta">{job.note}</p> : null}
          <div className="sport-form">
            <button type="button" className="sport-btn" disabled={busy} onClick={() => { videoRef.current?.pause(); setMarking(true); }}>{job?.status === "COMPLETE" ? "Mark a player again" : "Mark a player"}</button>
            {selected ? <button type="button" className="sport-btn is-quiet" disabled={busy} onClick={() => void send({ action: "start", startSec: selected.tSec, box: selected.bbox })}>Follow the selected box</button> : null}
          </div>
        </>
      )}
      {error ? <p role="alert" className="sport-meta">{error}</p> : null}
    </section>
  );
}
