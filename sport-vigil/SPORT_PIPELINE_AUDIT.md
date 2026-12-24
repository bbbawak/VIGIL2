# Sport pipeline audit

Measured on the current match, `Untitled match`, video `FC Utrecht corner` (13.97s, CC BY 3.0 corner sequence). Store: `data/sport-vigil.json`. Status words: WORKING, PARTIAL, STUB, MOCK, SYNTHETIC_ONLY, NOT_IMPLEMENTED, BROKEN.

| Stage | Status | What the code actually does on this match |
| --- | --- | --- |
| Video upload | WORKING | File is stored. `vid:61e36acb-b18a-4204-9377-0de8da45da26`. |
| Video decode | WORKING | Process sampled 28 frames, every 0.5s. |
| Player detector | PARTIAL | YOLO COCO `person` only. 221 boxes, all class `person`. Not a player identity. |
| Player boxes | WORKING | Persisted detections with bbox, confidence, timestamp, track id. |
| Tracker | PARTIAL | IoU association in `tracks.ts`. New fragment when the gap exceeds 0.75s or the match is ambiguous. 119 track ids. 3 ambiguous crossings were split. |
| Track persistence | WORKING | Detections and tracks are in the sports store. |
| Ball detector | BROKEN | 0 ball rows stored. Same clip, YOLO11n at 640 and 1280, also 0 sports-ball boxes (`benchmarks/cc-measurement.json`). A visible ball in flight near 5s was not returned at the product threshold. |
| Ball tracker | STUB | `buildBallTrajectory` keeps gaps empty. It had no observations to track. |
| Team classifier | PARTIAL | `classifyKits` is unit-tested. It is not run by match processing. |
| Jersey OCR | BROKEN | Tesseract read 0 of 12 crops on this clip. Not in the process path. |
| ReID | PARTIAL | OSNet can be an appearance signal only. YOLO embed is rejected: cosine 0.89 on two different people in one frame. Not run on this follow. |
| Roster binding | PARTIAL | Coach lock only. `#10` on `sport-track-1` is that click, not a detector name. |
| Marengo search | PARTIAL | Six searches returned one window each, 0–14s, origin `MARENGO_SEARCH`. |
| Marengo entity | NOT_IMPLEMENTED | No entity id on this match. |
| Gemini | STUB | Reviewer function exists. It is not called by processing. On an earlier frame it did not confirm the ball. |
| OpenAI | PARTIAL | Answers only from the ledger. Empty ledger stays empty. |
| Pitch / homography | PARTIAL | Code exists. This match has no calibration. 16 white line segments, 0 named landmarks. Meters stay off. |
| Camera motion | PARTIAL | Hard-cut detector. This clip has no cuts. |
| Replay | STUB | A cut is not labeled a replay. Nothing is minted. |
| Touch | NOT_IMPLEMENTED | No touch detector in the process path. |
| Possession | STUB | `decidePossession` exists. Process does not call it. |
| Pass | STUB | `proposePass` exists and refuses a pass without donor control and an observed ball path. Process does not call it. |
| Shot / goal | STUB | Proposal contracts exist. Process does not call them. Celebration is not a goal. |
| Event ledger | WORKING | Store and coach-label path work. This match has 0 events. |
| Stats | WORKING | Counts come only from ledger rows. 0 events means no stats. |
| Follow | PARTIAL | Lock is the clicked track’s observed span, 0–10s. After that the status is LOST. |
| Reacquisition | PARTIAL | `recoverTarget` is unit-tested. It was not run on the fragments after 10s, because jersey, ReID, and ball evidence are absent. |
| Coaching | STUB | Manual observations and drills. Not fed by this match. |
| Synthetic clip | SYNTHETIC_ONLY | Separate button. Not this video. |

## Answers on this match

1. `sport-track-117`, `118`, and `119` are real tracker output. Each is one COCO `person` box at 13.5s (confidence 0.65, 0.33, 0.30). The id is assigned in `associatePlayerTracks` when a box does not continue an existing track. They are not fixtures and not the synthetic pitch.

2. Ball detector output is empty. The process stored 0 ball detections. The earlier census stored 0 sports-ball boxes at 640 and at 1280.

3. The ledger is empty because processing never writes events. The only writer used by the desk is a coach label. `proposePass` is not called, and it would refuse a pass without an observed ball path.

4. Jordan ends at 10 seconds because the locked track, `sport-track-1`, has 21 person boxes from 0s through 10s and none after. The lock span is that track. Later boxes have new track ids. Nothing reacquires `#10` onto them.

5. The six 0–14s rows are Marengo semantic candidates. Each query was sent as written (`player passing the soccer ball to a teammate`, and the other five). The hit is the whole clip. They are not passes, shots, or goals.

6. The earliest stage that blocks a machine pass is the ball. Player boxes and a fragment track exist. There is no observed ball, so there is no ball trajectory, no touch, no possession, and no pass to put on the ledger.
