"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { type Framing } from "@sport-vigil/smart-frame";
import { clearestDetection, normalizeLabel, trackForLabel, trackLabels } from "@sport-vigil/track-labels";

type Box = { id: string; tSec: number; bbox: [number, number, number, number]; trackId?: string; videoSourceId: string };
type Ball = { id: string; tSec: number; bbox?: [number, number, number, number]; observed: boolean; predicted: boolean };

/** Boxes from the nearest sampled frame only. A sample farther than the tracker gap is not shown at all. */
export const NEAREST_SAMPLE_SEC = 0.75;

export function nearestFrame<T extends { tSec: number }>(rows: T[], time: number): T[] {
  if (!rows.length) return [];
  const at = rows.reduce((best, row) => (Math.abs(row.tSec - time) < Math.abs(best - time) ? row.tSec : best), rows[0].tSec);
  if (Math.abs(at - time) > NEAREST_SAMPLE_SEC) return [];
  return rows.filter((row) => Math.abs(row.tSec - at) < 0.05);
}

/**
 * Video with tappable person boxes labeled P1, P2, … A label names a temporary track, never a player.
 * A tap or a typed Player ID selects a detection; with `confirm`, the body is shown as a crop so the
 * person can check it before a roster name is attached.
 */
export function TapToLock({
  videoSrc,
  videoRef,
  detections,
  balls = [],
  time,
  onTime,
  selectedId,
  onSelect,
  showTrackIds = false,
  labels,
  owners,
  confirm,
  framing,
  overlay,
}: {
  videoSrc: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  detections: Box[];
  balls?: Ball[];
  time: number;
  onTime: (t: number) => void;
  selectedId: string;
  onSelect: (id: string) => void;
  showTrackIds?: boolean;
  labels?: Map<string, string>;
  /** trackId → name of the player a person identified on that track. */
  owners?: Map<string, string>;
  framing?: Framing;
  overlay?: ReactNode;
  confirm?: { prompt: ReactNode; confirmLabel: string; busy: boolean; onConfirm: (box: Box) => void; extra?: ReactNode };
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const resumeAt = useRef(time); // keep the place in the video when this view opens
  const [typed, setTyped] = useState("");
  const [typedNote, setTypedNote] = useState("");
  const ownLabels = useMemo(() => labels ?? trackLabels(detections), [labels, detections]);
  const players = useMemo(() => nearestFrame(detections, time), [detections, time]);
  const shownBalls = useMemo(
    () => nearestFrame(balls, time).filter((row) => row.bbox && row.observed && !row.predicted),
    [balls, time],
  );
  const selected = detections.find((row) => row.id === selectedId);

  useEffect(() => {
    const node = videoRef.current;
    const canvas = canvasRef.current;
    if (!node || !canvas || !selected || !node.videoWidth) return;
    const [x0, y0, x1, y1] = selected.bbox;
    const sx = x0 * node.videoWidth;
    const sy = y0 * node.videoHeight;
    const sw = Math.max(1, (x1 - x0) * node.videoWidth);
    const sh = Math.max(1, (y1 - y0) * node.videoHeight);
    const scale = Math.min(160 / sw, 220 / sh);
    canvas.width = Math.round(sw * scale);
    canvas.height = Math.round(sh * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(node, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  }, [selected, time, videoRef]);

  function findTyped() {
    const label = normalizeLabel(typed);
    if (!label) {
      setTypedNote("Type a Player ID like P23.");
      return;
    }
    const trackId = trackForLabel(ownLabels, label);
    const row = trackId ? clearestDetection(detections, trackId) : undefined;
    if (!row) {
      setTypedNote(`No ${label} in this video.`);
      return;
    }
    const node = videoRef.current;
    if (node) {
      node.pause();
      node.currentTime = row.tSec;
    }
    onTime(row.tSec);
    onSelect(row.id);
    setTypedNote("");
  }

  const selectedLabel = selected?.trackId ? ownLabels.get(selected.trackId) : undefined;

  const [dimensions,setDimensions]=useState({width:16,height:9});
  const [showFrame,setShowFrame]=useState(true);
  return (
    <div>
      <div className="sport-video" style={{aspectRatio: dimensions.width / dimensions.height}}>
        <video
          ref={videoRef}
          controls
          preload="auto"
          src={videoSrc}
          onLoadedMetadata={(event) => {const v=event.currentTarget;if(resumeAt.current>0&&resumeAt.current<v.duration)v.currentTime=resumeAt.current;resumeAt.current=0;}}
          onTimeUpdate={(event) => onTime(event.currentTarget.currentTime)}
          onSeeked={(event) => onTime(event.currentTarget.currentTime)}
          onLoadedData={(event) => {const v=event.currentTarget;if(v.videoWidth&&v.videoHeight)setDimensions({width:v.videoWidth,height:v.videoHeight});onTime(v.currentTime);}}
        />
        {framing&&showFrame&&framing.state!=="FULL_FIELD"?<div aria-hidden="true" className="vigil2-framing-box" style={{left:`${framing.box[0]*100}%`,top:`${framing.box[1]*100}%`,width:`${(framing.box[2]-framing.box[0])*100}%`,height:`${(framing.box[3]-framing.box[1])*100}%`}}/>:null}
        {players.map((box) => {
          const label = box.trackId ? ownLabels.get(box.trackId) : undefined;
          const owner = box.trackId ? owners?.get(box.trackId) : undefined;
          return (
            <button
              type="button"
              key={box.id}
              title={box.trackId}
              aria-label={label ? `Select ${label}${owner ? ` (${owner})` : ""}` : "Select player box"}
              className={["sport-box", owner ? "is-owned" : "", box.id === selectedId ? "is-selected" : "", showTrackIds ? "has-tag" : ""]
                .filter(Boolean)
                .join(" ")}
              onClick={() => {
                videoRef.current?.pause();
                onSelect(box.id);
              }}
              style={{
                left: `${box.bbox[0] * 100}%`,
                top: `${box.bbox[1] * 100}%`,
                width: `${(box.bbox[2] - box.bbox[0]) * 100}%`,
                height: `${(box.bbox[3] - box.bbox[1]) * 100}%`,
              }}
            >
              {showTrackIds ? <span className="sport-box-tag">{`${label ?? "?"}${owner ? ` · ${owner}` : ""}`}</span> : null}
            </button>
          );
        })}
        {shownBalls.map((box) =>
          box.bbox ? (
            <div
              key={box.id}
              className="sport-box is-ball"
              style={{
                left: `${box.bbox[0] * 100}%`,
                top: `${box.bbox[1] * 100}%`,
                width: `${(box.bbox[2] - box.bbox[0]) * 100}%`,
                height: `${(box.bbox[3] - box.bbox[1]) * 100}%`,
              }}
            >
              ball?
            </div>
          ) : null,
        )}
        {overlay}
      </div>
      {framing?<div className="vigil2-frame-status"><label><input type="checkbox" checked={showFrame} onChange={e=>setShowFrame(e.target.checked)}/> Suggested frame</label><p className="sport-meta" role="status">{framing.reason} Original recording unchanged.</p></div>:null}
      {showTrackIds && detections.length ? (
        <form
          className="sport-form"
          style={{ marginTop: "0.5rem" }}
          onSubmit={(event) => {
            event.preventDefault();
            findTyped();
          }}
        >
          <input
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            placeholder="Type a Player ID, e.g. P23"
            aria-label="Player ID"
            style={{ width: "12rem" }}
          />
          <button type="submit" className="sport-btn is-quiet">
            Find
          </button>
          {typedNote ? <span className="sport-meta">{typedNote}</span> : null}
        </form>
      ) : null}
      {confirm && selected ? (
        <div className="sport-confirm">
          <canvas ref={canvasRef} aria-label={selectedLabel ? `${selectedLabel} crop` : "Tapped person"} />
          <div>
            <p>{confirm.prompt}</p>
            {confirm.extra}
            <div className="sport-form" style={{ marginTop: "0.5rem" }}>
              <button type="button" className="sport-btn" disabled={confirm.busy || !selected.trackId} onClick={() => confirm.onConfirm(selected)}>
                {confirm.confirmLabel}
              </button>
              <button type="button" className="sport-btn is-quiet" onClick={() => onSelect("")}>
                Not them
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
