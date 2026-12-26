"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { trackClaims, trackLabels, trackOwners } from "@sport-vigil/track-labels";
import { clock, markLabel } from "./CoachSignal";
import { identifyTrack } from "./IdentifyPanel";
import { AnalysisJobPanel } from "./AnalysisJobPanel";
import { TargetEvidence } from "./TargetEvidence";
import { GameCapture } from "./GameCapture";
import { smartFrame } from "@sport-vigil/smart-frame";
import { TapToLock } from "./TapToLock";
import { DeepReviewOverlay, DeepReviewPanel, useDeepReview } from "./DeepReview";
import { QuickLog } from "./QuickLog";
import type { CoachMeView, PassportView, PlayerGameView, SportSnapshot } from "./types";
import { uploadResumable } from "./resumable-client";
import { useSport } from "./useSport";

const REEL_CHOICES = [
  { kind: "GAME_REEL", label: "Full game reel" },
  { kind: "SIXTY", label: "60 seconds" },
  { kind: "BEST", label: "Best moments (goals, saves, tackles)" },
  { kind: "COACH", label: "Coach review" },
  { kind: "RECRUITING", label: "Recruiting" },
] as const;

const PRESENCE_TEXT: Record<PlayerGameView["moments"][number]["presence"], string> = {
  LOCKED_PRESENT: "with",
  POSSIBLE: "possibly with",
  NOT_PRESENT: "not with",
  NON_SPECIFIC: "",
};

type Reel = NonNullable<SportSnapshot["state"]["reels"]>[number];

/** Parent flow: one tap names the player, then every number on the page comes from that lock or a coach mark. */
export function ParentFilm() {
  const { snapshot, error, busy, act } = useSport();
  const params = useSearchParams();
  const router = useRouter();
  const roster = snapshot?.state.players ?? [];
  const playerId = params.get("player") ?? (roster.length === 1 ? roster[0].id : "");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [note, setNote] = useState("");
  const [uploading, setUploading] = useState(false);
  const [consent,setConsent]=useState(false);
  const [time, setTime] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [game, setGame] = useState<PlayerGameView | null>(null);
  const [passport, setPassport] = useState<PassportView | null>(null);
  const [reelKind, setReelKind] = useState<string>("GAME_REEL");
  const [reel, setReel] = useState<Reel | null>(null);
  const [question, setQuestion] = useState("What should we work on?");
  const [coach, setCoach] = useState<CoachMeView | null>(null);
  const [copied, setCopied] = useState(false);
  const [retap, setRetap] = useState<"" | "replace" | "add">("");
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoShape, setVideoShape] = useState(16 / 9);

  const player = snapshot?.state.players.find((row) => row.id === playerId);
  const name = player?.displayName ?? "your player";
  const matches = snapshot?.state.matches ?? [];
  const realVideo = (matchId: string) =>
    snapshot?.state.videoSources.find((row) => row.matchId === matchId && row.storagePath && !/synthetic/i.test(row.label));
  const wantedMatch = params.get("match") ?? "";
  const activeMatchId =
    (wantedMatch && matches.some((row) => row.id === wantedMatch) ? wantedMatch : "") ||
    matches.find((row) => realVideo(row.id))?.id ||
    matches[0]?.id ||
    "";
  const video = activeMatchId ? realVideo(activeMatchId) : undefined;
  const deep = useDeepReview(activeMatchId, video?.id);
  // A full match has hundreds of thousands of boxes; sort them out once, not on every video tick.
  const allDetections = snapshot?.state.detections, allBalls = snapshot?.state.ballDetections, videoId = video?.id;
  const detections = useMemo(() => (allDetections ?? []).filter((row) => row.videoSourceId === videoId), [allDetections, videoId]);
  const balls = useMemo(() => (allBalls ?? []).filter((row) => row.videoSourceId === videoId), [allBalls, videoId]);
  const lock = (snapshot?.state.targetLocks ?? []).find(
    (row) => row.matchId === activeMatchId && row.playerId === playerId && (!row.videoSourceId || row.videoSourceId === video?.id),
  );
  const moments = (snapshot?.state.moments ?? []).filter((row) => row.videoSourceId === video?.id);
  const labels = useMemo(() => trackLabels(detections), [detections]);
  const claims = trackClaims(snapshot?.state.targetLocks ?? [], activeMatchId);
  const framingClaims = claims.map(c=>({...c,identifiedByPerson:c.identifiedByPerson||snapshot?.state.targetLocks?.find(l=>l.id===c.lockId)?.appearances[c.index]?.coachDecision==="CONFIRMED"}));
  const owners = new Map(
    [...trackOwners(claims)].map(([trackId, owner]) => [trackId, snapshot?.state.players.find((row) => row.id === owner)?.displayName ?? "identified"]),
  );
  const mine = claims.filter((row) => row.playerId === playerId && row.claim !== "NOT_THEM");
  const labelOf = (trackId: string) => trackId.startsWith("follow:") ? "followed and checked by you" : labels.get(trackId) ?? "P?";
  const selectedBox = detections.find((row) => row.id === selectedId);
  const selectedLabel = selectedBox?.trackId ? labels.get(selectedBox.trackId) : undefined;
  const selectedOwner = selectedBox?.trackId ? owners.get(selectedBox.trackId) : undefined;
  const lockKey = lock ? lock.appearances.map((row) => `${row.trackId}:${row.startSec}:${row.state}:${row.coachDecision ?? ""}`).join("|") : "";
  const follows = (snapshot?.state.follows ?? [])
    .filter((row) => row.videoSourceId === video?.id && row.playerId === playerId)
    .sort((a, b) => a.startSec - b.startSec);
  const playsKey = (snapshot?.state.events ?? []).filter((row) => !row.rejected && row.matchId === activeMatchId).length;
  const followsKey = follows.map((row) => `${row.id}:${row.endSec}`).join("|");
  const marksKey = (snapshot?.state.coachMarks ?? []).filter((row) => row.matchId === activeMatchId && row.playerId === playerId).length;

  const scopeKey = `${playerId}|${activeMatchId}`;
  const [scope, setScope] = useState(scopeKey);
  if (scope !== scopeKey) {
    setScope(scopeKey);
    setGame(null);
    setReel(null);
    setCoach(null);
    setSelectedId("");
    setRetap("");
    deep.setMarking(false);
    deep.setMark(null);
  }

  const fetchGame = useCallback(
    () =>
      fetch("/api/sport", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "player_game", matchId: activeMatchId, playerId }),
      }).then((res) => res.json() as Promise<{ game?: PlayerGameView; passport?: PassportView; error?: string }>),
    [playerId, activeMatchId],
  );

  const photoCount = snapshot?.state.playerPhotos.length ?? 0;
  useEffect(() => {
    if (!playerId || !activeMatchId) return;
    let alive = true;
    fetchGame().then((data) => {
      if (!alive) return;
      if (data.game) setGame(data.game);
      if (data.passport) setPassport(data.passport);
      if (data.error) setNote(data.error);
    });
    return () => {
      alive = false;
    };
  }, [fetchGame, playerId, activeMatchId, lockKey, followsKey, playsKey, marksKey, moments.length, photoCount]);


  if (!snapshot) return <p className="sport-meta">{error || "Opening My Game…"}</p>;

  function seek(t: number) {
    const node = videoRef.current;
    if (!node) return;
    node.currentTime = t;
    setTime(t);
  }

  async function upload(file: File, recordedConsent=false) {
    if(!consent&&!recordedConsent){setNote("Confirm recording and upload permission first.");return;}
    if (!activeMatchId) return;
    setUploading(true);
    setNote("Uploading the game…");
    try {
      await uploadResumable(file,activeMatchId,setNote);
      setNote("Game is in. Next: find the players in the video.");
      await act({ action: "ensure" });
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  async function addPhotos(files: FileList) {
    if (!player || !files.length) return;
    if(!window.confirm("Confirm you have permission to upload these player photos. They will be stored privately without cross-match embeddings."))return;
    const form = new FormData();
    form.set("playerId", player.id);
    form.set("photoConsent","true");
    form.set("view", "match_kit");
    for (const file of Array.from(files).slice(0, 6)) form.append("file", file);
    setNote("Saving photos…");
    const res = await fetch("/api/sport/photo", { method: "POST", body: form });
    const data = (await res.json()) as { error?: string; passport?: { stored: number; provider: string; note?: string } };
    setNote(
      data.error ??
        (data.passport?.provider !== "osnet"
          ? data.passport?.note ?? "Photos saved without a body signature."
          : "Photos saved. They help suggest where the player is; they never lock anyone on their own."),
    );
    await act({ action: "ensure" });
  }

  async function confirmLock(box: { id: string; trackId?: string; tSec: number; videoSourceId: string; bbox: [number, number, number, number] }) {
    if (!player || !box.trackId || !snapshot) return;
    const mode = retap === "add" ? "add" : "replace";
    setNote(`Searching the whole game before and after this box for ${name}…`);
    try {
      const message = await identifyTrack(act, snapshot, { matchId: activeMatchId, playerId: player.id, box, mode });
      setSelectedId("");
      setRetap("");
      setNote(message);
    } catch {
      setNote("");
    }
  }

  function relock(mode: "replace" | "add") {
    setSelectedId("");
    setRetap(mode);
    setNote(
      mode === "replace"
        ? `Tap ${name} again. Confirming replaces the stretches for this game.`
        : `Scrub to anywhere ${name} is clear and tap them, or type their Player ID. Their other stretches stay.`,
    );
  }

  async function makeReel(kind = reelKind) {
    if (!player) return;
    setReel(null);
    setNote("Cutting the highlight…");
    const data = (await act({ action: "make_reel", matchId: activeMatchId, playerId: player.id, kind }).catch(() => ({}))) as { reel?: Reel };
    if (data.reel) {
      setReel(data.reel);
      setNote(data.reel.note);
    }
  }

  async function askCoach() {
    if (!player) return;
    const res = await fetch("/api/sport", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "coach_me", matchId: activeMatchId, playerId: player.id, question }),
    });
    const data = (await res.json()) as { answer?: CoachMeView; error?: string };
    if (data.answer) setCoach(data.answer);
    if (data.error) setNote(data.error);
  }

  const duration = game?.durationSec ?? videoDuration;
  const pct = (sec: number) => (duration > 0 ? `${Math.min(100, Math.max(0, (sec / duration) * 100))}%` : "0%");
  // Kept right under the video so a parent can watch and tap at the same time.
  const quickLog = player && video ? (
    <QuickLog key={scopeKey} snapshot={snapshot} matchId={activeMatchId} playerId={player.id}
      teamId={matches.find((row) => row.id === activeMatchId)?.teams[0]?.teamId} videoRef={videoRef} busy={busy} act={act} seek={seek} />
  ) : null;
  const followPanel = player && video ? (
    <DeepReviewPanel deep={deep} seek={seek} videoRef={videoRef}
      player={{ playerId: player.id, name, time, saved: follows, onSaved: () => act({ action: "ensure" }) }} />
  ) : null;
  const reelUrl = reel?.status === "ready" ? `/api/sport/reel/${reel.id}` : "";

  return (
    <div>
      <p className="sport-kicker">For parents</p>
      <h1 style={{ fontFamily: "var(--font-serif), serif", fontSize: "2rem", margin: "0.2rem 0 0.5rem" }}>My Game</h1>
      <p className="sport-meta" style={{ marginBottom: "1rem", maxWidth: 680 }}>
        Show us your player once. We follow them as far as the video can prove, and say so when we lose them.
      </p>
      {error ? <div className="sport-banner">{error}</div> : null}

      <div className="sport-timeline">
        {snapshot.state.players.map((row) => (
          <Link
            key={row.id}
            className={row.id === playerId ? "sport-chip is-on" : "sport-chip"}
            href={`/sport/film?player=${encodeURIComponent(row.id)}${activeMatchId ? `&match=${encodeURIComponent(activeMatchId)}` : ""}`}
          >
            {row.jerseyNumber !== undefined ? `#${row.jerseyNumber} ` : ""}
            {row.displayName}
          </Link>
        ))}
      </div>

      {!player ? (
        snapshot.state.players.length ? (
          <p className="sport-meta" style={{ marginTop: "1rem" }}>
            Choose your player.
          </p>
        ) : (
          <section className="sport-card" style={{ marginTop: "1rem" }}>
            <h2>Add your player to start</h2>
            <p className="sport-meta">Then come back here to add a game video.</p>
            <Link className="sport-btn" style={{ display: "inline-block", marginTop: ".75rem", textDecoration: "none" }} href="/sport#players">
              Add a player
            </Link>
          </section>
        )
      ) : (
        <>
          <section className="sport-card" style={{ marginTop: "1rem" }}>
            <h2>
              {player.jerseyNumber !== undefined ? `#${player.jerseyNumber} ` : ""}
              {player.displayName}
            </h2>
            <div className="sport-form" style={{ marginTop: "0.4rem" }}>
              <label className="sport-meta">
                Game{" "}
                <select
                  value={activeMatchId}
                  onChange={(event) => {
                    router.push(`/sport/film?player=${encodeURIComponent(player.id)}&match=${encodeURIComponent(event.target.value)}`);
                  }}
                >
                  {matches.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                      {row.playedOn ? ` · ${row.playedOn}` : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="sport-meta">
                Photos (optional){" "}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={busy}
                  onChange={(event) => {
                    const files = event.target.files;
                    if (files) void addPhotos(files);
                    event.target.value = "";
                  }}
                />
              </label>
              <Link className="sport-chip" href={`/sport/player/${encodeURIComponent(player.id)}`}>
                Season journey
              </Link>
            </div>
            {passport?.photos.length ? (
              <div className="sport-photos" style={{ marginTop: "0.5rem" }}>
                {passport.photos.map((photo) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={photo.id} src={`/api/sport/photo?id=${encodeURIComponent(photo.id)}`} alt={`${player.displayName} reference`} />
                ))}
              </div>
            ) : null}
            {note ? <p className="sport-meta" style={{ marginTop: "0.6rem" }}>{note}</p> : null}
          </section>

          {video&&lock&&<TargetEvidence key={activeMatchId+":"+player.id} playerId={player.id} matchId={activeMatchId} name={name} onSeek={seek}/>}
          <section className="sport-card" style={{ marginTop: "1rem" }}>
            {!video ? (
              <>
                <GameCapture key={activeMatchId+":"+player.id} matchId={activeMatchId} name={name} number={player.jerseyNumber}
                  teams={(matches.find(m=>m.id===activeMatchId)?.teams??[]).map(t=>({id:t.teamId,name:snapshot.state.teams.find(v=>v.id===t.teamId)?.name??t.side,kit:/^(TEAM_[AB]|REFEREE|UNKNOWN)$/.test(t.kit)?"":t.kit}))}
                  onConfirm={target=>act({action:"set_capture_target",matchId:activeMatchId,playerId:player.id,...target})}
                  onUpload={file=>upload(file,true)} disabled={busy || uploading || !activeMatchId}/>
              </>
            ) : (lock || follows.length) && !retap ? (
              <>
                <h2>{name}&apos;s game</h2>
                <div className="sport-video" style={{ aspectRatio: videoShape }}>
                  <video
                    ref={videoRef}
                    controls
                    preload="auto"
                    src={`/api/sport/media/${video.id}`}
                    onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
                    onLoadedMetadata={(event) => {
                      const { duration: length, videoWidth, videoHeight } = event.currentTarget;
                      setVideoDuration(length);
                      if (time > 0 && time < length) event.currentTarget.currentTime = time; // keep the place when this view opens
                      if (videoWidth && videoHeight) setVideoShape(videoWidth / videoHeight);
                    }}
                  />
                  <DeepReviewOverlay deep={deep} time={time} videoRef={videoRef} saved={follows} name={name} />
                </div>
                {quickLog}
                {followPanel}
                {game ? (
                  <>
                    <div className="sport-band" aria-label="Where the player is confirmed">
                      {game.stretches.map((row) => (
                        <span
                          key={`s${row.startSec}`}
                          className="is-locked"
                          title={`${name} ${clock(row.startSec)}–${clock(row.endSec)}`}
                          onClick={() => seek(row.startSec)}
                          style={{ left: pct(row.startSec), width: `calc(${pct(row.endSec)} - ${pct(row.startSec)})` }}
                        />
                      ))}
                      {game.possible.map((row) => (
                        <span
                          key={`p${row.index}`}
                          className="is-possible"
                          title={`Possible ${name}`}
                          onClick={() => seek(row.startSec)}
                          style={{ left: pct(row.startSec), width: `calc(${pct(row.endSec)} - ${pct(row.startSec)})` }}
                        />
                      ))}
                      {game.marks.map((row) => (
                        <span
                          key={row.id}
                          className="is-mark"
                          title={markLabel(row.kind)}
                          onClick={() => seek(row.startSec)}
                          style={{ left: pct(row.startSec), width: `calc(${pct(row.endSec)} - ${pct(row.startSec)})` }}
                        />
                      ))}
                      <span className="is-head" style={{ left: pct(time) }} />
                    </div>
                    <p className="sport-meta">Green: {name} confirmed. Striped: possibly {name}. Blue: coach marks.</p>
                    <div className="sport-row" style={{ flexWrap: "wrap", gap: "0.4rem" }}>
                      <span>
                        {name} is confirmed in {game.stretches.length} part{game.stretches.length === 1 ? "" : "s"} of the video
                        {game.possible.length ? `, ${game.possible.length} need${game.possible.length === 1 ? "s" : ""} a quick check` : ""}.
                      </span>
                      {game.possible.length ? (
                        <a className="sport-chip" href="#possible">
                          Review {game.possible.length}
                        </a>
                      ) : null}
                      <button
                        type="button"
                        className="sport-chip is-on"
                        disabled={busy}
                        onClick={() => {
                          setReelKind("GAME_REEL");
                          void makeReel("GAME_REEL");
                        }}
                      >
                        Watch {name}&apos;s game
                      </button>
                    </div>
                    {mine.length ? (
                    <p className="sport-meta">
                      Boxes:{" "}
                      {mine
                        .map((row) => `${labelOf(row.trackId)} ${row.claim === "VERIFIED" ? (row.identifiedByPerson ? "identified" : "confirmed") : "possible"}`)
                        .join(" · ")}
                      . A P-number is a box the tracker followed, not {name}.
                    </p>
                    ) : null}

                    <div className="sport-stat">
                      <div>
                        <strong>{clock(Math.round(game.counts.lockedSeconds))}</strong>
                        <span className="sport-meta">confirmed on film</span>
                      </div>
                      <div>
                        <strong>{game.stretches.length}</strong>
                        <span className="sport-meta">confirmed stretches</span>
                      </div>
                      <div>
                        <strong>{game.possible.length}</strong>
                        <span className="sport-meta">possible, not counted</span>
                      </div>
                      <div>
                        <strong>{game.counts.confirmedMoments}</strong>
                        <span className="sport-meta">clips with {name}</span>
                      </div>
                      <div>
                        <strong>{game.counts.marks}</strong>
                        <span className="sport-meta">coach marks</span>
                      </div>
                    </div>

                    {game.nearBall.length ? (
                      <>
                        <h3>Check these moments</h3>
                        <p className="sport-meta">The ball was seen close to {name}. Look, then tap what happened. Nothing here is counted.</p>
                        <div className="sport-timeline">
                          {game.nearBall.map((row) => (
                            <button key={row.startSec} type="button" className="sport-chip" onClick={() => seek(Math.max(0, row.startSec - 1))}>
                              {clock(row.startSec)}
                            </button>
                          ))}
                        </div>
                      </>
                    ) : null}

                    <h3>Where we saw {name}</h3>
                    {game.stretches.map((row) => (
                      <div key={`row${row.startSec}`} className="sport-row">
                        <button type="button" className="sport-chip is-on" onClick={() => seek(row.startSec)}>
                          {clock(row.startSec)}–{clock(row.endSec)}
                        </button>
                        <span className="sport-meta">
                          {row.trackIds.map(labelOf).join(", ")} · {(row.endSec - row.startSec).toFixed(1)}s{row.coachConfirmed && !row.trackIds.every((id) => id.startsWith("follow:")) ? " · confirmed by coach" : ""}
                        </span>
                      </div>
                    ))}
                    {game.gaps.map((row) => (
                      <div key={`gap${row.startSec}`} className="sport-row">
                        <button type="button" className="sport-chip" onClick={() => seek(row.startSec)}>
                          {clock(row.startSec)}–{clock(row.endSec)}
                        </button>
                        <span className="sport-meta">Could not confirm {name} here.</span>
                      </div>
                    ))}

                    {game.possible.length ? (
                      <>
                        <h3 id="possible">Possible {name}</h3>
                        <p className="sport-meta">Not counted and not in reels until a coach confirms.</p>
                        {game.possible.map((row) => (
                          <div key={`pos${row.index}`} className="sport-row">
                            <button type="button" className="sport-chip" onClick={() => seek(row.startSec)}>
                              {labelOf(row.trackId)} · {clock(row.startSec)}–{clock(row.endSec)}
                            </button>
                            <button
                              type="button"
                              className="sport-chip"
                              disabled={busy}
                              onClick={() => lock && act({ action: "decide_episode", lockId: lock.id, index: row.index, decision: "CONFIRMED" }).catch(() => undefined)}
                            >
                              Coach: it&apos;s {name}
                            </button>
                            <button
                              type="button"
                              className="sport-chip"
                              disabled={busy}
                              onClick={() => lock && act({ action: "decide_episode", lockId: lock.id, index: row.index, decision: "REJECTED" }).catch(() => undefined)}
                            >
                              Coach: not them
                            </button>
                          </div>
                        ))}
                      </>
                    ) : null}

                    {lock?.reviewHints?.length?<><h3>Review similar appearances</h3><p className="sport-meta">These are not confirmed identities. Check the video before adding a stretch.</p><div className="sport-timeline">{lock.reviewHints.filter(h=>detections.some(d=>d.id===h.detectionId)&&!owners.has(h.trackId)).map(h=><button key={h.detectionId} type="button" className="sport-chip" onClick={()=>{seek(h.tSec);setRetap("add");setSelectedId(h.detectionId);setNote("Review this appearance and confirm only if you recognize your player.");}}>{labelOf(h.trackId)} · {clock(h.tSec)}</button>)}</div></>:null}
                    <h3>Clips</h3>
                    {!game.moments.length && !game.nonSpecificWindows.length ? (
                      <p className="sport-meta">
                        {video.momentSearch?.status === "ready" || video.momentSearch?.status === "unavailable"
                          ? "No clips came back for this game."
                          : "Automatic external clip search is off. Use confirmed player stretches or coach marks to create a reel."}
                      </p>
                    ) : null}
                    {game.nonSpecificWindows.map((row) => (
                      <div key={`ns${row.startSec}`} className="sport-row">
                        <span className="sport-chip">{row.labels.join(", ")}</span>
                        <span className="sport-meta">
                          Matched the whole clip ({clock(row.startSec)}–{clock(row.endSec)}), so it does not point at a moment. Not counted.
                        </span>
                      </div>
                    ))}
                    {game.moments
                      .filter((row) => row.presence !== "NON_SPECIFIC")
                      .map((row) => (
                        <div key={row.momentId} className="sport-row">
                          <button
                            type="button"
                            className={row.presence === "LOCKED_PRESENT" ? "sport-chip is-on" : "sport-chip"}
                            onClick={() => seek(row.startSec)}
                          >
                            {row.label} {clock(row.startSec)}
                          </button>
                          <span className="sport-meta">
                            {PRESENCE_TEXT[row.presence]} {name}. {row.presence === "LOCKED_PRESENT" ? `${name} is on screen; that does not mean ${name} did it.` : row.reason}
                          </span>
                        </div>
                      ))}

                    {detections.length ? <p className="sport-meta" style={{ marginTop: "0.6rem" }}>
                      Saw {name} somewhere we missed?{" "}
                      <button type="button" className="sport-chip" disabled={busy} onClick={() => relock("add")}>
                        Add another stretch
                      </button>{" "}
                      Wrong person?{" "}
                      <button type="button" className="sport-chip" disabled={busy} onClick={() => relock("replace")}>
                        Tap {name} again
                      </button>
                    </p> : (
                      <AnalysisJobPanel key={video.id} matchId={activeMatchId} videoSourceId={video.id} disabled={busy} onComplete={()=>act({action:"ensure"})}/>
                    )}
                  </>
                ) : (
                  <p className="sport-meta">Loading the game…</p>
                )}
              </>
            ) : (
              <>
                <h2>{retap === "add" ? `Show us ${name} again` : `Show us ${name} once`}</h2>
                <p className="sport-meta" style={{ marginBottom: "0.6rem" }}>
                  Scrub to anywhere in the game where {name} is clear. Tap them, or type the Player ID shown above them (like P23). We show
                  you the person before naming them.
                </p>
                <TapToLock
                  videoSrc={`/api/sport/media/${video.id}`}
                  videoRef={videoRef}
                  detections={detections}
                  time={time}
                  onTime={setTime}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  showTrackIds
                  labels={labels}
                  owners={owners}
                  overlay={<DeepReviewOverlay deep={deep} time={time} videoRef={videoRef} saved={follows} name={name} />}
                  framing={smartFrame({time,playerId,people:detections,balls,claims:framingClaims})}
                  confirm={{
                    prompt: selectedOwner && selectedOwner !== name ? `${selectedLabel} is already identified as ${selectedOwner}.` : `Is ${selectedLabel ?? "this"} ${name}?`,
                    confirmLabel: `Yes, that's ${name}`,
                    busy,
                    onConfirm: confirmLock,
                  }}
                />
                {quickLog}
                {followPanel}
                <AnalysisJobPanel key={video.id} matchId={activeMatchId} videoSourceId={video.id} disabled={busy} onComplete={()=>act({action:"ensure"})}/>
              </>
            )}
          </section>


          {(lock || follows.length) && game && !retap ? (
            <div className="sport-grid cols-2" style={{ marginTop: "1rem" }}>
              <section className="sport-card">
                <h2>Make my highlight</h2>
                <p className="sport-meta">Confirmed stretches, clips with {name} on screen, coach marks, and plays you tapped.</p>
                <div className="sport-form" style={{ marginTop: "0.5rem" }}>
                  <select aria-label="Reel kind" value={reelKind} onChange={(event) => setReelKind(event.target.value)}>
                    {REEL_CHOICES.map((row) => (
                      <option key={row.kind} value={row.kind}>
                        {row.label}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="sport-btn" disabled={busy} onClick={() => void makeReel()}>
                    {busy && !reel ? "Cutting…" : "Make my highlight"}
                  </button>
                </div>
                {reel && reel.status !== "ready" ? <p className="sport-meta" style={{ marginTop: "0.5rem" }}>{reel.note}</p> : null}
                {reelUrl ? (
                  <>
                    <div className="sport-video" style={{ marginTop: "0.6rem" }}>
                      <video controls src={reelUrl} />
                    </div>
                    <p className="sport-meta">
                      {reel?.clips.length} clips · {reel?.durationSec?.toFixed(1)}s
                    </p>
                    <div className="sport-form">
                      <a className="sport-btn" href={`${reelUrl}?download=1`}>
                        Download
                      </a>
                      <button
                        type="button"
                        className="sport-btn is-quiet"
                        onClick={async () => {
                          await navigator.clipboard.writeText(`${window.location.origin}${reelUrl}`).catch(() => undefined);
                          setCopied(true);
                          window.setTimeout(() => setCopied(false), 1500);
                        }}
                      >
                        {copied ? "Copied" : "Copy link"}
                      </button>
                    </div>
                  </>
                ) : null}
              </section>

              <section className="sport-card">
                <h2>Coach me</h2>
                <p className="sport-meta">Answers only from moments a coach marked on this film.</p>
                <div className="sport-form" style={{ marginTop: "0.5rem" }}>
                  <input value={question} onChange={(event) => setQuestion(event.target.value)} style={{ flex: 1, minWidth: 180 }} />
                  <button type="button" className="sport-btn" disabled={busy} onClick={askCoach}>
                    Ask
                  </button>
                </div>
                {coach ? (
                  <div style={{ marginTop: "0.6rem" }}>
                    <p style={{ whiteSpace: "pre-wrap" }}>{coach.text}</p>
                    <div className="sport-timeline" style={{ marginTop: "0.4rem" }}>
                      {coach.marks.map((mark) => (
                        <button key={mark.id} type="button" className="sport-chip is-on" onClick={() => seek(mark.startSec)}>
                          {clock(mark.startSec)} {markLabel(mark.kind)}
                        </button>
                      ))}
                    </div>
                    {coach.drills.length ? (
                      <p className="sport-meta" style={{ marginTop: "0.4rem" }}>
                        Drills: {coach.drills.map((row) => row.name).join(", ")}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </section>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
