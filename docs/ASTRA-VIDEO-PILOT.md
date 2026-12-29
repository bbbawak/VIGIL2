# Astra visual review (accuracy-first pilot)

This is **not** a production release or an autonomous tracker. It adds a second, independent visual interpretation lane without altering the existing detector, gallery, follow, event ledger or coaching path.

## Start the private pilot

On your existing private host, configure the worker/web app environment with an authorized OpenAI API key and `VIGIL2_ASTRA_VIDEO=enabled`, then restart the app. Without both settings the route and panel stay disabled. This pilot is operator-only (not available to family accounts). Do not enable it for children's recordings; obtain permission to send adult participants' imagery to the external provider and review the applicable data terms. API usage is billable.

Open a match, move the playhead to an interesting moment and choose **Astra visual review**. Explicitly confirm adult footage authorization, then review the next 30 seconds. The adapter uses the documented Responses API client-side `video_read` tool, so the original file is not uploaded. Selected JPEG frames are sent to OpenAI; no audio or file path is sent. The request uses `store:false`; that alone does not guarantee zero retention. Review provider data controls before use.

The API request is bounded (30s, up to 96 attempted images, 20 MiB media, 10 turns, 120s). Unsupported or failed reads return diagnostic outputs; no invented observation is credited. Model reports are ephemeral and downloadable by the operator. They never update event counts or identities. A candidate must cite at least two successfully requested frame times within two seconds of the action; this validates provenance, not whether the action is true. Sample timestamps are requested seek times, not a guaranteed exact decoded PTS. Dense, very small or blurry balls can still be missed. The pilot has no full-match stitching, automatic identity or trajectory output.

API contract: https://developers.openai.com/api/docs/guides/tools-video-understanding

## Independent evaluation

1. Select consented, previously unseen adult footage. Pre-register windows and freeze code/model/settings. Start with 5–10 minutes split into non-overlapping 30s windows; do not cherry pick results.
2. A human annotator who has not viewed predictions exhaustively labels event types and timestamps in each window. Another reviewer adjudicates discrepancies. Use source seconds (not match clock).
3. Export each Astra review JSON from the panel. Export the existing baseline proposals separately for the same labeled interval and compare with the same matching rule.
4. For Astra, run:

```sh
node --import tsx scripts/score-astra-review.ts labels.json vigil-astra-review.json --independent-exhaustive-labels
```

Labels format (example only):

```json
{"startSec":10,"endSec":40,"exhaustive":true,"independentlyAnnotated":true,"events":[{"kind":"PASS","t":13.4}]}
```

The scorer measures per-class and aggregate event precision and recall at a one-second tolerance. Duplicate predictions and absent events are not double credited; empty denominators are null. Record latency, API token usage from provider logs, and reviewed-frame coverage. Score all windows, including failed ones (report failure separately and count missed events for conservative end-to-end recall). These results do not measure player attribution, IDF1 or visible-ball recall. Those require independent per-frame visual annotations; SoccerTrack v2 interpolated ball trajectories cannot prove visual detection.

## Release gates (unchanged)

- Accuracy first: visible ball precision/recall >=95%, whole-match IDF1 >=90%, wrong-player contamination <1%, event precision >=90% and recall >=85%, player attribution and youth-footage performance independently validated.
- Safely expand only after a controlled baseline/Astra/hybrid evaluation, privacy and model-license review, real mobile tests, and full-match recovery.
- Keep this feature off by default. No merge to main before verified gates. The pilot changes no existing event authority.

## Verification

`npm run typecheck`, `npm run test:sport`, `npm run build` and `npm run lint` exercise the normal code paths. The new Astra tests use mocked Responses API transport and genuinely decode a synthetic video using FFmpeg. They never contact the provider. After a build, run `node scripts/astra-browser.mjs` with a working Chromium/Chrome installation to test the mobile-width panel using a mocked review. A real authorized API call and labeled match benchmark are mandatory before enabling anything beyond the operator pilot.
