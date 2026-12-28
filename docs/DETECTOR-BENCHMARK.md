# Player and ball detector comparison

26 December 2026, Apple M3 Pro. Reproduce with `scripts/benchmark-detectors.py`. No model was trained on these pictures.

- **Players:** 124 frames at 1920x1080 from 15 professional broadcast clips; 2,858 labelled people, 1,147 of them under 50 pixels tall. Crowd and benches are unlabelled, so boxes outside the area covered by labelled people are not judged.
- **Ball:** 396 frames of one amateur match filmed on a phone; 219 balls. A ball counts as found when its centre is within one ball width (at least 8 pixels).

| Detector | AP | Players found | Small players found | Precision | Balls found at 1 wrong per 10 pictures | Balls found at any score | ms per picture |
| --- | --- | --- | --- | --- | --- | --- | --- |
| D-FINE small, 6 close-ups | 0.782 | 94.5% | 90.0% | 92.2% | 26.5% | 99.1% | 206 |
| RF-DETR medium, 6 close-ups | 0.759 | 94.1% | 87.0% | 88.9% | 41.1% | 94.5% | 233 |
| D-FINE medium, 640 | 0.738 | 94.0% | 86.7% | 97.6% | 28.8% | 81.7% | 79 |
| YOLO11n, 1280 | 0.709 | 89.7% | 79.3% | 94.3% | 19.2% | 38.4% | 19 |
| D-FINE small, 640 | 0.698 | 93.3% | 85.8% | 96.0% | 22.8% | 79.5% | 43 |
| D-FINE medium, 1280 | 0.659 | 86.2% | 81.9% | 90.6% | 32.9% | 91.8% | 118 |
| D-FINE small, 1280 | 0.649 | 89.3% | 83.0% | 94.8% | 25.6% | 91.8% | 72 |
| RF-DETR medium, own size | 0.632 | 93.0% | 84.1% | 97.6% | 20.1% | 71.7% | 86 |
| RF-DETR small, own size | 0.590 | 92.0% | 82.6% | 96.3% | 12.8% | 68.0% | 45 |
| YOLO11n, 640 (in use before) | 0.430 | 77.6% | 56.8% | 80.9% | 9.6% | 12.3% | 13 |

Found and precision are at each detector's own best cut-off, chosen on these same pictures, so they are slightly optimistic for all.

**Choice:** D-FINE small with close-ups. The ball needs its own training: the boxes are there (99%), but the scores cannot tell a ball from other things.

## What the app now runs

D-FINE small on the whole picture plus six close-ups, and a copy trained only for the ball (`scripts/train-ball-detector.py`, 1,551 pictures, 2,400 steps). The test match was not used for training, for choosing the checkpoint, or for the ball cut-off (0.6, set on the validation clip).

| Same pictures, at the score each version uses in the app | Before (YOLO11n) | Now |
| --- | --- | --- |
| Players found | 66.4% | 96.7% |
| Players under 50 pixels found | 38.6% | 93.5% |
| Wrong player boxes per picture (on the pitch) | 1.90 | 0.55 |
| Balls found, unseen amateur match | 6.4% | 55.7% |
| Wrong balls per picture | 0.03 | 0.25 |

Player AP 0.804, ball AP 0.613. Without its own training the ball AP was 0.386. The ball is often missed when it is kicked and blurs.

Speed was 1.0 s per picture on low battery; it has not been measured on mains power.

## People beside the pitch, and false balls

Added December 27, 2026 (`scripts/pitch.py`). When the grass is clearly green, people whose feet are outside it are left out. On the same 124 pictures:

| | Before | Now |
| --- | --- | --- |
| Labelled players, keepers and referees dropped by this check | - | 0 of 2,858 |
| Boxes that match no labelled person (staff, photographers, fans, some real mistakes) | 1,296 | 649 |

The limits were chosen on these pictures. The check costs about 9 ms and switches itself off when unsure: in 3 of the 124 pictures, and in all 99 checked pictures of the amateur match, whose floodlit turf looks olive. There everyone is still boxed. Staff and coaches standing on the grass are always kept.

A ball box bigger than a fifth of the picture is refused, and one that sits on the same spot at the top or bottom edge for a minute is treated as a TV logo. Microphones beside the goal and spare balls are still found as balls.

## Camera cuts while following a player

A follow stops at every camera cut or fade, because the model can otherwise carry on with another player (seen twice in broadcast footage). Every frame is compared with the next at 25 a second. On about 11 minutes of cut-up highlights it caught every cut found by eye, including one that a first version missed; it was tuned on that footage, and no complete list of cuts exists. On two uncut phone clips it stopped wrongly once in 6 minutes, when someone blocked the view.

## Keeping the same person from picture to picture

Added December 28, 2026 (`sport-vigil/link-people.ts`). The old tracker joined boxes that overlapped. At two pictures a second most do not, because the camera and the players move too far. The new one reads the camera's pan and zoom from the people, pairs everybody at once, and keeps a join only when working forwards and backwards in time agree. A cut ends every track.

Measured with the app's own detector on [SoccerTrack v2](https://github.com/AtomScott/SoccerTrack-v2) (CC BY 4.0, Scott et al., [repackaged by TrackBench](https://huggingface.co/datasets/trackbench/soccertrack_v2)): four labelled minutes each of six university matches. Those cameras are fixed, so a window that pans and zooms like a broadcast was cut from the wide picture. Settings were chosen on the training matches and committed before the test matches were scored, once.

| | Matches | Players found | Kept from one picture to the next: before, now | Joins to the wrong person: before, now |
| --- | --- | --- | --- | --- |
| Training | 118575, 118577, 118578 | 95.0-96.9% | 16-21%, 86-89% | 18-21%, 1.6-2.0% |
| Validation | 117093 | 95.7% | 22%, 79% | 17%, 1.6% |
| **Test, held back** | 128057, 132831 | 95.8%, 97.3% | 21-23%, **85%** | 13-18%, **1.2-1.5%** |

This is not whole-match identity. On the test matches a player's four minutes are still in many pieces: the identity score (IDF1) is 12-13%, up from 2%. In three broadcast videos a typical unbroken stretch is 2 to 2.5 seconds, and nobody was carried over the two cuts checked. The simulated camera never cuts and has no motion blur. Joining pieces across a cut needs shirt numbers or a person.

Choosing the match ball when several are found was tried and left out: on 24 pictures labelled without seeing its answer, it was right in 17.

### Watching the pixels between samples

Added later on December 28, 2026 (`scripts/pixel-follower.py`). While the detector works, a second program looks at 12 pictures a second and follows small patches of each player's shirt from one sample to the next. The tracker trusts it fully only for somebody standing clear, because pixels jump to whoever walks in front. If it stops or cannot vouch for a picture, the tracker works as above.

Measured with the standard scores (IoU 0.5, IDF1 as in TrackEval), which count overlapping players more fairly than the table above. **These matches were used for tuning or validation. It has not yet been scored on held-back matches.**

| | Kept from one picture to the next | Swapped with another player | IDF1 | Boxes in a track that is mostly somebody else's |
| --- | --- | --- | --- | --- |
| Training (three matches), without | 87-90% | 0.4-0.8% | 15-18% | 0.8-1.2% |
| Training, with | 92% | 0.7-0.9% | 18-20% | 3.7-5.4% |
| Validation, without | 79% | 1.0% | 11% | 1.1% |
| Validation, with | 90% | 1.5% | 17% | 5.5% |

Tracks are longer, so one swap now spoils more of a track: the last column got worse. On two minutes of England v Ghana the app took 119 seconds instead of 112, used up to 1.3 GB instead of 0.8, and the typical unbroken stretch went from 3.5 to 4.5 seconds. The people and balls found did not change.

Tried and left out: joining broken pieces afterwards by path and shirt colour. IDF1 rose about 4 points, but more players were mixed together.

## Speed

Measured December 28, 2026 on an M3 Pro Mac with 18 GB, two pictures a second. The new way of reading video gave exactly the same people, balls and tracks as the old one on the same two minutes, in half the time (225 to 112 seconds).

| Video | Length | Time taken | Most memory |
| --- | --- | --- | --- |
| Haiti v Scotland | 8.3 min | 9.1 min | 666 MB |
| England v Ghana | 10.0 min | 9.8 min | 784 MB |
| Brazil v Haiti | 15.8 min | 18.6 min | 689 MB |

The detector also uses about 2.3 GB of graphics memory. Other work ran on the Mac during parts of the first and third. These times are from before the new tracker, which adds about 5 seconds. A full 90 minutes has not been timed. A 60 W charger cannot keep up: the battery drains while plugged in.

## Limits

- Not tested on children, on a full match, or for players on amateur footage beyond earlier short clips.
- Player frames are from broadcasts. The set is offered as CC BY 4.0, but whether its uploader could license broadcast footage is unclear. Use it for measuring only: never for training, and never redistribute it.
- The amateur ball test is a single match.

## Licences

| Part | Licence | For a commercial product |
| --- | --- | --- |
| D-FINE code and weights | Apache-2.0 | Yes. The weights learned from COCO and Objects365; get legal advice on training-data terms. |
| RF-DETR nano to large | Apache-2.0 | Yes. XL and 2XL are not Apache. |
| Ultralytics YOLO | AGPL-3.0 | Only by sharing the source or buying a licence. Removed from VIGIL2 on December 27, 2026; its figures here are kept as history. |
| SAM 2.1 | Apache-2.0 | Yes |
| OSNet weights trained on MSMT17 | Data set for research use | **Unresolved.** Replace or get permission before a commercial release. |
| box2boxcam ball pictures | CC BY 4.0, Thibault Gillard | Yes, with credit |

## Player gallery

December 28, 2026. After a match is analysed, the app sorts everybody into groups of pictures. A parent picks their player, then taps them again at moments where they are missing. Only a yes counts. The first tables below are from the earlier version, which asked yes or no about one group at a time; the current one is under "Failure analysis". It reads no shirt numbers and no faces. Turn it on with `python3 scripts/setup-player-gallery.py FOLDER`, off with `--off`.

### Can looks alone tell people apart?

No. On labelled people about 37-44 pixels tall (three training matches, four-second pieces, team-mates only):

| Evidence | Right person first | True matches found when 1% of wrong ones pass |
| --- | --- | --- |
| DINOv2 and shirt, shorts and sock colours | 46-57% | 5-8% |
| The same, adapted to each match from its own tracks | 52-66% | 9-11% |
| With place in the team's shape added (weights fitted on the other half of the same match) | 56-80% | 8-26% |

So the app uses looks, place in the team and last known position together, and leaves the decision to a person.

### Whole four-minute clips

Each training match was scored by a model trained on the other two. The validation match (117093) was scored by a model trained on all three.

| Match | IDF1 before | IDF1 after joining only what is clear | Found after 0 / 5 / 10 / 20 answers | Somebody else's, after 10 |
| --- | --- | --- | --- | --- |
| 118575 | 17.8 | 32.2 | 35 / 77 / 83 / 86% | 3.0% |
| 118577 | 15.2 | 26.0 | 30 / 63 / 73 / 80% | 1.4% |
| 118578 | 16.7 | 23.1 | 25 / 53 / 69 / 81% | 2.8% |
| 117093 (validation) | 11.1 | 16.5 | 22 / 41 / 51 / 64% | 2.6% |

- "Before" is the tracker without the pixel follower. It gives cleaner pieces (about 1% mixed, against 4-8%), which matters more here than long ones.
- Joining more boldly reached IDF1 47-65 on the training matches, but put 9-21% of boxes in somebody else's group. That is not used.
- Corrected: an earlier version of this page said that perfect joining would stop at 75-85. That was for the longer tracks, which the app does not join. For the short tracks it does join, see "Failure analysis".
- The answers were simulated from the labels, so this parent never makes a mistake. Real ones will.
- The validation match was looked at twice. The second look came with one change (steadying the ground with the longer tracks), made after seeing why it was weak: 43% became 51% after 10 answers. The official test matches have not been scored with this.
- Pictures of people were matched to boxes through the labels, so boxes that hold nobody had no looks. In the app they do.
- Not measured: matches longer than four minutes, real camera cuts, substitutions, bibs, children, poor light, identical plain shirts, reference photos. The number of answers a 90-minute match needs is unknown and will be higher.

On two minutes of England v Ghana, sorting took 54 seconds on the processor while another job ran. The pictures were checked by eye: seven of the eight largest groups looked like one person, one may mix two team-mates, and four of four follow-up questions were about the right person. A question takes one to two seconds.

### Three matches never opened before

December 28, 2026. Scored once with the committed settings, after everything above was frozen. They come from the dataset's training and validation lists, not its test list, but nothing here was built or tuned on them.

| Match | Kept each half-second | Swapped | IDF1, tracker | Mixed, tracker | IDF1, gallery | Found after 0 / 5 / 10 / 20 answers | Somebody else's, after 10 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 118576 | 91.6% | 1.33% | 17.9 | 6.5% | 32.0 | 34 / 55 / 63 / 71% | 3.0% |
| 128058 | 89.6% | 1.54% | 15.9 | 4.8% | 21.3 | 25 / 53 / 61 / 71% | 2.3% |
| 132877 | 95.6% | 0.57% | 21.4 | 6.7% | 45.5 | 54 / 83 / 89 / 90% | 2.7% |

## Failure analysis

December 28, 2026. Where identity and the ball go wrong, and what changed.

### What limits identity

- **Joining, not finding.** If the short tracks were joined perfectly, IDF1 would be 80-90, or 92-95 when boxes on people the dataset does not label are left out. So 90 is possible in principle.
- **Unlabelled people.** 9-26% of all boxes are on referees, linesmen, coaches or the bench, whom the dataset does not label. The standard score counts them as mistakes. Both scores are given below. The second leaves out only boxes that touch no labelled player.
- **People close together.** A track breaks in 4-5% of half-seconds when a player stands clear (12.5% in 117093), 16-28% when partly hidden and 44-56% when mostly hidden. Clear players are missed in 0.3-1.3% of pictures, mostly hidden ones in 18-21%.

### What changed

1. **Four pictures a second for following people**, against two. Mixed-up tracks fell from 1.2% to 0.5% (118577) and from 1.1% to 0.7% (117093).
2. **Elimination.** Somebody can be only one of the people in a picture, so a join must beat everybody else there, both ways.
3. **Tap your player.** The app picks the moment where a tap would help most, and shows up to nine people who were there. After a tap it also shows what clearly belongs to the same person. The parent takes out what is wrong and confirms once.

A learned version of the looks was tried too. It gained little and is not used.

### Official test matches, scored once

128057 and 132831 are the dataset's test list. The code was committed first (`38eac15`). Four minutes each.

| Match | Version | IDF1, standard / unlabelled people left out | Mixed | Found after 0 / 1 / 2 / 3 / 5 / 10 questions | Somebody else's, after 3 |
| --- | --- | --- | --- | --- | --- |
| 128057 | Before | 23.9 / 27.9 | 3.0% | 29 / 40 / 46 / 51 / 58 / 67% | 1.6% |
| 128057 | Now | 42.9 / 50.1 | 2.4% | 55 / 66 / 71 / 76 / 81 / 84% | 2.8-3.2% |
| 132831 | Before | 17.5 / 20.7 | 1.8% | 21 / 30 / 35 / 40 / 49 / 62% | 3.4% |
| 132831 | Now | 31.1 / 36.8 | 0.8% | 43 / 57 / 71 / 78 / 85 / 90% | 0.6% |

- In 128057 slightly more of the found film is somebody else's than before.
- The parent is simulated and makes no mistakes. The lower figure for "somebody else's" is a parent who takes out wrong additions, the higher one a parent who accepts everything.
- One question is now two presses or more: the tap and the check.
- Do not tune on these two matches from here on.

### Development matches

Joiner trained on the other six each time. The join and tap settings were chosen on 118577 and 117093. These use two pictures a second unless noted.

| Match | IDF1, standard / unlabelled left out | Found after 0 / 1 / 2 / 3 / 5 / 10 questions | Somebody else's, after 3 |
| --- | --- | --- | --- |
| 118575 | 37.0 / 38.9 | 46 / 61 / 73 / 79 / 84 / 88% | 1.4% |
| 118576 | 33.2 / 36.3 | 37 / 47 / 53 / 58 / 64 / 75% | 2.3% |
| 118577 | 29.4 / 32.9 | 34 / 51 / 60 / 64 / 72 / 78% | 1.5% |
| 118577, four pictures a second | 30.5 / 34.2 | 39 / 57 / 67 / 72 / 78 / 84% | 1.3% |
| 118578 | 25.8 / 27.8 | 29 / 44 / 57 / 63 / 76 / 86% | 1.7% |
| 117093 | 19.9 / 23.4 | 27 / 36 / 42 / 49 / 57 / 67% | 1.7% |
| 117093, four pictures a second | 22.8 / 26.8 | 31 / 47 / 56 / 61 / 71 / 80% | 3.4% |
| 128058 | 24.7 / 28.5 | 30 / 44 / 52 / 57 / 64 / 75% | 3.3% |
| 132877 | 47.2 / 54.7 | 61 / 79 / 87 / 90 / 91 / 92% | 1.5% |

### The ball

The right ball is among the detector's candidates in 97% of pictures. It is lost because a sock, a line or a head scores higher. The app now looks at two levels of close-up and averages the scores. The cut was chosen on 98 validation pictures to give the same number of false balls there, then used once on the 396 test pictures of an unseen amateur match:

| | Found | Right when it says ball | False balls per picture |
| --- | --- | --- | --- |
| One level | 55.7% | 56.5% | 0.24 |
| Two levels | 56.2% | 83.1% | 0.06 |

It finds no more balls; it is wrong far less often. A third, closer level did not help on validation. Choosing the ball by its movement over several pictures is the likely next step, and needs labelled video, which is not available here yet.

### Cost

On two minutes of 1080p video, alone on an M3 Pro, analysis took 198 seconds and sorting 75. Extrapolated, 90 minutes would take a little over three hours in total; that has not been run. To go back: `python3 scripts/setup-detector.py --ball-average 0` for the ball, `VIGIL2_LOOKS_BETWEEN=off` in `.env.pilot` for the extra pictures.

## 90 minutes, and recovery

Measured before the changes in "Failure analysis", which make it slower.


December 28, 2026, M3 Pro with 18 GB, plugged in. The file is one ten-minute broadcast repeated nine times, so it tests time and memory, not accuracy over a real match.

- **Time:** 101 minutes for 90 minutes of video, all 10,801 samples processed. Retries were not logged. Other tests ran on the computer during it, so this is on the slow side.
- **Memory:** at most 1.26 GB in the programs, plus about 2.3 GB on the graphics chip, steady from start to end. The chip was about 90% busy.
- **Recovery, two-minute clip:** the video reader, the detector and then the whole worker were killed during one run. It finished by itself. All 4,014 people and 266 balls were identical to an undisturbed run. Tracks differed slightly, 906 against 904, because the pixel follower starts again after a stop.
- **Detector:** unchanged. 96.8% of players found, 97.5% of its boxes right (124 broadcast pictures). Ball 55.7% found, 55.7% right (396 pictures of one amateur match).
- **Player gallery on the same file:** sorting 205,459 boxes took 12 minutes on the graphics chip, with up to 2.5 GB of memory. The next question took about a second.
