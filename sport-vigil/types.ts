export type EvidenceState = "AGREES" | "DISAGREES" | "UNKNOWN" | "NOT_COMPARABLE";
export type ResultState = "SUPPORTED" | "PARTIAL" | "UNKNOWN" | "REJECTED";
export type QualityBand = "unusable" | "poor" | "usable" | "strong";

export type Sport = "SOCCER";

export type PitchPosition =
  | "GK"
  | "RB"
  | "CB"
  | "LB"
  | "RWB"
  | "LWB"
  | "DM"
  | "CM"
  | "AM"
  | "RW"
  | "LW"
  | "ST"
  | "UNKNOWN";

export type RoleOnPitch = "PLAYER" | "GOALKEEPER" | "REFEREE" | "UNKNOWN";

export type TeamSide = "HOME" | "AWAY" | "UNKNOWN";
export type KitSide = "TEAM_A" | "TEAM_B" | "REFEREE" | "UNKNOWN";

export type IdentityLevel =
  | "UNKNOWN_PLAYER"
  | "CANDIDATE"
  | "STRONG_CANDIDATE"
  | "COACH_LINKED";

export type PossessionKind = "PLAYER_CONTROL" | "TEAM_CONTROL" | "CONTESTED" | "LOOSE_BALL" | "UNKNOWN";

export type EventType =
  | "TOUCH"
  | "PASS"
  | "RECEIVE"
  | "SHOT"
  | "GOAL"
  | "SAVE"
  | "CROSS"
  | "TACKLE"
  | "INTERCEPTION"
  | "CLEARANCE"
  | "DRIBBLE"
  | "TURNOVER"
  | "RECOVERY"
  | "DUEL";

export type PassResult = "COMPLETED" | "INCOMPLETE" | "INTERCEPTED" | "UNKNOWN";
export type ShotResult = "ON_TARGET" | "OFF_TARGET" | "BLOCKED" | "GOAL" | "UNKNOWN";
export type EventResult = PassResult | ShotResult | "OCCURRED" | "UNKNOWN" | "REJECTED";

export type BroadcastSegment = "LIVE_PLAY" | "REPLAY" | "CLOSEUP" | "CROWD" | "GRAPHICS" | "UNKNOWN";

export type ObservationOrigin =
  | "TRACK"
  | "JERSEY_OCR"
  | "KIT"
  | "REID"
  | "REFERENCE_IMAGE"
  | "MARENGO_ENTITY"
  | "MARENGO_SEARCH"
  | "GEMINI_REVIEW"
  | "OPENAI_PLAN"
  | "FIELD_CALIBRATION"
  | "BALL_TRACK"
  | "COACH"
  | "LEDGER";

export type Organization = {
  id: string;
  name: string;
  createdAt: string;
};

export type Team = {
  id: string;
  organizationId: string;
  name: string;
  createdAt: string;
};

export type Coach = {
  id: string;
  organizationId: string;
  teamId?: string;
  name: string;
  role: "HEAD_COACH" | "ASSISTANT" | "STAFF" | "UNKNOWN";
  createdAt: string;
};

export type PlayerReferencePhoto = {
  id: string;
  playerId: string;
  path: string;
  view: "front" | "back" | "side" | "running" | "match_kit" | "unknown";
  createdAt: string;
};

export type Player = {
  id: string;
  organizationId: string;
  displayName: string;
  jerseyNumber?: number;
  primaryPosition: PitchPosition;
  secondaryPositions: PitchPosition[];
  heightCm?: number;
  active: boolean;
  notes?: string;
  createdAt: string;
};

export type RosterEntry = {
  id: string;
  teamId: string;
  playerId: string;
  jerseyNumber?: number;
  position: PitchPosition;
  active: boolean;
};

export type VideoSource = {
  id: string;
  matchId: string;
  /** Disk path or VIGIL upload id. Not a FIND source. */
  storagePath?: string;
  vigilUploadId?: string;
  label: string;
  cameraKind: "FIXED_TACTICAL" | "MOVING_TACTICAL" | "BROADCAST" | "AMATEUR" | "UNKNOWN";
  durationSec?: number;
  frameRate?: number;
  /** Capture intent at source attachment; never a verified player identity. */
  captureTarget?: CaptureTarget;
  /** Last atomically published analysis; used for crash-safe finalization. */
  analysisRunId?: string;
  coverage?: { sampled: number; sampledThroughSec: number; everySec: number; complete: boolean };
  width?: number;
  height?: number;
  createdAt: string;
  /** Sports Marengo index only. Never a FIND index id. */
  marengoIndexId?: string;
  marengoAssetId?: string;
  marengoIndexedAssetId?: string;
  /** Set when a clip search finished. Stops the parent page from searching the same file on every visit. */
  momentSearch?: {
    status: "ready" | "unavailable" | "refused";
    at: string;
  };
};

export type MatchTeam = {
  teamId: string;
  side: TeamSide;
  kit: KitSide;
};

export type Match = {
  id: string;
  organizationId: string;
  name: string;
  sport: Sport;
  playedOn?: string;
  competition?: string;
  venue?: string;
  teams: MatchTeam[];
  videoSourceIds: string[];
  createdAt: string;
};

export type FieldCalibration = {
  id: string;
  matchId: string;
  videoSourceId: string;
  quality: QualityBand;
  method: "HOMOGRAPHY" | "UNKNOWN";
  /** Image→pitch matrix when quality is usable or strong. One matrix is one camera view. */
  homography?: number[];
  landmarkCount?: number;
  reprojectionRmseM?: number;
  notes?: string;
};

export type PlayerDetection = {
  id: string;
  matchId: string;
  videoSourceId: string;
  frameIndex: number;
  tSec: number;
  bbox: [number, number, number, number];
  confidence: number;
  className: string;
  role: RoleOnPitch;
  trackId?: string;
  pitchXy?: [number, number];
  visibility: QualityBand;
};

export type BallDetection = {
  id: string;
  matchId: string;
  videoSourceId: string;
  frameIndex: number;
  tSec: number;
  bbox?: [number, number, number, number];
  confidence?: number;
  observed: boolean;
  predicted: boolean;
  pitchXy?: [number, number];
};

export type PlayerTrack = {
  id: string;
  matchId: string;
  videoSourceId: string;
  trackId: string;
  startSec: number;
  endSec: number;
  detectionIds: string[];
  teamHypothesis: KitSide;
  identity: IdentityHypothesis;
};

export type IdentitySignal = {
  origin: ObservationOrigin;
  state: EvidenceState;
  quality: QualityBand;
  note: string;
  jerseyNumber?: number;
  playerId?: string;
  marengoEntityId?: string;
  window?: { startSec: number; endSec: number };
};

export type IdentityHypothesis = {
  level: IdentityLevel;
  playerId?: string;
  jerseyNumber?: number;
  signals: IdentitySignal[];
  note: string;
};

/** Follow state for one roster player. LOST is a valid result. */
/** A user's selected match target, not a detector identity or biometric template. */
export type CaptureTarget = {
  id: string; matchId: string; playerId: string; teamId: string;
  jerseyNumber?: number; shirtColor: string; description?: string;
  previewBox: [number, number, number, number];
  status: "HUMAN_SELECTED"; selectedAt: string;
};

export type TargetLockState = "LOCKED" | "PROVISIONAL" | "LOST";

export type TargetAppearance = {
  trackId: string;
  startSec: number;
  endSec: number;
  state: TargetLockState;
  gap?: "OCCLUDED" | "OUTSIDE_CAMERA" | "CAMERA_CUT" | "UNKNOWN";
  /** A coach looked at a PROVISIONAL episode. Investigation-scoped, not legal identity. */
  coachDecision?: "CONFIRMED" | "REJECTED";
  /** A person identified this track directly (tap or typed Player ID). Machine search never sets it. */
  anchor?: true;
};

export type TargetCandidateView = {
  id: string;
  trackId: string;
  plausible: boolean;
  eliminated: boolean;
  independentAgrees: number;
};

export type TargetLock = {
  id: string;
  matchId: string;
  playerId: string;
  jerseyNumber?: number;
  videoSourceId?: string;
  state: TargetLockState;
  appearances: TargetAppearance[];
  candidates: TargetCandidateView[];
  /** Appearance review suggestions only. Never claims, stats, or a confirmed identity. */
  reviewHints?: Array<{trackId:string;detectionId:string;tSec:number;startSec:number;endSec:number}>;
  /** Detection ids admitted only from a coach click or a LOCKED reacquisition. */
  memoryDetectionIds: string[];
  note: string;
  createdAt: string;
};

export type PossessionState = {
  id: string;
  matchId: string;
  startSec: number;
  endSec: number;
  kind: PossessionKind;
  teamId?: string;
  playerId?: string;
  trackId?: string;
  quality: QualityBand;
  evidenceIds: string[];
};

export type SportMoment = {
  id: string;
  matchId: string;
  videoSourceId: string;
  label: string;
  query: string;
  startSec: number;
  endSec: number;
  rank?: number;
  origin: "MARENGO_SEARCH" | "LOCAL_PERCEPTION";
  note: string;
};

/** A parent kept a candidate clip for one roster player. Not an event and not a stat. */
export type ParentKeep = {
  id: string;
  matchId: string;
  momentId: string;
  playerId: string;
  videoSourceId: string;
  startSec: number;
  endSec: number;
  label: string;
  keptAt: string;
  note: string;
};

export type SportEvidence = {
  id: string;
  matchId: string;
  origin: ObservationOrigin;
  tSec?: number;
  startSec?: number;
  endSec?: number;
  summary: string;
  refs: string[];
};

export type MatchEvent = {
  id: string;
  matchId: string;
  type: EventType;
  startSec: number;
  endSec: number;
  teamId?: string;
  fromPlayerId?: string;
  toPlayerId?: string;
  fromTrackId?: string;
  toTrackId?: string;
  result: EventResult;
  quality: QualityBand;
  identityQuality: QualityBand;
  broadcast: BroadcastSegment;
  evidenceIds: string[];
  rejected: boolean;
  note?: string;
};

export type PlayerMatchStats = {
  matchId: string;
  playerId: string;
  minutesObserved?: number;
  touches: number;
  passesAttempted: number;
  passesCompleted: number;
  shots: number;
  shotsOnTarget: number;
  goals: number;
  interceptions: number;
  recoveries: number;
  turnovers: number;
  saves: number;
  tackles: number;
  dribbles: number;
  distanceM?: number;
  unsupported: string[];
};

export type TeamMatchStats = {
  matchId: string;
  teamId: string;
  passesAttempted: number;
  passesCompleted: number;
  shots: number;
  shotsOnTarget: number;
  goals: number;
  recoveries: number;
  turnovers: number;
  unsupported: string[];
};

/** A coach's label on a stretch of film. Human evidence, not a ledger event and not a stat. */
export type CoachMarkKind = "GOOD_DECISION" | "REVIEW" | "GREAT_EXAMPLE" | "WORK_ON";

export type CoachMark = {
  id: string;
  matchId: string;
  videoSourceId: string;
  playerId: string;
  startSec: number;
  endSec: number;
  kind: CoachMarkKind;
  note?: string;
  createdAt: string;
};

export type ReelKind = "GAME_REEL" | "SIXTY" | "RECRUITING" | "BEST" | "COACH";
/** A follow a person watched and confirmed as one player. path rows are [second, x1, y1, x2, y2], 0 to 1. */
export type PlayerFollow = {
  id: string;
  matchId: string;
  videoSourceId: string;
  playerId: string;
  startSec: number;
  endSec: number;
  path: [number, number, number, number, number][];
  createdAt: string;
};

/** What a person said about a suggested play. A dismissed suggestion is not offered again. */
export type SuggestionDecision = {
  id: string;
  matchId: string;
  videoSourceId: string;
  playerId: string;
  tSec: number;
  decision: "CONFIRMED" | "DISMISSED";
  eventId?: string;
  createdAt: string;
};

export type ReelClipSource = "PLAY" | "LOCKED_STRETCH" | "MOMENT_PRESENT" | "COACH_MARK";

export type ReelClip = {
  startSec: number;
  endSec: number;
  source: ReelClipSource;
  refId: string;
  caption?: string;
};

export type HighlightReel = {
  id: string;
  matchId: string;
  videoSourceId: string;
  playerId: string;
  kind: ReelKind;
  clips: ReelClip[];
  status: "planned" | "rendering" | "ready" | "failed";
  outputPath?: string;
  durationSec?: number;
  renderMs?: number;
  note: string;
  createdAt: string;
};

/** Only a person re-identification model is stored. Generic detector embeddings are refused. */
export type ReidEmbedding = {
  id: string;
  ref: { kind: "detection"; detectionId: string } | { kind: "photo"; photoId: string };
  playerId?: string;
  provider: "osnet";
  model: string;
  vector: number[];
  quality: QualityBand;
  createdAt: string;
};

export type CoachingObservation = {
  id: string;
  matchId: string;
  playerId: string;
  summary: string;
  eventIds: string[];
  markIds: string[];
  priority: "HIGH" | "MEDIUM" | "LOW";
  createdAt: string;
};

export type Drill = {
  id: string;
  playerId: string;
  observationIds: string[];
  name: string;
  objective: string;
  whyThisPlayer: string;
  setup: string;
  instructions: string;
  coachingPoints: string[];
  successMetrics: string[];
  matchEvidenceIds: string[];
  createdAt: string;
};

export type SportState = {
  version: 1;
  organizations: Organization[];
  teams: Team[];
  coaches: Coach[];
  players: Player[];
  playerPhotos: PlayerReferencePhoto[];
  rosters: RosterEntry[];
  matches: Match[];
  videoSources: VideoSource[];
  calibrations: FieldCalibration[];
  detections: PlayerDetection[];
  ballDetections: BallDetection[];
  tracks: PlayerTrack[];
  possessions: PossessionState[];
  evidence: SportEvidence[];
  moments: SportMoment[];
  parentKeeps: ParentKeep[];
  targetLocks: TargetLock[];
  follows: PlayerFollow[];
  suggestionDecisions: SuggestionDecision[];
  captureTargets: CaptureTarget[];
  events: MatchEvent[];
  observations: CoachingObservation[];
  drills: Drill[];
  coachMarks: CoachMark[];
  reels: HighlightReel[];
  reidEmbeddings: ReidEmbedding[];
};

export function emptySportState(): SportState {
  return {
    version: 1,
    organizations: [],
    teams: [],
    coaches: [],
    players: [],
    playerPhotos: [],
    rosters: [],
    matches: [],
    videoSources: [],
    calibrations: [],
    detections: [],
    ballDetections: [],
    tracks: [],
    possessions: [],
    evidence: [],
    moments: [],
    parentKeeps: [],
    targetLocks: [],
    follows: [],
    suggestionDecisions: [],
    captureTargets: [],
    events: [],
    observations: [],
    drills: [],
    coachMarks: [],
    reels: [],
    reidEmbeddings: [],
  };
}
