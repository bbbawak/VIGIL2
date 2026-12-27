/** How often is the real player among the pictures shown after a loss? Cuts a checked follow short and asks.
 * node --import tsx scripts/measure-find-again.ts FOLDER   (state.json and uploads/ kept from my-game-browser.mjs)
 * Works on a copy. The follow must have been watched and confirmed first: it is the answer key. */
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getSportState, mutateSport } from "../sport-vigil/store";
import { whoIsIt } from "../sport-vigil/suggestions";
import { boxIou } from "../sport-vigil/tracks";
async function main() {
const from = process.argv[2]!, dir = mkdtempSync(path.join(tmpdir(), "vigil2-find-"));
cpSync(from, dir, { recursive: true, filter: (file) => !file.includes("uploads") && !file.includes("config") });
process.env.SPORT_VIGIL_DATA_FILE = path.join(dir, "state.json");
try {
  const full = structuredClone(getSportState().follows[0]!);
  mutateSport((state) => { for (const row of state.videoSources) if (row.storagePath) row.storagePath = path.join(path.resolve(from), "uploads", path.basename(row.storagePath)); });
  for (const wait of [0.5, 3, 10]) {
    const places: number[] = [], people: number[] = [];
    let unseen = 0;
    for (let cut = full.startSec + 3; cut + wait < full.endSec; cut += 2.5) {
      mutateSport((state) => { const p = full.path.filter((row) => row[0] <= cut); state.follows = [{ ...full, endSec: p.at(-1)![0], path: p }]; });
      const who = await whoIsIt({ matchId: full.matchId, videoSourceId: full.videoSourceId, playerId: full.playerId, fromSec: cut + wait });
      if (!who) continue;
      const truth = full.path.reduce((best, row) => (Math.abs(row[0] - who.tSec) < Math.abs(best[0] - who.tSec) ? row : best));
      const real = [truth[1], truth[2], truth[3], truth[4]] as [number, number, number, number];
      const seen = getSportState().detections.filter((row) => row.tSec === who.tSec);
      people.push(seen.length);
      if (!seen.some((row) => boxIou(row.bbox, real) > 0.4)) { unseen++; continue; }
      places.push(who.people.findIndex((row) => boxIou(row.bbox, real) > 0.4) + 1);
    }
    console.log(JSON.stringify({ secondsAfterLoss: wait, tries: places.length + unseen, notDetected: unseen, first: places.filter((n) => n === 1).length, amongShown: places.filter(Boolean).length, places: places.join(","), peopleOnScreen: Math.round(people.reduce((a, b) => a + b, 0) / people.length) }));
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
}
void main();
