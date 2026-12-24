# Sport Vigil

Soccer performance intelligence as a **separate domain** beside VIGIL.

VIGIL stays a property-security evidence system. Sport Vigil owns teams, rosters, matches, ball/player perception contracts, an event ledger, and coaching artifacts. It reuses video storage, YOLO, Marengo (including Entity Search), Gemini, OpenAI, and ReID **as signals** — never as oracles.

## Status

`SPORT_VIGIL_STATUS=PARTIAL`. Phases 1–2 are in: roster/match store, `/sport` coach UI, upload/playback, YOLO sampling hook, ledger-only stats.

Pitch homography, ball-gap handling, multi-frame kit assignment, and IoU track association now exist as fail-closed engines with unit tests. Selected-player tracking and ball detection have since been scored on short licensed adult clips: a development clip improved with dense review, but the independent holdout matched only 1 of 14 labeled target frames and 2 of 11 ball frames at 640px (detailed records are kept outside this public repo). Nothing is validated on a full match. ReID, jersey OCR, and automatic pass/shot detection on footage are **not** done. A synthetic green-pitch clip is for playback testing only.

See `STATUS.json`, `ARCHITECTURE.md`, and `contracts/SPORTS_CONTRACT.md`.

## What exists now

- Organization / team / coach / player / roster / reference photos
- Match + video source records, with checkpointed local decode and background analysis
- Identity fusion: track ≠ player; Marengo ≠ identity
- Possession / pass / shot **contracts** (deterministic, fail-closed)
- Event ledger + statistics that can only come from that ledger
- Deterministic analyst answers for a few jersey/event questions
- Coaching observations and drills that require cited events

## What is explicitly not claimed

Player tracking, ReID, jersey OCR, field meters, possession on footage, pass/shot detection in video, or Gemini/OpenAI live accuracy. A partial coach UI exists; it is not release-ready.

## Marengo

Use Marengo as visual candidate retrieval on index `sport-vigil-matches`, not the FIND index.

- Unknown player, known action: send the action text, for example `player taking a corner kick`. Visual only. The hit is a candidate window, not an event.
- Known player with 3–5 reference photos: send `<@entity_id> taking a corner`. The action stays in the query. One photo is a weaker entity.
- Do not fall back to collection `vigil-find-appearances`.
- Audio is commentary, not the event.

On the CC Utrecht corner clip, that semantic query returned the 0–14s window as a candidate. It did not create a corner event.

## UI

```text
http://127.0.0.1:3000/sport
```

VIGIL rail also has **Sport**. `/sport` uses its own shell and does not write `data/vigil.json`.

## Tests

```bash
npm run test:sport
```

Data file: `data/sport-vigil.json` (gitignored). Never writes `data/vigil.json`.

## December development hardening (not a release)

- Parent film offers browser camera recording (silent, permission checkbox, local preview and explicit upload). The recording is a bounded clip, not a validated full-match recorder.
- Processing reports partial sampling, prevents failed jobs from replacing observations and protects existing identifications. ReID now aggregates multiple comparable crops per confirmed anchor.
- Multi-object matching refuses reverse competition and retires ambiguous IDs. A torso histogram veto is experimental and disabled by default; it did not improve the development replay.
- Competing ball proposals produce an unknown location. External video analysis and paid model prose are off unless the operator explicitly sets `SPORT_VIGIL_EXTERNAL_ANALYSIS=enabled` with appropriate consent and budget.
- The real-footage identity blocker remains open; see the benchmark results and development report. Do not release on the unit-test result alone.
