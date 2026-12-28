# Is VIGIL2 ready to launch?

**No, not to the public. It is ready for a private pilot on one computer, with adults who know its limits.**
Status on December 28, 2026, branch `production-readiness`.

## Release gates

| Gate | State | Evidence or what is missing |
| --- | --- | --- |
| Find players in the picture | Pass on test pictures | 96.7% found on 124 broadcast pictures ([benchmark](DETECTOR-BENCHMARK.md)). Not measured on children. |
| Find the ball | Not good enough to count plays | 55.7% found in one unseen amateur match, 1 wrong ball per 4 pictures. |
| Keep everybody's identity | Much better, not enough | 85% kept from one half-second to the next on two held-back matches, 1.2-1.5% of joins wrong. Whole-match identity is far off: tracks break at every cut and in crowds. |
| Find one player in the whole match | New, parent-confirmed, not enough yet | [Player gallery](DETECTOR-BENCHMARK.md#player-gallery): after 10 answers, 51% of a player's time found on the validation match and 69-83% on training matches, 1-3% of it somebody else. Four-minute clips only; not measured on a full match or on children. |
| Follow one player | Pass on short and looped clips | No drift in a looped 5-minute clip. Stops when the player is hidden and when the camera cuts (before December 27 it could carry on with the wrong player after a cut). No real full match yet. |
| Find the player again after losing them | Works, person decides | The player was among the 12 pictures shown in 34 of 34 tries, on one clip. First choice in 13 of 34. |
| Never name a player without a person | Pass | Nothing counts until someone confirms. Covered by tests. |
| Suggest plays | Early | Suggests pass, lost ball, interception or touch near the ball. No accuracy figure: there is no labelled match to measure on. |
| Suggest shots, goals, saves, tackles, dribbles, crosses, corners, free kicks | Not built | A person taps the first four. The rest need goal and pitch positions, and a better ball detector. |
| Highlights | Pass | Full game, 60 seconds, best moments, coach and recruiting, cut from confirmed footage. |
| Separate families | Pass on this computer | 12 tests plus a two-family browser test. No outside security review. |
| Delete, download, automatic deletion, activity log | Pass on this computer | Tested. Backups made outside the app are not covered. |
| Works on a phone | Screen size only | Tested at 390 px in Chrome. Never on a real iPhone or Android phone. |
| Real 90-minute match, start to finish | **Blocked** | Needs a match recording with permission. |
| Children's privacy law and consent wording | **Blocked** | Needs a lawyer. |
| Running online | **Blocked** | Needs a hosting account, a budget and the work listed below. |
| All model licences cleared | **Blocked** | See licences. |

## What a person needs to provide

1. A full match recording with permission from everyone filmed, or access to [SoccerTrack v2](https://huggingface.co/datasets/atomscott/soccertrack-v2). This unblocks full-match accuracy, false-suggestion rates and speed.
2. Legal review of consent, retention and children's privacy before any family outside the pilot joins.
3. A real iPhone and Android phone for one recording and upload each.
4. A decision on where to host, and the monthly budget.
5. A lawyer's review of the code, model weights, training data, dependencies and distribution plan. Removing the old detector does not settle these.

## Privacy and security as built

- Each family has its own folder, data file, videos, photos and jobs. Every data route goes through one check, and code that runs without a signed-in account gets an error.
- Accounts are by invitation. Codes work once. Passwords are stored as salted scrypt hashes. Guessing is slowed per email and overall.
- Resetting a password or signing out everywhere ends old sessions. Deleting a family removes its files and accounts.
- Videos and photos need a signed-in session on every request, so there are no shareable links to leak. Signed, expiring links will be needed if files move to cloud storage.
- The activity log keeps ids and times for 90 days, no names.
- Files are **not encrypted by the app**. Anyone who controls this computer can read them. Turn on FileVault.
- The app refuses to start its public mode. That stays until the blocked gates are cleared.

## Licences

| Part | Licence | Used | Before a commercial launch |
| --- | --- | --- | --- |
| D-FINE | Apache-2.0 | Yes | Fine. Get advice on training-data terms. |
| SAM 2.1 | Apache-2.0 | Yes | Fine |
| Ball training pictures (box2boxcam, Thibault Gillard) | CC BY 4.0 | Yes | Fine, with credit |
| DINOv2 small (Meta) | Apache-2.0 | Only with the player gallery on | Fine. Get advice on training-data terms. |
| Player joiner, trained here on SoccerTrack v2 (Atom Scott and others) | CC BY 4.0 data | Only with the player gallery on | Fine, with credit |
| Ultralytics YOLO | AGPL-3.0 | No. Removed from this branch on December 27, 2026. | Still in Git history and on `main`. Ask the lawyer about both. |
| OSNet weights (MSMT17) | Research data | No. Removed with it. | Do not ship. |
| FFmpeg | GPL in the tested build | Yes, as a separate program | Choose the build you distribute with the lawyer. |
| Python packages (43) and the 9 beside SAM 2.1 | MIT, BSD, Apache-2.0 and similar; `tqdm` partly MPL-2.0 | Yes | Keep the notices. |
| npm packages | MIT, Apache-2.0, BSD, ISC and similar; the image library `libvips` is LGPL-3.0 | Yes | Keep the notices and leave `libvips` replaceable. |

This is an engineering summary, not legal advice. `npm run audit:licences` repeats the package check. It reads what packages declare and looks for known GPL video libraries inside them. That second check matters: OpenCV declares Apache-2.0, but its Mac download contains a GPL build of FFmpeg, so the app no longer uses it. A few offline research and benchmark scripts still do; do not ship those.

### How the old detector stays out

- The app can start only `scripts/detector-bridge.py`, and it accepts answers only from D-FINE. A missing setting is an error.
- It cannot call a detector over the network any more.
- The detector and player-following programs refuse to start if `ultralytics` or `torchreid` is installed where they could load it.
- The Python environment is separate and borrows no packages from other projects.
- A unit test fails if the old files, a model file, or code that loads or installs either package comes back, for example through a merge.

## Moving it online

Not built or priced. The parts that must change, in order:

1. **Database and storage:** move each family's JSON file to a database with a family id on every row, and videos to private object storage with short-lived signed links.
2. **Queue:** replace the job folder with a queue, so several workers can share jobs. Jobs already save progress and can resume.
3. **GPU workers:** the detector and the player-following step already run as separate processes that need no sign-in secrets. Start one per GPU and stop it when idle.
4. **Sign-in:** add email verification, self-service reset and two-step sign-in. Replace the owner code.
5. **Operations:** HTTPS, encrypted backups with tested restore, error alerts, cost limits and an outside security test.

Measure one real match on the chosen GPU before promising a price or a waiting time.

## Known limits

- One job runs at a time. A ten-minute follow holds up other families' analysis while it runs.
- Teammates look alike to the app. "Find again" uses shirt colour, size and position only.
- A play is suggested only where the ball was seen close to a player someone has confirmed. Many plays will be missed.
