"use client";
import { useCallback, useEffect, useState } from "react";
import type { GalleryPerson, GalleryView } from "@sport-vigil/player-gallery";
import { clock } from "./CoachSignal";

type Next = { people: GalleryPerson[]; more: boolean; question: boolean; atSec?: number };

/** Pick your player from pictures, then tap them again at moments where they are missing. The app suggests; only a yes counts. */
export function PlayerGallery({ matchId, videoSourceId, playerId, name, seek, onSaved }: { matchId: string; videoSourceId: string; playerId: string; name: string; seek: (t: number) => void; onSaved: () => Promise<unknown> }) {
  const [view, setView] = useState<GalleryView | null>(null);
  const [next, setNext] = useState<Next | null>(null);
  const [from, setFrom] = useState(0);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [out, setOut] = useState<number[]>([]);
  const look = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch(`/api/sport/gallery?${new URLSearchParams({ matchId, videoSourceId, playerId })}`, { cache: "no-store", signal });
      if (res.ok) setView((await res.json()).gallery);
    } catch { /* keep the last known state; the next look retries */ }
  }, [matchId, videoSourceId, playerId]);
  const ready = view?.status === "COMPLETE" || view?.status === "FAILED";
  useEffect(() => {
    const stop = new AbortController();
    void look(stop.signal);
    const timer = ready ? undefined : setInterval(() => void look(stop.signal), 3000);
    return () => { stop.abort(); clearInterval(timer); };
  }, [look, ready]);
  async function send(body: Record<string, unknown>) {
    const res = await fetch("/api/sport/gallery", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ matchId, videoSourceId, playerId, ...body }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "That did not work. Try again.");
    return data;
  }
  async function work(fn: () => Promise<void>) {
    setBusy(true); setSaid("");
    try { await fn(); } catch (e) { setSaid(e instanceof Error ? e.message : "That did not work. Try again."); } finally { setBusy(false); }
  }
  const show = (at = 0, group?: number) => work(async () => { setNext(await send({ action: "next", from: at, group })); setOut([]); setFrom(at); });
  const answer = (groups: number[], said: "YES" | "NO" | "SKIP", not: number[] = []) => work(async () => {
    setView((await send({ action: "answer", groups, answer: said, not })).gallery);
    if (said === "YES") await onSaved();
    setNext(await send({ action: "next" })); setFrom(0);
  });
  const undo = () => work(async () => { setView((await send({ action: "undo" })).gallery); await onSaved(); setNext(null); });
  if (!view?.enabled) return null;
  const person = next?.question ? next.people[0] : undefined, others = next?.question ? next.people.slice(1) : [], kept = others.filter((row) => !out.includes(row.group));
  return (
    <section className="sport-card" style={{ marginTop: ".75rem" }} aria-label="Find your player in pictures">
      <h3>{view.picked ? `Find more of ${name}` : `Which one is ${name}?`}</h3>
      {view.status === "FAILED" ? <p className="sport-meta">{view.note}</p> : view.status !== "COMPLETE" ? (
        <><p role="status" className="sport-meta">Sorting everyone in the match into people. This starts when the analysis is finished.</p><progress value={view.done} max={view.total} style={{ width: "100%", accentColor: "#8df5ba" }} aria-label="Sorting people" /></>
      ) : (
        <>
          <p className="sport-meta">{view.picked ? `${clock(view.foundSec)} of ${name} found so far. Each tap finds more.` : `Pick ${name} from the match. No shirt number is needed. Nothing counts until you say yes.`}</p>
          {person ? (
            <div role="group" aria-label={`Is this ${name}?`}>
              <p><strong>Is this {name} in every picture?</strong> If one of them is somebody else, choose No.</p>
              <div className="find-people is-question">
                {person.pictures.map((row) => (
                  <button key={row.tSec} type="button" aria-label={`Watch ${clock(row.tSec)}`} onClick={() => seek(row.tSec)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={row.picture} alt={`At ${clock(row.tSec)}`} />
                    <span>{clock(row.tSec)}</span>
                  </button>
                ))}
              </div>
              {others.length ? (
                <>
                  <p><strong>VIGIL thinks these are {name} too.</strong> Tap any that are not. The ones you leave are added with your yes.</p>
                  <div className="find-people">
                    {others.map((row, i) => {
                      const off = out.includes(row.group);
                      return (
                        <button key={row.group} type="button" disabled={busy} aria-pressed={!off} aria-label={`${name} too, picture ${i + 1}`} style={off ? { opacity: 0.35 } : undefined} onClick={() => setOut(off ? out.filter((group) => group !== row.group) : [...out, row.group])}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={row.pictures[0]!.picture} alt={`At ${clock(row.pictures[0]!.tSec)}`} />
                          <span>{off ? "Not added" : clock(row.pictures[0]!.tSec)}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : null}
              <div className="sport-form">
                <button type="button" className="sport-btn" disabled={busy} onClick={() => void answer([person.group, ...kept.map((row) => row.group)], "YES", out)}>Yes, this is {name}</button>
                <button type="button" className="sport-btn is-quiet" disabled={busy} onClick={() => void answer([person.group], "NO")}>No</button>
                <button type="button" className="sport-btn is-quiet" disabled={busy} onClick={() => void answer([person.group], "SKIP")}>Not sure</button>
              </div>
            </div>
          ) : next?.people.length ? (
            <>
              {next.atSec !== undefined ? <p><strong>Tap {name}.</strong> This is who was there at <button type="button" className="sport-chip is-on" onClick={() => seek(next.atSec!)}>{clock(next.atSec)}</button></p> : null}
              <div className="find-people">
                {next.people.map((row, i) => (
                  <button key={row.group} type="button" disabled={busy} aria-label={`This looks like ${name}, person ${from + i + 1}`} onClick={() => void show(0, row.group)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={row.pictures[0]!.picture} alt={`Person ${from + i + 1}`} />
                  </button>
                ))}
              </div>
              {next.atSec === undefined ? <p className="sport-meta">The same person can appear more than once.</p> : (
                <div className="sport-form">
                  <button type="button" className="sport-btn is-quiet" disabled={busy} onClick={() => void answer(next.people.map((row) => row.group), "NO")}>{name} is not here</button>
                  <button type="button" className="sport-btn is-quiet" disabled={busy} onClick={() => void answer(next.people.map((row) => row.group), "SKIP")}>Not sure, ask another</button>
                </div>
              )}
            </>
          ) : next ? <p role="status" className="sport-meta">Nobody else to ask about. You can still mark {name} in the video.</p> : null}
          <div className="sport-form">
            {!next ? <button type="button" className="sport-btn" disabled={busy} onClick={() => void show()}>{busy ? "Looking…" : view.picked ? `Find more of ${name}` : "Show me the people"}</button> : null}
            {next && !next.question && next.atSec === undefined && next.more ? <button type="button" className="sport-btn is-quiet" disabled={busy} onClick={() => void show(from + next.people.length)}>{busy ? "Looking…" : "Show more people"}</button> : null}
            {person ? <button type="button" className="sport-btn is-quiet" disabled={busy} onClick={() => void show(from)}>Back</button> : null}
            {view.answered ? <button type="button" className="sport-btn is-quiet" disabled={busy} onClick={() => void undo()}>Undo last answer</button> : null}
          </div>
        </>
      )}
      {said ? <p role="alert" className="sport-meta">{said}</p> : null}
    </section>
  );
}
