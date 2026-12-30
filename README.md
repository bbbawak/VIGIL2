# VIGIL2 — private soccer player studio

A new, isolated local engineering workspace created on December 24, 2026. The original VIGIL checkout and the previous private pilot are preserved. Reuses the tested standalone soccer architecture, with VIGIL2-specific additions: responsive night-pitch UI, landscape capture guide, original-aspect-ratio detection overlays, cautious player/ball suggested framing, and explicit local detector device selection.

## Start locally
This is a **private pilot on one computer**, not ready for the public. It binds only to localhost and rejects public-release configuration. No old credentials, footage, rendered clips, state, Git history or model weights were copied. The new runtime generated independent 0600 tokens and 0700 data directories.

Prerequisites: Node, FFmpeg and FFprobe, Python 3.11 or newer, and the model files. `setup-detector.py` builds a separate Python environment in `data/runtime-venv` from the exact versions in `requirements-runtime.txt`. Never commit credentials or weights.

```bash
cd /path/to/VIGIL2
npm ci
python3 scripts/setup-local.py                       # private settings; keeps existing ones
python3 scripts/setup-detector.py PLAYERS --ball FOLDER --ball-score N --ball-average N --device mps
source .env.pilot
npm run verify:detector
npm run typecheck
npm run test:sport
npm run verify:devices
npm run test:deep-review
npm run audit:licences
npm run lint
npm run build
PORT=3019 bash scripts/start-local.sh
```

Open http://127.0.0.1:3019/login. Obtain the newly generated operator token privately from `.env.pilot` in your editor. Do not share it in chat. The launch script runs both the private web app and queue worker, stopping them on Ctrl+C.

Device options: `VIGIL2_INFERENCE_DEVICE=cpu` (tested), `mps`, `cuda`, `cuda:N`. Change the value in the private config only after verifying the authorized device, environment and memory. Unsupported devices fail explicitly; no silent CPU fallback. No GPU throughput claim.

## Detector recovery and readiness

The public repository intentionally excludes model weights, private recordings and runtime credentials. A new checkout is **not an inference-ready installation** until the original player/ball models and Python runtime are provisioned. Copy the authorized model directories from the configured private machine; do not commit them or use an unrelated detector as a substitute.

Both `data/models/dfine/players/` and `data/models/dfine/ball/` require `config.json`, `preprocessor_config.json` and `model.safetensors`. The ball folder also needs its original `threshold.json` (including calibrated score and average if used). Preserve those values, rather than guessing new ones. When restoring to a different computer use the appropriate explicit device (CPU, CUDA or MPS). If restoring a complete model directory directly, run `python3 scripts/setup-detector.py --device cpu` (or the supported device) after private setup to reinstall the exact Python dependencies and rewrite local paths.

After configuration, run:

```bash
source .env.pilot
npm run verify:detector                 # loads both models and actually runs inference on a synthetic frame
npm run verify:detector -- /path/to/match.mp4  # the same verified detector on the first real frame
```

The detector reports `INFERENCE_WORKS` only after the local process returns a verified answer; this does not establish detection accuracy or correct identity. A missing prerequisite blocks Start analysis/Resume with a specific, safe message; video upload and playback remain available. An already queued job with missing configuration stops without discarding its checkpoints. Restore the original runtime/models, restart the services and resume the job. The UI checks that files are configured, not that inference is already proven. Import or device failures still require the live verification command. No fallback model or fabricated empty detection is used.

## Features and evidence boundaries

- Record a match with permission, video only; framing guide, local review before upload. Browser camera capture is segmented around 170 MB. Physical iOS/Android camera acceptance is pending.
- Existing stored video upload: checksum-validated resumable 8 MiB chunks up to 4 GiB, idempotent finish, private range playback. Real 90-minute upload/throughput at commercial scale not certified; allow headroom for staging.
- Background checkpointed analysis (0.5/1/2 second samples, plus opt-in 0.25 second dense review for clips up to five minutes), pause/resume/retry/cancel, no incomplete publication. Local detector reads validated in-memory frames; externals disabled.
- Tracklets are temporary observations. Name only by human review; uncertain or rejected candidates are not safe evidence. Occlusion/re-entry may require new manual anchor. The VIGIL2 framing overlay uses a unique person-confirmed track only; unknown, conflicting and missing observations return the full field. Ball candidates are explicitly unverified, not proof of possession. Original footage never altered.
- **One-tap stats:** a person watching the video taps what the player does (pass, shot, goal, tackle and so on). Totals come only from those taps, and any tap can be removed.
- **Find a player again:** after the follow stops, the app shows up to 12 people from the next picture, likeliest first, and a person picks. It uses shirt colour, size and position.
- **Suggested plays:** where the ball was seen by a confirmed player, the app asks "was this a play?" Nothing counts until a person answers.
- **Families:** the owner invites each family from Account and privacy. Families have separate data, and can delete it, download it, or have old games deleted automatically.
- **Player and ball detector:** D-FINE (Apache-2.0) and a ball model trained for this project. There is no other detector to fall back to; without it, analysis stops with an error. Measured results and limits: [docs/DETECTOR-BENCHMARK.md](docs/DETECTOR-BENCHMARK.md). Ball pictures used for training: box2boxcam by Thibault Gillard, CC BY 4.0.
- **Follow a player (Deep review, off by default):** a person draws a box around one player and SAM 2.1 follows them on this computer until they are hidden, leave the picture or the box jumps, for up to ten minutes a mark. It never restarts by itself. The result counts as film of that player only after a person plays it back and confirms all of it, or the part up to a chosen moment. It takes roughly three seconds of work per second of video on an M3 Pro, and it does not detect passes, shots or touches.
- Review candidates and parent-created personalized clips, coach marks, event-based statistics and highlights. Verified coach labels drive counts. Automatic pass/shot/goal/assist recognition is **not independently established**; no synthetic metric is a real soccer statistic. No unreviewed model prediction is promoted to a verified event.
- The camera framing guide is visual and the suggested frame is a post-capture overlay; no automatic live camera control or automatic crop export is claimed.

## Repeat the test evidence
```bash
source .env.pilot
node --import tsx scripts/long-match-plan.ts
node scripts/browser-smoke.mjs /tmp/vigil2-mobile-smoke.png
node scripts/families-browser.mjs
node --import tsx scripts/commercial-preflight.ts
```
The browser test creates a separate disposable state, synthetic recording and credentials. It tests the optimized server, real local background detector, auth/private playback and mobile rendering without accessing real footage. The long-match plan uses a low-resolution 90-minute synthetic blank recording; it does not certify processing every sample or real-match model performance. The commercial gate is intentionally BLOCKED for this build, even if tests pass.

## Launch prerequisites (not yet satisfied)
See [docs/PRODUCTION-READINESS.md](docs/PRODUCTION-READINESS.md) for every release gate, the licences and what is still blocked. No public deployment or paid compute was created.
