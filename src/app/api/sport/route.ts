import { forAccount } from "@/lib/auth";
import {verifyPreviewSelection} from "@sport-vigil/preview-target";
import { setCaptureTarget, targetAnalysis } from "@sport-vigil/capture-target";
import { answerFromLedger } from "@sport-vigil/analyst";
import { addCoachMark, coachMe, drillFromMark, removeCoachMark } from "@sport-vigil/coach-marks";
import { generateDrill, recordObservation } from "@sport-vigil/coaching";
import { passportSummary } from "@sport-vigil/passport";
import { buildPlayerGame } from "@sport-vigil/player-game";
import { decideEpisode, rediscoverTarget } from "@sport-vigil/rediscover";
import { planReel, renderReel } from "@sport-vigil/reel";
import { recordCoachEvent, rejectEvent } from "@sport-vigil/events";
import { createMatch } from "@sport-vigil/match";
import { keepClipForPlayer, releaseParentKeep } from "@sport-vigil/parent-film";
import { lockTargetFromCoach, removeTrackIdentity } from "@sport-vigil/target-lock";
import { addRosterEntry, createPlayer } from "@sport-vigil/roster";
import { answerSuggestion, suggestPlays, whoIsIt } from "@sport-vigil/suggestions";
import { attachSyntheticClip, ensureWorkspace, sportSnapshot } from "@sport-vigil/workspace";
import type { CoachMarkKind, EventResult, EventType, PitchPosition, ReelKind } from "@sport-vigil/types";

const REEL_KINDS: ReelKind[] = ["GAME_REEL", "SIXTY", "RECRUITING", "BEST", "COACH"];

const POSITIONS: PitchPosition[] = ["GK", "RB", "CB", "LB", "RWB", "LWB", "DM", "CM", "AM", "RW", "LW", "ST", "UNKNOWN"];

function asPosition(value: unknown): PitchPosition {
  const raw = String(value ?? "UNKNOWN").toUpperCase() as PitchPosition;
  return POSITIONS.includes(raw) ? raw : "UNKNOWN";
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function get() {
  return Response.json(sportSnapshot());
}

async function post(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "");
  // Sampled boxes are most of a long match and no action here changes them, so the page keeps its copy.
  const light = request.headers.get("x-vigil-light") === "1" && action !== "ensure";
  const slim = () => { const snap = sportSnapshot(); return light ? { ...snap, state: { ...snap.state, detections: undefined, ballDetections: undefined, tracks: undefined } } : snap; };
  const reply = () => Response.json(slim());
  try {
    ensureWorkspace();
    if (action === "ensure") return reply();
    if (action === "create_match") {
      const snap = sportSnapshot();
      const org = snap.state.organizations[0];
      const team = snap.state.teams[0];
      if (!org) throw new Error("No organization");
      createMatch({
        organizationId: org.id,
        name: String(body.name ?? "New match").trim() || "New match",
        teams: team ? [{ teamId: team.id, side: "HOME", kit: "TEAM_A" }] : [],
      });
      return reply();
    }
    if (action === "add_player") {
      const snap = sportSnapshot();
      const org = snap.state.organizations[0];
      const team = snap.state.teams[0];
      if (!org || !team) throw new Error("Team not ready");
      const jersey = body.jerseyNumber !== undefined && body.jerseyNumber !== "" ? Number(body.jerseyNumber) : undefined;
      const player = createPlayer({
        organizationId: org.id,
        displayName: String(body.displayName ?? "").trim(),
        jerseyNumber: Number.isFinite(jersey) ? jersey : undefined,
        primaryPosition: asPosition(body.position),
      });
      addRosterEntry({ teamId: team.id, playerId: player.id, jerseyNumber: player.jerseyNumber, position: player.primaryPosition });
      return reply();
    }
    if (action === "add_photo") return Response.json({error:"Use the authenticated photo upload endpoint."},{status:400});
    if (action === "attach_synthetic") {
      if(process.env.NODE_ENV==="production"||process.env.SPORT_VIGIL_PRIVATE_PILOT==="enabled")return Response.json({error:"Synthetic demo is disabled in private pilot mode."},{status:403});
      attachSyntheticClip(String(body.matchId ?? ""));
      return reply();
    }
    if (action === "record_event") {
      recordCoachEvent({
        matchId: String(body.matchId ?? ""),
        type: String(body.type ?? "TOUCH") as EventType,
        startSec: Number(body.startSec ?? 0),
        endSec: body.endSec !== undefined ? Number(body.endSec) : undefined,
        fromPlayerId: body.fromPlayerId ? String(body.fromPlayerId) : undefined,
        toPlayerId: body.toPlayerId ? String(body.toPlayerId) : undefined,
        teamId: body.teamId ? String(body.teamId) : undefined,
        result: body.result ? (String(body.result) as EventResult) : undefined,
        note: body.note ? String(body.note) : undefined,
      });
      return reply();
    }
    if (action === "remove_event") {
      rejectEvent(String(body.eventId ?? ""), "Removed by the reviewer.");
      return reply();
    }
    if (action === "observe") {
      recordObservation({
        matchId: String(body.matchId ?? ""),
        playerId: String(body.playerId ?? ""),
        summary: String(body.summary ?? ""),
        eventIds: Array.isArray(body.eventIds) ? body.eventIds.map(String) : [],
      });
      return reply();
    }
    if (action === "drill") {
      generateDrill({
        playerId: String(body.playerId ?? ""),
        observationIds: Array.isArray(body.observationIds) ? body.observationIds.map(String) : [],
        name: String(body.name ?? "Evidence drill"),
        objective: String(body.objective ?? ""),
        whyThisPlayer: String(body.whyThisPlayer ?? ""),
        setup: String(body.setup ?? ""),
        instructions: String(body.instructions ?? ""),
        coachingPoints: Array.isArray(body.coachingPoints) ? body.coachingPoints.map(String) : [],
        successMetrics: Array.isArray(body.successMetrics) ? body.successMetrics.map(String) : [],
      });
      return reply();
    }
    if (action === "set_capture_target") {
      const confirmPreview=body.previewId!==undefined||body.detectionId!==undefined?verifyPreviewSelection({matchId:String(body.matchId??""),previewId:String(body.previewId??""),detectionId:String(body.detectionId??""),previewBox:body.previewBox}):undefined;
      setCaptureTarget({matchId:String(body.matchId??""),playerId:String(body.playerId??""),teamId:String(body.teamId??""),jerseyNumber:body.jerseyNumber===undefined||body.jerseyNumber===""?undefined:Number(body.jerseyNumber),shirtColor:String(body.shirtColor??""),description:body.description===undefined?undefined:String(body.description),previewBox:body.previewBox,confirmed:body.confirmed===true});
      confirmPreview?.();
      return reply();
    }
    if (action === "target_analysis") return Response.json({analysis:targetAnalysis(String(body.matchId??""),String(body.playerId??""))});
    if (action === "lock_target") {
      lockTargetFromCoach({
        matchId: String(body.matchId ?? ""),
        playerId: String(body.playerId ?? ""),
        videoSourceId: String(body.videoSourceId ?? ""),
        trackId: String(body.trackId ?? ""),
        detectionId: String(body.detectionId ?? ""),
        tSec: Number(body.tSec ?? 0),
        mode: body.mode === "add" ? "add" : "replace",
      });
      return reply();
    }
    if (action === "remove_identity") {
      removeTrackIdentity(String(body.lockId ?? ""), String(body.trackId ?? ""));
      return reply();
    }
    if (action === "keep_clip") {
      keepClipForPlayer({ momentId: String(body.momentId ?? ""), playerId: String(body.playerId ?? "") });
      return reply();
    }
    if (action === "release_clip") {
      releaseParentKeep(String(body.keepId ?? ""));
      return reply();
    }
    if (action === "player_game") {
      const matchId = String(body.matchId ?? "");
      const playerId = String(body.playerId ?? "");
      return Response.json({ game: buildPlayerGame(matchId, playerId), passport: passportSummary(playerId) });
    }
    if (action === "who_is_it" || action === "suggest_plays" || action === "answer_suggestion") {
      const where = { matchId: String(body.matchId ?? ""), videoSourceId: String(body.videoSourceId ?? ""), playerId: String(body.playerId ?? "") };
      if (action === "who_is_it") return Response.json({ who: await whoIsIt({ ...where, fromSec: Number(body.fromSec) }) });
      if (action === "suggest_plays") return Response.json(await suggestPlays(where));
      const play = body.play as { type?: unknown; result?: unknown } | undefined;
      answerSuggestion({ ...where, tSec: Number(body.tSec), teamId: body.teamId ? String(body.teamId) : undefined, play: play ? { type: String(play.type) as EventType, result: play.result ? (String(play.result) as EventResult) : undefined } : undefined });
      return reply();
    }
    if (action === "rediscover") {
      const result = await rediscoverTarget(String(body.lockId ?? ""));
      return Response.json({ result, snapshot: slim() });
    }
    if (action === "decide_episode") {
      const decision = body.decision === "REJECTED" ? "REJECTED" : "CONFIRMED";
      decideEpisode(String(body.lockId ?? ""), Number(body.index), decision);
      return reply();
    }
    if (action === "coach_mark") {
      addCoachMark({
        matchId: String(body.matchId ?? ""),
        playerId: String(body.playerId ?? ""),
        videoSourceId: String(body.videoSourceId ?? ""),
        startSec: Number(body.startSec),
        endSec: body.endSec !== undefined ? Number(body.endSec) : undefined,
        kind: String(body.kind ?? "") as CoachMarkKind,
        note: body.note ? String(body.note) : undefined,
      });
      return reply();
    }
    if (action === "remove_mark") {
      removeCoachMark(String(body.markId ?? ""));
      return reply();
    }
    if (action === "drill_from_mark") {
      drillFromMark(String(body.markId ?? ""), String(body.drillId ?? ""));
      return reply();
    }
    if (action === "coach_me") {
      const answer = await coachMe(String(body.matchId ?? ""), String(body.playerId ?? ""), String(body.question ?? ""), {
        prose: undefined,
      });
      return Response.json({ answer });
    }
    if (action === "make_reel") {
      const kind = String(body.kind ?? "GAME_REEL") as ReelKind;
      if (!REEL_KINDS.includes(kind)) throw new Error("Unknown reel kind.");
      const reel = planReel(String(body.matchId ?? ""), String(body.playerId ?? ""), kind);
      const rendered = reel.clips.length ? await renderReel(reel.id) : reel;
      return Response.json({ reel: rendered, snapshot: slim() });
    }
    if (action === "ask") {
      const answer = answerFromLedger(String(body.matchId ?? ""), String(body.question ?? ""));
      return Response.json({ answer, snapshot: slim() });
    }
    return Response.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Sport action failed" }, { status: 400 });
  }
}

export const GET = forAccount(get);
export const POST = forAccount(post);
