# Sport Vigil — soccer evidence contract

Sport Vigil is a **separate sports domain**. It shares VIGIL video/decode/provider infrastructure. It does **not** share VIGIL's property-security ontology, FIND query language, TRACE continuity, or investigator identity model.

## Authority

| Signal | May become |
| --- | --- |
| YOLO / CV box | `DETECTION` |
| ByteTrack / tracker id | `TRACK` |
| Jersey OCR vote | identity **evidence** |
| Kit color (multi-frame) | team **hypothesis** |
| ReID embedding | appearance **similarity** |
| Marengo Entity Search | appearance **candidate window** |
| Gemini clip review | structured **observation** |
| OpenAI analyst | question plan + prose over the ledger |
| Coach link | investigation-scoped **player hypothesis** |

`DETECTION ≠ TRACK ≠ PLAYER`. `MARENGO RESULT ≠ EVENT`. `GEMINI RESULT ≠ EVENT`. `OPENAI STATEMENT ≠ STATISTIC`. `NEAREST PLAYER ≠ POSSESSION`. `REPLAY ≠ NEW EVENT`. `UNKNOWN ≠ FAILURE`.

## Four-state evidence

Every constraint uses `AGREES | DISAGREES | UNKNOWN | NOT_COMPARABLE`.

Missing is not false. `UNKNOWN` is not `AGREES`.

## Result states

`SUPPORTED | PARTIAL | UNKNOWN | REJECTED`

Never promote uncertain identity to a named player. Wrong-player identity is a severe error. Prefer `UNKNOWN_PLAYER`.

## Statistics

A number exists only if the event ledger contains supporting rows. Distance, speed, heatmaps, and field-zone claims require usable pitch calibration. Do not invent counts, meters, or coaching psychology.

## VIGIL reuse (import only through adapters)

Allowed: video upload listing, YOLO worker, Twelve Labs Marengo (including Entity Search), Gemini vision client, OpenAI orchestration, ReID cosine as similarity, decode/seek, security gateway for any new tools.

Forbidden: FIND phrase parsers, FIND result promotion, TRACE-as-route, Person IDs, writing `data/vigil.json`, weakening `VIGIL_FIND_STATUS` / `VIGIL_RELEASE_STATUS`.
