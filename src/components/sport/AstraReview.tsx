"use client";
import { useEffect, useRef, useState } from "react";
import type { AstraReport } from "@sport-vigil/adapters/astra-video";

export function AstraReview({ matchId, videoSourceId, time, seek }: { matchId: string; videoSourceId: string; time: number; seek: (seconds: number) => void }) {
  const [enabled, setEnabled] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<AstraReport | null>(null);
  const [error, setError] = useState("");
  const current = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/sport/astra-review", { cache: "no-store", signal: controller.signal }).then(r => r.json()).then(data => { if (!controller.signal.aborted) setEnabled(data.enabled === true); }).catch(() => {});
    return () => { controller.abort(); current.current?.abort(); };
  }, []);
  if (!enabled) return null;
  async function review() {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setBusy(true); setError(""); setReport(null);
    try {
      const response = await fetch("/api/sport/astra-review", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ matchId, videoSourceId, startSec: Math.max(0, time), durationSec: 30, authorizedAdultFootage: authorized }),
      });
      const data = await response.json();
      if (!response.ok || !data.report) throw new Error(data.error || "Review unavailable.");
      if (!controller.signal.aborted) setReport(data.report);
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Review unavailable."); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  function downloadReport() {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = "vigil-astra-review.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section className="sport-card" style={{ marginTop: "1rem" }}>
    <h3>Astra visual review (private pilot)</h3>
    <p className="sport-meta">Review up to 30 seconds starting at the playhead. Selected video frames are sent to OpenAI; the original video stays here. API charges may apply. Suggestions never change your match statistics.</p>
    <label><input type="checkbox" checked={authorized} disabled={busy} onChange={e => setAuthorized(e.target.checked)} /> I confirm this is adult footage and I have permission to send its frames for external AI analysis.</label>
    <div style={{ marginTop: ".5rem" }}>
      <button type="button" disabled={!authorized || busy} onClick={() => void review()}>{busy ? "Reviewing video…" : "Review this interval"}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {report && <div aria-live="polite">
      <p className="sport-meta">Unverified AI candidates · {report.sampledSeconds.length} sampled timestamps · {report.startSec.toFixed(1)}–{report.endSec.toFixed(1)}s</p>
      <button type="button" onClick={downloadReport}>Download review JSON</button>
      {report.candidates.length === 0 && <p>No supported candidates returned. This does not mean no plays occurred.</p>}
      <ul>{report.candidates.map(c => <li key={c.kind + c.tSec}><button type="button" onClick={() => seek(c.tSec)}>{c.tSec.toFixed(1)}s · {c.kind}</button> {c.description} <small>Review required · evidence {c.evidenceSeconds.join(", ")}s</small></li>)}</ul>
      {report.limitations.map((s,i) => <p key={i} className="sport-meta">{s}</p>)}
    </div>}
  </section>;
}
