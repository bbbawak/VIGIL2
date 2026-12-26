/** How long one stat tap takes with a full match of sampled boxes stored. Synthetic data, throwaway folder. */
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
const dir = mkdtempSync(path.join(tmpdir(), "vigil2-tap-"));
process.env.SPORT_VIGIL_DATA_FILE = path.join(dir, "state.json");
process.env.SPORT_VIGIL_PRIVATE_PILOT = "enabled";
async function main() {
  const { mutateSport } = await import("../sport-vigil/store");
  const { recordCoachEvent } = await import("../sport-vigil/events");
  const { sportSnapshot } = await import("../sport-vigil/workspace");
  const minutes = Number(process.argv[2] ?? 90), people = Number(process.argv[3] ?? 20);
  mutateSport((state) => {
    state.organizations.push({ id: "o", name: "o", createdAt: "" }); state.teams.push({ id: "t", organizationId: "o", name: "t", createdAt: "" } as never);
    state.matches.push({ id: "m", organizationId: "o", name: "m", teams: [], videoSourceIds: ["v"] } as never);
    state.players.push({ id: "p", displayName: "P" } as never);
    for (let i = 0; i < minutes * 120; i += 1) for (let k = 0; k < people; k += 1)
      state.detections.push({ id: `det:00000000-0000-0000-0000-${i}-${k}`, matchId: "m", videoSourceId: "v", tSec: i / 2, bbox: [0.123456, 0.234567, 0.145678, 0.345678], trackId: `track-${i}-${k}`, role: "UNKNOWN", confidence: 0.812345 } as never);
  });
  const ms = (fn: () => unknown) => { const t = performance.now(); fn(); return Math.round(performance.now() - t); };
  const tap = [1, 2, 3].map((n) => ms(() => { recordCoachEvent({ matchId: "m", type: "TOUCH", fromPlayerId: "p", startSec: n }); sportSnapshot(); }));
  const all = JSON.stringify(sportSnapshot());
  console.log(JSON.stringify({ minutes, savedFileMB: Math.round(statSync(process.env.SPORT_VIGIL_DATA_FILE!).size / 1e6), pageDataMB: Math.round(all.length / 1e6), tapMs: tap }));
}
main().finally(() => rmSync(dir, { recursive: true, force: true }));
