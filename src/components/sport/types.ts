export type SportSnapshot = {
  status: {
    SPORT_VIGIL_STATUS: string;
    PHASE_COMPLETE: number;
    PLAYER_DETECTION: string;
    BALL_DETECTION: string;
    STATISTICS: string;
  };
  state: {
    organizations: Array<{ id: string; name: string }>;
    teams: Array<{ id: string; name: string; organizationId: string }>;
    coaches: Array<{ id: string; name: string; teamId?: string }>;
    players: Array<{
      id: string;
      displayName: string;
      jerseyNumber?: number;
      primaryPosition: string;
      active: boolean;
    }>;
    playerPhotos: Array<{ id: string; playerId: string; path: string; view: string }>;
    rosters: Array<{ id: string; teamId: string; playerId: string; jerseyNumber?: number; position: string; active?:boolean }>;
    matches: Array<{
      id: string;
      name: string;
      playedOn?: string;
      createdAt?: string;
      videoSourceIds: string[];
      teams: Array<{ teamId: string; side: string; kit: string }>;
    }>;
    videoSources: Array<{
      id: string;
      matchId: string;
      label: string;
      cameraKind: string;
      storagePath?: string;
      durationSec?: number;
      momentSearch?: { status: "ready" | "unavailable" | "refused"; at: string };
    }>;
    detections: Array<{
      id: string;
      matchId: string;
      videoSourceId: string;
      tSec: number;
      bbox: [number, number, number, number];
      trackId?: string;
      role: string;
      confidence: number;
    }>;
    ballDetections: Array<{
      id: string;
      matchId: string;
      videoSourceId: string;
      tSec: number;
      bbox?: [number, number, number, number];
      observed: boolean;
      predicted: boolean;
    }>;
    tracks: Array<{ id: string; matchId: string; trackId: string; startSec: number; endSec: number }>;
    calibrations?: Array<{
      id: string;
      matchId: string;
      videoSourceId: string;
      quality: string;
      method: string;
      reprojectionRmseM?: number;
      notes?: string;
    }>;
    events: Array<{
      id: string;
      matchId: string;
      type: string;
      startSec: number;
      endSec: number;
      fromPlayerId?: string;
      toPlayerId?: string;
      result: string;
      teamId?:string;
      broadcast?:string;
      rejected: boolean;
    }>;
    observations: Array<{
      id: string;
      matchId: string;
      playerId: string;
      summary: string;
      eventIds: string[];
      markIds?: string[];
      createdAt?: string;
    }>;
    drills: Array<{
      id: string;
      playerId: string;
      name: string;
      objective?: string;
      instructions?: string;
      whyThisPlayer: string;
      observationIds: string[];
      matchEvidenceIds?: string[];
      createdAt?: string;
    }>;
    follows: Array<{ id: string; matchId: string; videoSourceId: string; playerId: string; startSec: number; endSec: number; path: [number, number, number, number, number][] }>;
    coachMarks?: Array<{
      id: string;
      matchId: string;
      videoSourceId: string;
      playerId: string;
      startSec: number;
      endSec: number;
      kind: "GOOD_DECISION" | "REVIEW" | "GREAT_EXAMPLE" | "WORK_ON";
      note?: string;
      createdAt: string;
    }>;
    reels?: Array<{
      id: string;
      matchId: string;
      videoSourceId: string;
      playerId: string;
      kind: "GAME_REEL" | "SIXTY" | "RECRUITING" | "BEST" | "COACH";
      clips: Array<{ startSec: number; endSec: number; source: string; refId: string; caption?: string }>;
      status: "planned" | "rendering" | "ready" | "failed";
      durationSec?: number;
      renderMs?: number;
      note: string;
      createdAt: string;
    }>;
    reidEmbeddings?: Array<{ id: string; playerId?: string; provider: string; model: string; quality: string }>;
    evidence: Array<{ id: string; matchId: string; summary: string }>;
    moments?: Array<{
      id: string;
      matchId: string;
      videoSourceId: string;
      label: string;
      query: string;
      startSec: number;
      endSec: number;
      note: string;
    }>;
    targetLocks?: Array<{
      id: string;
      matchId: string;
      playerId: string;
      jerseyNumber?: number;
      state: "LOCKED" | "PROVISIONAL" | "LOST";
      videoSourceId?: string;
      appearances: Array<{
        trackId: string;
        startSec: number;
        endSec: number;
        state: "LOCKED" | "PROVISIONAL" | "LOST";
        gap?: string;
        coachDecision?: "CONFIRMED" | "REJECTED";
        anchor?: true;
      }>;
      candidates: Array<{ id: string; trackId: string; plausible: boolean; eliminated: boolean }>;
      reviewHints?: Array<{trackId:string;detectionId:string;tSec:number;startSec:number;endSec:number}>;
      memoryDetectionIds?: string[];
      note: string;
      createdAt?: string;
    }>;
    parentKeeps?: Array<{
      id: string;
      matchId: string;
      momentId: string;
      playerId: string;
      videoSourceId: string;
      startSec: number;
      endSec: number;
      label: string;
      note: string;
    }>;
  };
  playerStats: Array<{
    matchId: string;
    playerId: string;
    touches: number;
    passesAttempted: number;
    passesCompleted: number;
    shots: number;
    shotsOnTarget: number;
    goals: number;
    tackles: number;
    interceptions: number;
    saves: number;
    turnovers: number;
    unsupported: string[];
  }>;
};

export type PlayerGameView = {
  matchId: string;
  playerId: string;
  videoSourceId?: string;
  durationSec?: number;
  locked: boolean;
  stretches: Array<{ startSec: number; endSec: number; trackIds: string[]; coachConfirmed: boolean }>;
  gaps: Array<{ startSec: number; endSec: number; note: string }>;
  possible: Array<{ index: number; trackId: string; startSec: number; endSec: number }>;
  moments: Array<{
    momentId: string;
    label: string;
    query: string;
    startSec: number;
    endSec: number;
    presence: "LOCKED_PRESENT" | "POSSIBLE" | "NOT_PRESENT" | "NON_SPECIFIC";
    reason: string;
  }>;
  nonSpecificWindows: Array<{ startSec: number; endSec: number; labels: string[]; reason: string }>;
  marks: NonNullable<SportSnapshot["state"]["coachMarks"]>;
  follows: Array<{ id: string; startSec: number; endSec: number }>;
  nearBall: Array<{ startSec: number; endSec: number }>;
  counts: { lockedSeconds: number; confirmedMoments: number; possibleMoments: number; byLabel: Record<string, number>; marks: number };
  note: string;
};

export type PassportView = {
  photos: Array<{ id: string; view: string }>;
  photoEmbeddings: number;
  gameDayCrops: number;
  matchesTapped: number;
};

export type CoachMeView = {
  state: "SUPPORTED" | "UNKNOWN";
  question: string;
  text: string;
  marks: NonNullable<SportSnapshot["state"]["coachMarks"]>;
  drills: SportSnapshot["state"]["drills"];
  source: "COACH_MARKS" | "OPENAI_ON_COACH_MARKS";
  proseRejected?: string;
};

export type AnalystAnswer =
  | { state: "SUPPORTED" | "PARTIAL"; question: string; value?: number; text: string; events: Array<{ id: string; startSec: number; type: string }> }
  | { state: "UNKNOWN"; question: string; text: string };
