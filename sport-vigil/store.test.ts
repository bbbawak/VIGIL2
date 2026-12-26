import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { getSportState, mutateSport, resetSportStoreForTests, SPLIT_ROWS } from "./store";

let dir = "", file = "";
const boxes = (n: number, tag = "a") => Array.from({ length: n }, (_, i) => ({ id: `${tag}${i}`, matchId: "m", videoSourceId: "v", tSec: i })) as never[];
const samples = () => readdirSync(dir).filter((name) => name.includes(".samples-"));
/** Forget what this process remembers, as a restart would. */
const restart = () => { const kept = process.env.SPORT_VIGIL_DATA_FILE; process.env.SPORT_VIGIL_DATA_FILE = path.join(dir, "other.json"); resetSportStoreForTests(); process.env.SPORT_VIGIL_DATA_FILE = kept; };

describe("saved data for long matches", () => {
  beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), "sport-vigil-store-")); file = path.join(dir, "sport-vigil.json"); process.env.SPORT_VIGIL_DATA_FILE = file; });
  afterEach(() => { delete process.env.SPORT_VIGIL_DATA_FILE; rmSync(dir, { recursive: true, force: true }); });

  it("keeps short matches in one file", () => {
    mutateSport((state) => { state.detections = boxes(10); });
    assert.deepEqual(samples(), []);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).detections.length, 10);
  });
  it("splits long matches, leaves samples alone on a tap, and reads everything back", () => {
    mutateSport((state) => { state.detections = boxes(SPLIT_ROWS + 1); });
    const [first] = samples();
    mutateSport((state) => { state.players.push({ id: "p" } as never); });
    assert.deepEqual(samples(), [first]);
    assert.ok(readFileSync(file).length < 5_000);
    restart();
    assert.deepEqual([getSportState().detections.length, getSportState().players.length, "samplesFile" in getSportState()], [SPLIT_ROWS + 1, 1, false]);
    mutateSport((state) => { state.detections = boxes(SPLIT_ROWS + 1, "b"); });
    assert.equal(samples().length, 1);
    assert.notEqual(samples()[0], first);
    restart();
    assert.equal(getSportState().detections[0].id, "b0");
    mutateSport((state) => { state.detections = boxes(3); });
    assert.deepEqual(samples(), []);
    restart();
    assert.equal(getSportState().detections.length, 3);
  });
  it("changes nothing when an action fails", () => {
    mutateSport((state) => { state.detections = boxes(SPLIT_ROWS + 1); });
    assert.throws(() => mutateSport((state) => { state.detections.pop(); state.players.push({ id: "x" } as never); throw new Error("no"); }));
    assert.deepEqual([getSportState().detections.length, getSportState().players.length], [SPLIT_ROWS + 1, 0]);
  });
  it("refuses to open a match whose samples are missing or point elsewhere, and does not overwrite it", () => {
    mutateSport((state) => { state.detections = boxes(SPLIT_ROWS + 1); });
    rmSync(path.join(dir, samples()[0]));
    restart();
    const saved = readFileSync(file, "utf8");
    assert.throws(() => getSportState(), /unreadable/);
    assert.throws(() => mutateSport(() => undefined), /unreadable/);
    assert.equal(readFileSync(file, "utf8"), saved);
    writeFileSync(file, JSON.stringify({ version: 1, samplesFile: "../x.samples-1.json" }));
    assert.throws(() => getSportState(), /unreadable/);
  });
});
