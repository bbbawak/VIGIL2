import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { atomicJson, withLocalFileLock } from "./atomic-files";
import { emptySportState, type SportState } from "./types";

type Cache = { file: string; stamp: string; state: SportState };
let cache: Cache | undefined;
export function sportDataFile(): string {
  return process.env.SPORT_VIGIL_DATA_FILE?.trim() || path.join(process.cwd(), "data", "sport-vigil.json");
}
function stamp(file: string) { const stat = statSync(file); return `${stat.ino}:${stat.size}:${stat.mtimeMs}`; }
function hydrate(force = false): SportState {
  const file = sportDataFile();
  if (!existsSync(file)) { cache = undefined; return emptySportState(); }
  const key = stamp(file);
  if (!force && cache?.file === file && cache.stamp === key) return cache.state;
  // Corrupt or future schema state must never be silently replaced with an empty database.
  let raw: SportState;
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch { throw new Error("Sport data is unreadable. Restore a verified backup before continuing."); }
  if (!raw || raw.version !== 1) throw new Error("Sport data schema is unsupported.");
  const defaults = emptySportState();
  for (const key of Object.keys(defaults) as (keyof SportState)[]) if (Array.isArray(defaults[key]) && raw[key] !== undefined && !Array.isArray(raw[key])) throw new Error(`Invalid sport data collection: ${key}`);
  const state = { ...defaults, ...raw };
  cache = { file, stamp: key, state };
  return state;
}
export function getSportState(): SportState { return hydrate(); }
export function mutateSport<T>(fn: (state: SportState) => T): T {
  const file = sportDataFile();
  return withLocalFileLock(file, () => {
    const state = structuredClone(hydrate(true));
    const result = fn(state);
    atomicJson(file, state);
    cache = { file, stamp: stamp(file), state };
    return result;
  });
}
/** Tests only. Never call from production coach paths. */
export function resetSportStoreForTests(next = emptySportState()) {
  const file = sportDataFile();
  withLocalFileLock(file, () => { atomicJson(file, next); cache = undefined; });
}
