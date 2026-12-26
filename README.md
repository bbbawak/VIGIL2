# VIGIL2 — private soccer player studio

A new, isolated local engineering workspace created on December 24, 2026. The original VIGIL checkout and the previous private pilot are preserved. Reuses the tested standalone soccer architecture, with VIGIL2-specific additions: responsive night-pitch UI, landscape capture guide, original-aspect-ratio detection overlays, cautious player/ball suggested framing, and explicit local detector device selection.

## Start locally
This is a **single trusted operator private pilot**, not ready for public tenant use. It binds only to localhost and rejects public-release configuration. Model weights and Python environment are referenced in place in an authorized local runtime; copies of local worker source live here. No old credentials, footage, rendered clips, state, Git history or model weights were copied. The new runtime generated independent 0600 tokens and 0700 data directories.

Prerequisites: Node/Next, FFmpeg and FFprobe, Python CV environment and existing local weights. The installed dependencies in this folder are independent copies. For a new machine, install the locked dependencies with `npm ci` and supply authorized local weights and environment to the setup script; never commit credentials.

```bash
cd /path/to/VIGIL2
python3 scripts/setup-local.py /path/to/authorized-local-runtime  # preserves existing config
npm run typecheck
npm run test:sport
npm run verify:devices
npm run test:deep-review
npm run lint
npm run build
PORT=3019 bash scripts/start-local.sh
```

Open http://127.0.0.1:3019/login. Obtain the newly generated operator token privately from `.env.pilot` in your editor. Do not share it in chat. The launch script runs both the private web app and queue worker, stopping them on Ctrl+C.

Device options: `VIGIL2_INFERENCE_DEVICE=cpu` (tested), `mps`, `cuda`, `cuda:N`. Change the value in the private config only after verifying the authorized device, environment and memory. Unsupported devices fail explicitly; no silent CPU fallback. The detector uses the selected backend; OSNet remains CPU until measured separately. No GPU throughput claim.

## Features and evidence boundaries

- Record a match with permission, video only; framing guide, local review before upload. Browser camera capture is segmented around 170 MB. Physical iOS/Android camera acceptance is pending.
- Existing stored video upload: checksum-validated resumable 8 MiB chunks up to 4 GiB, idempotent finish, private range playback. Real 90-minute upload/throughput at commercial scale not certified; allow headroom for staging.
- Background checkpointed analysis (0.5/1/2 second samples, plus opt-in 0.25 second dense review for clips up to five minutes), pause/resume/retry/cancel, no incomplete publication. Local detector reads validated in-memory frames; externals disabled.
- Tracklets are temporary observations. Name only by human review; uncertain or rejected candidates are not safe evidence. Occlusion/re-entry may require new manual anchor. The VIGIL2 framing overlay uses a unique person-confirmed track only; unknown, conflicting and missing observations return the full field. Ball candidates are explicitly unverified, not proof of possession. Original footage never altered.
- **One-tap stats:** a person watching the video taps what the player does (pass, shot, goal, tackle and so on). Totals come only from those taps, and any tap can be removed.
- **Follow a player (Deep review, off by default):** a person draws a box around one player and SAM 2.1 follows them on this computer until they are hidden, leave the picture or the box jumps, for up to ten minutes a mark. It never restarts by itself. The result counts as film of that player only after a person plays it back and confirms all of it, or the part up to a chosen moment. It takes roughly three seconds of work per second of video on an M3 Pro, and it does not detect passes, shots or touches.
- Review candidates and parent-created personalized clips, coach marks, event-based statistics and highlights. Verified coach labels drive counts. Automatic pass/shot/goal/assist recognition is **not independently established**; no synthetic metric is a real soccer statistic. No unreviewed model prediction is promoted to a verified event.
- The camera framing guide is visual and the suggested frame is a post-capture overlay; no automatic live camera control or automatic crop export is claimed.

## Repeat the test evidence
```bash
source .env.pilot
node --import tsx scripts/long-match-plan.ts
node scripts/browser-smoke.mjs /tmp/vigil2-mobile-smoke.png
node --import tsx scripts/commercial-preflight.ts
```
The browser test creates a separate disposable state, synthetic recording and credentials. It tests the optimized server, real local background detector, auth/private playback and mobile rendering without accessing real footage. The long-match plan uses a low-resolution 90-minute synthetic blank recording; it does not certify processing every sample or real-match model performance. The commercial gate is intentionally BLOCKED for the single-operator build, even if tests pass.

## Launch prerequisites (not yet satisfied)
The current detector uses Ultralytics YOLO, which is AGPL-3.0: a public or commercial launch needs an Ultralytics commercial license, compliance with the AGPL, or a different detector. Confirm training-data terms for the ReID weights too. SAM 2.1 is Apache-2.0.

Authorized independently labeled youth soccer holdout with IDF1 and false-assignment metrics; small-ball precision/recall and event acceptance; real physical mobile camera checks and full 90-minute real-match throughput/cost; privacy/retention/deletion, collaboration/multi-tenant authorization, independent security and model licensing reviews; an explicitly approved persistent hosting environment. No public deployment or paid compute was created.
## Continuous integration

The GitHub Actions workflow installs FFmpeg and Chromium before its synthetic-video and browser integration checks. It runs the TypeScript typecheck, sports test suite, lint, production build, simulated camera/loss/reselection/upload browser flow, and Python worker unit tests. A green CI run validates software behavior only; it does not certify model accuracy, real-match identity continuity, ball recall, event recognition, physical device capture or commercial readiness.

CI runs on pull requests and pushes to `main` and this PR branch. Python worker tests are included on pull requests and pushes to this PR branch; they import the worker package from the configured `PYTHONPATH`.

Worker unit tests are not included in pushes to `main` until the worker test module is part of the base branch.
