# Target-first VIGIL Vision lab
**Offline research; the released VIGIL2 tracker is unchanged.** One parent-confirmed normalized box at a specific time, no name or face identity, is the cue. The predictor cannot access the annotation file. Scores report abstentions separately from wrong accepted positions. No clip is uploaded and no audio is extracted.

## Candidates
- Meta SAM 2.1 Tiny: genuine prompt propagation using temporal mask memory. For scattered/empty masks return no box. A mask is not proof of identity. The parent-drawn anchor is not counted as an independent test.
- A competing conservative mode checks neighboring-frame feature motion in both directions. When a mask conflicts with the optically propagated box, the track switches to needs_reconfirmation. Later possible boxes stay separate and are not counted as accepted.
- An independent automatic ball lane checks the full frame and four overlapping crops at 4 Hz, deduplicates sports-ball detections, uses adjacent frames for corroboration and abstains on competing paths. No interpolation masquerades as a visible ball. The separately prompted SAM ball experiment requires a human to mark the ball initially; do not compare that as an automatic detector.
- All candidates are independent of product defaults, PII or paid services. Do not infer possession, individual performance or highlights from mere ball proximity.

## Replay
Use an isolated local environment with PyTorch, torchvision, NumPy, Pillow, OpenCV, hydra-core 1.3.2 and iopath 0.1.10, and upstream Meta sam2 on PYTHONPATH. Official source facebookresearch/sam2 git 2b90b9f5ceec907a1c18123530e92e794ad901a4; checkpoint facebook/sam2.1-hiera-tiny SHA-256 7402e0d864fa82708a20fbd15bc84245c2f26dff0eb43a4b5b93452deb34be69. The check is enforced before loading. The automatic ball lane uses the existing locally supplied YOLO sports-ball model; no model weights are committed. Check deployment/distribution licenses before any commercialization.

    python temporal_player.py VIDEO CHECKPOINT --anchor 1 --player-box X1 Y1 X2 Y2 --output pred.json --authorized-local-video
    python ball_lane.py VIDEO LOCAL_WEIGHTS ball.json --authorized-local-video
    python continuity_gate.py VIDEO pred.json conservative.json --authorized-local-video
    python score.py FROZEN_LABELS pred.json
    python -m unittest discover -s research/vision -v

Inputs are timestamped XYXY in [0,1]; only one seed frame enters inference. The ball branch optionally accepts a separate manual seed; autonomous ball results must use ball_lane.py with no seed. Outputs are exclusively local, refuse overwrite, and the experiment is bounded at 31s. Do not use for full-match production; it does not yet implement bounded streaming state.

## Release gates
Freeze code, model hashes and thresholds before opening a new evaluation set. Split full matches and venues, not neighboring frames. Obtain explicit permission for recording, annotation and any commercial training separately. At least 30 independent youth matches covering occlusions, crossings, stoppages, pans, zoom, camera/resolution, lighting and recording distances. Adjudicate ambiguous annotations and score visible/absent/unknown separately. Report per-match and pooled recall, accepted-identity precision, identity switches, recovery times, IDF1/HOTA and uncertainty; test full 90-minute memory and time, real phone capture and recovery. Proposed thresholds: detector ≥98%, target recall ≥95%, accepted-target precision ≥99%, visible-ball recall ≥90%. This research does not establish those thresholds.

## Bounded offline Lens replay and release-gate supplement
The bounded runner loads one image tensor on demand, keeps the original prompt and a short window of nonconditioning outputs, and journals candidate observations to disk. A two-thread CPU is sufficient for this exact 24-second check, not for certified 90-minute or real-time use. It fails closed on unexpected weights, existing files, excessive resource use or an incomplete timeline. The 31-second input guard remains enabled. No public/production route imports these modules.

    PYTHONPATH=/path/to/pinned/meta python bounded_sam.py VIDEO CHECKPOINT lens-bounded.json --anchor 1 --player-box X1 Y1 X2 Y2 --authorized-local-video
    python continuity_gate.py VIDEO lens-bounded.json lens-gated.json --authorized-local-video
    python lens_receipt.py FROZEN_LENS_LABELS lens-bounded.json lens-gated.json AUTOMATIC_BALL_JSON RESULT_JSON RESULT_MD
    python render_review.py VIDEO lens-bounded.json AUTOMATIC_BALL_JSON FROZEN_LENS_LABELS REVIEW_MP4 --authorized-lens-cc0

Study gate: release_gate.py accepts independently adjudicated, de-identified full-match counts. Human adjudication distinguishes a correct target from a teammate; box overlap alone is insufficient. Repeated files or multiple excerpts from one match cannot count twice. The release gate requires 30 distinct matches not used during tuning, explicit field and recording rights declarations, measured recovery/identity swaps, per-match HOTA/IDF1, a 90-minute run, and passing software/E2E evidence. HOTA/IDF1 are produced externally from full labeled trajectories, not inferred by this script. A passing manifest is still subject to manual audit; synthetic test fixtures are not field results. Run the unit tests with python -m unittest discover -s research/vision -q.
