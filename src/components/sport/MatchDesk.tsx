"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { smartFrame } from "@sport-vigil/smart-frame";
import { jerseyReview } from "@sport-vigil/jersey-review";
import { trackClaims, trackLabels, trackOwners } from "@sport-vigil/track-labels";
import { AnalysisJobPanel } from "./AnalysisJobPanel";
import { AstraReview } from "./AstraReview";
import { CoachSignal } from "./CoachSignal";
import { QuickLog, playLabel } from "./QuickLog";
import { DeepReviewOverlay, DeepReviewPanel, useDeepReview } from "./DeepReview";
import { IdentifyPanel, identifyTrack, playerTag } from "./IdentifyPanel";
import { nearestFrame, TapToLock } from "./TapToLock";
import type { AnalystAnswer } from "./types";
import { uploadResumable } from "./resumable-client";
import { useSport } from "./useSport";

const EVENT_TYPES = ["TOUCH", "PASS", "RECEIVE", "SHOT", "GOAL", "SAVE", "TURNOVER", "TACKLE", "INTERCEPTION"] as const;

const RESULTS: Record<string, [string, string][] | undefined> = {
  PASS: [["COMPLETED", "Completed"], ["INCOMPLETE", "Missed"]],
  SHOT: [["GOAL", "Goal"], ["ON_TARGET", "On target"], ["OFF_TARGET", "Off target"], ["BLOCKED", "Blocked"]],
};

export function MatchDesk({ matchId }: { matchId: string }) {
  const { snapshot, error, busy, answer, setAnswer, act } = useSport();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [consent,setConsent]=useState(false);
  const [time, setTime] = useState(0);
  const [eventResult, setEventResult] = useState("");
  const [eventType, setEventType] = useState<(typeof EVENT_TYPES)[number]>("PASS");
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [question, setQuestion] = useState("How many passes did #10 complete?");
  const [note, setNote] = useState("");
  const [processNote, setProcessNote] = useState("");
  const [followId, setFollowId] = useState("");
  const [selectedDetectionId, setSelectedDetectionId] = useState("");
  const [identifyId, setIdentifyId] = useState("");

  const match = snapshot?.state.matches.find((row) => row.id === matchId);
  const video = snapshot?.state.videoSources.find((row) => row.matchId === matchId);
  const deep = useDeepReview(matchId, video?.id);
  const events = (snapshot?.state.events ?? []).filter((row) => row.matchId === matchId && !row.rejected);
  const allDetections = snapshot?.state.detections, allBalls = snapshot?.state.ballDetections, videoId = video?.id;
  const videoDetections = useMemo(() => (allDetections ?? []).filter((row) => row.matchId === matchId && row.videoSourceId === videoId), [allDetections, matchId, videoId]);
  const balls = useMemo(() => (allBalls ?? []).filter((row) => row.matchId === matchId && row.videoSourceId === videoId), [allBalls, matchId, videoId]);
  const players = snapshot?.state.players ?? [];
  const calibration = (snapshot?.state.calibrations ?? []).find((row) => row.matchId === matchId);
  const moments = (snapshot?.state.moments ?? []).filter((row) => row.matchId === matchId && row.videoSourceId===video?.id);
  const labels = useMemo(() => trackLabels(videoDetections), [videoDetections]);
  const owners = new Map(
    [...trackOwners(trackClaims(snapshot?.state.targetLocks ?? [], matchId))].map(([trackId, playerId]) => [
      trackId,
      players.find((row) => row.id === playerId)?.displayName ?? "identified",
    ]),
  );
  const selectedDetection = videoDetections.find((row) => row.id === selectedDetectionId);
  const selectedLabel = selectedDetection?.trackId ? labels.get(selectedDetection.trackId) : undefined;
  const selectedOwner = selectedDetection?.trackId ? owners.get(selectedDetection.trackId) : undefined;
  const followLock = (snapshot?.state.targetLocks ?? []).find((row) => row.matchId === matchId && row.playerId === followId);

  const frameBoxes = {
    players: nearestFrame(videoDetections, time),
    balls: nearestFrame(balls.filter(row=>row.videoSourceId===video?.id), time).filter((row) => row.bbox && row.observed && !row.predicted),
  };

  if (!snapshot) return <p className="sport-meta">{error || "Loading match…"}</p>;
  if (!match) return <p className="sport-meta">That match is not in the sports workspace.</p>;

  const review=followId?jerseyReview({playerId:followId,teamIds:match.teams.map(t=>t.teamId),claims:trackClaims(snapshot.state.targetLocks??[],matchId),people:videoDetections,balls,events}):undefined;
  const playerName = (id?: string) => players.find((player) => player.id === id)?.displayName ?? "unknown player";

  async function seek(at: number) {
    const node = videoRef.current;
    if (node) {
      node.currentTime = at;
      setTime(at);
    }
  }

  async function upload(file: File) {
    if(!consent){setProcessNote("Confirm recording permission first.");return;}
    await uploadResumable(file,matchId,setProcessNote);
    setProcessNote("Recording uploaded.");
    await act({ action: "ensure" });
  }

  async function findMoments() {
    if (!video) return;
    setProcessNote("Looking for candidate moments. This can take a few minutes the first time. These clips are not stats.");
    const res = await fetch("/api/sport/moments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ matchId, videoSourceId: video.id }),
    });
    const data = (await res.json()) as { result?: { note?: string; status?: string }; error?: string };
    setProcessNote(data.result?.note ?? data.error ?? "Moment search failed");
    await act({ action: "ensure" });
  }

  async function ask() {
    const res = await fetch("/api/sport/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ matchId, question }),
    });
    const data = (await res.json()) as { answer?: AnalystAnswer; error?: string };
    if (data.answer) setAnswer(data.answer);
    if (data.error) setProcessNote(data.error);
  }

  return (
    <div>
      <p className="sport-kicker">Match desk</p>
      <h1 style={{ fontFamily: "var(--font-serif), serif", fontSize: "1.8rem", margin: "0.15rem 0 0.4rem" }}>{match.name}</h1>
      <p className="sport-meta" style={{ marginBottom: "0.8rem" }}>
        <Link href="/sport">Team</Link>
        {video ? ` · ${video.label}` : " · no video yet"}
        {followId ? ` · following ${playerName(followId)}` : ""}
      </p>
      {error ? <div className="sport-banner">{error}</div> : null}
      <div className="sport-banner">
        Cyan selection is not identity. Boxes are detections. Stats stay empty until the ledger has events. Replay is not a second goal.
      </div>
      <div className="sport-banner">
        {calibration && (calibration.quality === "usable" || calibration.quality === "strong")
          ? `Pitch calibration ${calibration.quality}. RMSE ${calibration.reprojectionRmseM?.toFixed(2) ?? "?"} m. One homography is one camera view. Distance still requires an observed path without gaps.`
          : "Pitch calibration is missing or too weak. Distance, speed, and heatmaps stay off. Image motion is not player movement."}
      </div>

      <div className="sport-grid cols-2">
        <section className="sport-card">
          <h2>Video</h2>
          {video ? (
            <TapToLock
              videoSrc={`/api/sport/media/${video.id}`}
              videoRef={videoRef}
              detections={videoDetections}
              balls={balls}
              time={time}
              onTime={setTime}
              selectedId={selectedDetectionId}
              onSelect={setSelectedDetectionId}
              showTrackIds
              labels={labels}
              owners={owners}
              overlay={<DeepReviewOverlay deep={deep} time={time} videoRef={videoRef}/>}
              framing={smartFrame({time,playerId:followId,people:videoDetections,balls,claims:trackClaims(snapshot.state.targetLocks??[],matchId)})}
              confirm={{
                prompt: selectedOwner
                  ? `${selectedLabel ?? "This box"} is identified as ${selectedOwner}.`
                  : identifyId
                    ? `Is ${selectedLabel ?? "this box"} ${playerTag(players.find((row) => row.id === identifyId))}?`
                    : `Who is ${selectedLabel ?? "this box"}?`,
                extra: (
                  <select value={identifyId} onChange={(event) => setIdentifyId(event.target.value)} aria-label="Who is this player">
                    <option value="">Choose from the roster</option>
                    {players.map((player) => (
                      <option key={player.id} value={player.id}>
                        {playerTag(player)}
                      </option>
                    ))}
                  </select>
                ),
                confirmLabel: "Confirm",
                busy: busy || !identifyId,
                onConfirm: async (box) => {
                  setProcessNote(`Confirming ${selectedLabel ?? "the box"} from the selected frame…`);
                  try {
                    const message = await identifyTrack(act, snapshot, { matchId, playerId: identifyId, box });
                    setFollowId(identifyId);
                    setProcessNote(message);
                    setSelectedDetectionId("");
                  } catch {
                    setProcessNote("");
                  }
                },
              }}
            />
          ) : (
            <div className="sport-video">
              <p className="sport-meta" style={{ padding: "2rem" }}>
                Upload a match recording.
              </p>
            </div>
          )}
          <p className="sport-meta" style={{ margin: "0.5rem 0" }}>
            t = {time.toFixed(2)}s
          </p>
          <div className="sport-form">
            <label className="sport-meta"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> I have permission to upload and analyze this recording.</label>
            <input
              type="file"
              accept="video/*"
              disabled={!consent || busy}
              onChange={async (event) => {
                const file = event.target.files?.[0];
                if(file)try{await upload(file);}catch(e){setProcessNote(e instanceof Error?e.message:"Upload failed");}
                event.target.value="";
              }}
            />



          </div>
          {video?<AnalysisJobPanel key={video.id} matchId={matchId} videoSourceId={video.id} disabled={busy} onComplete={()=>act({action:"ensure"})}/>:null}
          {video?<DeepReviewPanel deep={deep} selected={selectedDetection} seek={seek} videoRef={videoRef}/>:null}
          {video?<AstraReview key={video.id} matchId={matchId} videoSourceId={video.id} time={time} seek={seek}/>:null}
          {processNote ? <p className="sport-meta" style={{ marginTop: "0.6rem" }}>{processNote}</p> : null}
        </section>

        <section className="sport-card">
          <h2>Pitch (image space)</h2>
          <p className="sport-meta" style={{ marginBottom: "0.5rem" }}>
            Not meters. Calibration is not usable, so this is box-center plotting only.
          </p>
          <div className="sport-pitch" aria-label="Image-space pitch">
            {frameBoxes.players.map((box) => (
              <span
                key={box.id}
                className="sport-dot"
                style={{ left: `${((box.bbox[0] + box.bbox[2]) / 2) * 100}%`, top: `${((box.bbox[1] + box.bbox[3]) / 2) * 100}%` }}
              />
            ))}
            {frameBoxes.balls.map((box) =>
              box.bbox ? (
                <span
                  key={box.id}
                  className="sport-dot ball"
                  style={{ left: `${((box.bbox[0] + box.bbox[2]) / 2) * 100}%`, top: `${((box.bbox[1] + box.bbox[3]) / 2) * 100}%` }}
                />
              ) : null,
            )}
          </div>
          <h3 style={{ marginTop: "1rem" }}>Ask analyst</h3>
          <div className="sport-form">
            <input value={question} onChange={(e) => setQuestion(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
            <button type="button" className="sport-btn" onClick={ask}>
              Ask ledger
            </button>
          </div>
          {answer ? (
            <div style={{ marginTop: "0.7rem" }}>
              <p>{answer.text}</p>
              {"events" in answer
                ? answer.events.map((event) => (
                    <button key={event.id} type="button" className="sport-chip" onClick={() => seek(event.startSec)}>
                      {event.type} {event.startSec.toFixed(1)}s
                    </button>
                  ))
                : null}
            </div>
          ) : (
            <p className="sport-meta" style={{ marginTop: "0.5rem" }}>
              OpenAI cannot invent a pass count. Unmapped questions stay UNKNOWN.
            </p>
          )}
        </section>
      </div>

      <div className="sport-grid cols-2" style={{ marginTop: "1rem" }}>
        <section className="sport-card">
          <h2>Review clips</h2>
          <p className="sport-meta">Local ball-activity review and any existing semantic candidates. Review the video; these are not verified events or player identities.</p>
          <div className="sport-timeline">
            {moments.length ? (
              moments.map((moment) => (
                <button key={moment.id} type="button" className="sport-chip" onClick={() => seek(moment.startSec)}>
                  {moment.label} {moment.startSec.toFixed(1)}–{moment.endSec.toFixed(1)}s
                </button>
              ))
            ) : (
              <p className="sport-meta">No candidate clips yet.</p>
            )}
          </div>
        </section>
        <section className="sport-card">
          <h2>Ledger</h2>
          <div className="sport-timeline">
            {events.length ? (
              events
                .filter((event) => !followId || event.fromPlayerId === followId || event.toPlayerId === followId)
                .map((event) => (
                  <button key={event.id} type="button" className="sport-chip is-on" onClick={() => seek(event.startSec)}>
                    {playLabel(event)} {event.startSec.toFixed(1)}s
                  </button>
                ))
            ) : (
              <p className="sport-meta">No events. Label what you see, or wait for the event engine after real perception.</p>
            )}
          </div>
          <form
            className="sport-form"
            style={{ marginTop: "0.8rem" }}
            onSubmit={async (event) => {
              event.preventDefault();
              await act({
                action: "record_event",
                matchId,
                type: eventType,
                startSec: time,
                result: eventResult || undefined,
                fromPlayerId: fromId || undefined,
                toPlayerId: toId || undefined,
                teamId: match.teams[0]?.teamId,
                note,
              });
              setNote("");
            }}
          >
            <select value={eventType} onChange={(e) => { setEventType(e.target.value as (typeof EVENT_TYPES)[number]); setEventResult(""); }}>
              {EVENT_TYPES.map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
            {RESULTS[eventType] ? (
              <select aria-label="Result" value={eventResult} onChange={(e) => setEventResult(e.target.value)} required>
                <option value="">Result</option>
                {RESULTS[eventType].map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            ) : null}
            <select value={fromId} onChange={(e) => setFromId(e.target.value)}>
              <option value="">From</option>
              {players.map((player) => (
                <option key={player.id} value={player.id}>
                  {player.jerseyNumber !== undefined ? `#${player.jerseyNumber} ` : ""}
                  {player.displayName}
                </option>
              ))}
            </select>
            <select value={toId} onChange={(e) => setToId(e.target.value)}>
              <option value="">To</option>
              {players.map((player) => (
                <option key={player.id} value={player.id}>
                  {player.jerseyNumber !== undefined ? `#${player.jerseyNumber} ` : ""}
                  {player.displayName}
                </option>
              ))}
            </select>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Evidence note" />
            <button type="submit" disabled={busy}>
              Log at {time.toFixed(1)}s
            </button>
          </form>
        </section>

        <section className="sport-card">
          <h2>Follow / stats</h2>
          <select value={followId} onChange={(e) => setFollowId(e.target.value)}>
            <option value="">Choose a roster player</option>
            {players.map((player) => (
              <option key={player.id} value={player.id}>
                {player.jerseyNumber !== undefined ? `#${player.jerseyNumber} ` : ""}
                {player.displayName}
              </option>
            ))}
          </select>
          {followLock ? (
            <div style={{ marginTop: "0.7rem" }}>
              <p>
                {(() => {
                  const here = followLock.appearances.find(
                    (row) => row.coachDecision !== "REJECTED" && time >= row.startSec && time <= row.endSec,
                  );
                  if (!here) return `Not confirmed here · ${playerName(followLock.playerId)}`;
                  const shown = labels.get(here.trackId) ?? "P?";
                  return here.state === "LOCKED" || here.coachDecision === "CONFIRMED"
                    ? `${playerName(followLock.playerId)} on ${shown}`
                    : `Possible ${playerName(followLock.playerId)} on ${shown}`;
                })()}
              </p>
              <p className="sport-meta">{followLock.note}</p>
              {followLock.videoSourceId===video?.id&&followLock.reviewHints?.length?<div className="sport-timeline"><p className="sport-meta">Appearance-only suggestions. Open a box and confirm visually; not counted.</p>{followLock.reviewHints.filter(h=>videoDetections.some(d=>d.id===h.detectionId)&&!owners.has(h.trackId)).map(h=><button key={h.detectionId} className="sport-chip" type="button" onClick={()=>{void seek(h.tSec);setSelectedDetectionId(h.detectionId);setIdentifyId(followLock.playerId);}}>{labels.get(h.trackId)??"Player box"} · {h.tSec.toFixed(1)}s</button>)}</div>:null}
              {followLock.candidates.length ? (
                <p className="sport-meta">
                  Last search compared {followLock.candidates.length} box(es):{" "}
                  {followLock.candidates
                    .filter((row) => !row.eliminated)
                    .slice(0, 6)
                    .map((row) => labels.get(row.trackId) ?? "P?")
                    .join(", ") || "none"}
                  {followLock.candidates.filter((row) => !row.eliminated).length > 6
                    ? ` and ${followLock.candidates.filter((row) => !row.eliminated).length - 6} more`
                    : ""}{" "}
                  still looked plausible. A tie is not a match.
                </p>
              ) : null}
            </div>
          ) : (
            <p className="sport-meta" style={{ marginTop: "0.6rem" }}>
              Identify a player on the video to follow them. A later box is not this player unless the search agrees or you confirm it.
            </p>
          )}
          {review?<div className="sport-banner" aria-label="Jersey review"><strong>Player &amp; team review</strong><p>{review.confirmedPlayerFrames} confirmed player samples · {review.observedBallFrames} observed ball samples · {review.playerAndBallFrames} shared samples</p><p>Player attack actions: {review.player.attack} · defensive actions: {review.player.defense} · turnovers: {review.player.turnovers}</p>{review.teams.map(t=><p key={t.teamId}>{snapshot.state.teams.find(x=>x.id===t.teamId)?.name??"Team"}: attack {t.attack} · defense {t.defense}</p>)}<p>{review.recommendation.text}</p>{"atSec" in review.recommendation?<button type="button" className="sport-chip" onClick={()=>seek(review.recommendation.atSec!)}>Review evidence at {review.recommendation.atSec}s</button>:null}<p className="sport-meta">{review.scope}</p></div>:null}
          <div className="sport-list" style={{ marginTop: "0.7rem" }}>
            {snapshot.playerStats
              .filter((row) => row.matchId === matchId && (!followId || row.playerId === followId))
              .map((row) => {
                const player = players.find((item) => item.id === row.playerId);
                return (
                  <Link key={`${row.matchId}:${row.playerId}`} href={`/sport/player/${encodeURIComponent(row.playerId)}`}>
                    <span>
                      {player?.jerseyNumber !== undefined ? `#${player.jerseyNumber} ` : ""}
                      {player?.displayName}
                    </span>
                    <span className="sport-meta">
                      {row.passesCompleted}/{row.passesAttempted} passes · {row.shots} shots
                    </span>
                  </Link>
                );
              })}
          </div>
          {!snapshot.playerStats.some((row) => row.matchId === matchId) ? (
            <p className="sport-meta">No ledger stats for this match yet.</p>
          ) : null}
        </section>

        {followId && video ? (
          <QuickLog key={followId} snapshot={snapshot} matchId={matchId} playerId={followId} teamId={match.teams[0]?.teamId} videoRef={videoRef} busy={busy} act={act} seek={seek} />
        ) : null}

        <IdentifyPanel
          snapshot={snapshot}
          matchId={matchId}
          detections={videoDetections}
          labels={labels}
          busy={busy}
          act={act}
          seek={seek}
          propose={(detectionId, playerId) => {
            setSelectedDetectionId(detectionId);
            setIdentifyId(playerId ?? "");
          }}
          onFollow={setFollowId}
        />

        <CoachSignal
          snapshot={snapshot}
          matchId={matchId}
          videoSourceId={video?.id}
          playerId={followId}
          time={time}
          busy={busy}
          act={act}
          seek={seek}
        />
      </div>
    </div>
  );
}
