# Sport Vigil architecture (Phase 0 inspect)

Built **beside** VIGIL. Do not patch soccer types into `src/lib/types.ts` or FIND.

## Reused VIGIL components

| Need | Existing | How sports uses it |
| --- | --- | --- |
| Video upload disk | `src/lib/videos/library.ts` | Attach `VIDEO_SOURCE` to a `MATCH`. Do not mark FIND-ready. |
| Frame detect / track ids | `src/lib/providers/detection-provider.ts` + worker `:8090` | Player/referee boxes. Class ≠ player identity. Ball likely needs a specialist later. |
| Marengo search + Entity Search | `src/lib/providers/twelvelabs-marengo30-provider.ts` | Sports index `sport-vigil-matches`. Semantic visual query when the player is unknown. `<@entity_id> action` when 3–5 reference images exist. The action is not stripped. Never the FIND index or `vigil-find-appearances`. Candidate window, not an event. |
| ReID cosine | `src/lib/find/reid-provider.ts` | Appearance similarity only. `identityFromReid()` stays UNKNOWN. |
| Gemini clip review | `src/lib/find/pipeline/scene-review.ts` / gemini helpers | Targeted “does this clip support a pass?” — not event creation. |
| OpenAI | assistant / agent gateway | Coach conversation over the **ledger**. Not scorekeeper. |
| Security gateway | `src/lib/agent/security-gateway.ts` | Any new sports tool must be allowlisted. Model cannot self-approve. |
| Persistence pattern | `src/lib/store.ts` | Copied pattern only. Sports writes `data/sport-vigil.json`. |

## New sports components (this folder)

- Roster / match / video-source records
- Identity fusion (multi-signal, fail-closed)
- Event ledger + statistical invariants
- Possession / pass / shot **contracts** (engines not yet measured on footage)
- Coaching observations and drills that require ledger evidence ids
- Deterministic analyst answers from the ledger

## Accuracy engines added beside the contracts

These are deterministic and fail closed. None of them have been measured on a real match.

- Pitch homography from landmark pairs (normalized DLT). Usable or strong only when reprojection error is low and the landmarks span most of the pitch. Landmark count alone is not quality. One matrix is one camera view.
- Observed ball trajectory. Gaps have no coordinates. A short fill is marked predicted, never observed.
- Multi-frame kit assignment. One frame, similar kits, and a goalkeeper in an opponent color stay UNKNOWN.
- IoU track association. A competing match opens a new fragment. A long gap does not stitch. A track id is still not a player.
- Development comparison. Pass completion or turnovers can move only when quality and camera tier match. Distance change is not improvement.
- Frozen human labels. A model disagreement cannot rewrite them.

## Perception order (do not reverse)

Coverage → player detect → ball detect → track → field calibration → identity → possession → events → metrics → LLM analysis.

A smarter LLM cannot rescue a missed ball.

## Footage tiers (not claimed equal)

1. Fixed wide tactical camera  
2. Moving tactical camera  
3. Broadcast (cuts, zoom, replay)  
4. Low-quality amateur  

V1 development target is tier 1. Broadcast replay must not mint a second live event.
