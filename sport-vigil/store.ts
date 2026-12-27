import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { atomicJson, withLocalFileLock } from "./atomic-files";
import { familyPath } from "./family";
import { emptySportState, type SportState } from "./types";

/**
 * Sampled boxes from a full match are tens of megabytes and rarely change, while a stat tap is tiny.
 * Past SPLIT_ROWS they live in their own file, named by the main file, so a tap rewrites only the small part.
 * Sample files are never edited: a change writes a new one, then the main file points to it.
 * Rows in SAMPLED collections must be replaced, never changed in place.
 */
const SAMPLED = ["detections", "ballDetections", "tracks"] as const;
type Sampled = Pick<SportState, (typeof SAMPLED)[number]>;
export const SPLIT_ROWS = 5_000;

type Cache = { file: string; stamp: string; state: SportState; samplesFile?: string };
let cache: Cache | undefined;
let samplesCache: { file: string; rows: Sampled } | undefined;
export function sportDataFile(): string {
  return familyPath("state.json", () => process.env.SPORT_VIGIL_DATA_FILE?.trim() || path.join(process.cwd(), "data", "sport-vigil.json"));
}
function stamp(file: string) { const stat = statSync(file); return `${stat.ino}:${stat.size}:${stat.mtimeMs}`; }
function readSamples(main: string, name: unknown): Sampled {
  if (typeof name !== "string" || !/^[\w.-]+\.samples-[\w-]+\.json$/.test(name)) throw new Error("Sport data is unreadable. Restore a verified backup before continuing.");
  const file = path.join(path.dirname(main), name);
  if (!existsSync(file)) throw new Error("Sample file is missing");
  if (samplesCache?.file !== file) {
    const rows = JSON.parse(readFileSync(file, "utf8")) as Sampled;
    if (!SAMPLED.every((key) => Array.isArray(rows?.[key]))) throw new Error("Invalid sample file");
    samplesCache = { file, rows };
  }
  return samplesCache.rows;
}
function hydrate(force = false, retry = 3): SportState {
  const file = sportDataFile();
  if (!existsSync(file)) { cache = undefined; return emptySportState(); }
  const key = stamp(file);
  if (!force && cache?.file === file && cache.stamp === key) return cache.state;
  // Corrupt or future schema state must never be silently replaced with an empty database.
  let raw: SportState & { samplesFile?: string };
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch { throw new Error("Sport data is unreadable. Restore a verified backup before continuing."); }
  if (!raw || raw.version !== 1) throw new Error("Sport data schema is unsupported.");
  const defaults = emptySportState();
  for (const key of Object.keys(defaults) as (keyof SportState)[]) if (Array.isArray(defaults[key]) && raw[key] !== undefined && !Array.isArray(raw[key])) throw new Error(`Invalid sport data collection: ${key}`);
  const { samplesFile, ...rest } = raw;
  let state: SportState = { ...defaults, ...rest };
  if (samplesFile !== undefined) {
    try { state = { ...state, ...readSamples(file, samplesFile) }; }
    catch {
      // Another process may have replaced both files between the two reads.
      if (retry > 0 && stamp(file) !== key) return hydrate(force, retry - 1);
      throw new Error("Sport data is unreadable. Restore a verified backup before continuing.");
    }
  }
  cache = { file, stamp: key, state, samplesFile };
  return state;
}
export function getSportState(): SportState { return hydrate(); }
export function mutateSport<T>(fn: (state: SportState) => T): T {
  const file = sportDataFile();
  return withLocalFileLock(file, () => {
    const before = hydrate(true);
    const previous = existsSync(file) ? cache?.samplesFile : undefined;
    const small = Object.fromEntries(Object.entries(before).filter(([key]) => !SAMPLED.includes(key as never)));
    const state = { ...structuredClone(small), ...Object.fromEntries(SAMPLED.map((key) => [key, [...before[key]]])) } as SportState;
    const result = fn(state);
    const rows = SAMPLED.reduce((sum, key) => sum + state[key].length, 0);
    let samplesFile: string | undefined;
    if (rows > SPLIT_ROWS) {
      const same = SAMPLED.every((key) => state[key].length === before[key].length && (state[key] as unknown[]).every((row, index) => row === before[key][index]));
      samplesFile = same && previous ? previous : `${path.basename(file, ".json")}.samples-${randomUUID()}.json`;
      const sampled = Object.fromEntries(SAMPLED.map((key) => [key, state[key]])) as Sampled;
      if (samplesFile !== previous) atomicJson(path.join(path.dirname(file), samplesFile), sampled);
      atomicJson(file, { ...state, ...Object.fromEntries(SAMPLED.map((key) => [key, []])), samplesFile });
      samplesCache = { file: path.join(path.dirname(file), samplesFile), rows: sampled };
    } else atomicJson(file, state);
    if (previous && previous !== samplesFile) rmSync(path.join(path.dirname(file), previous), { force: true });
    cache = { file, stamp: stamp(file), state, samplesFile };
    return result;
  });
}
/** Tests only. Never call from production coach paths. */
export function resetSportStoreForTests(next = emptySportState()) {
  const file = sportDataFile();
  withLocalFileLock(file, () => { atomicJson(file, next); cache = undefined; });
}
