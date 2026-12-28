import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assign, linkPeople } from "./link-people";
import type { FrameDetection } from "./tracks";

const H = 0.06, W = 0.018;
const at = (frame: number, x: number, y: number, step = 0.5): FrameDetection => ({
  frameIndex: frame, tSec: frame * step, bbox: [x - W / 2, y - H, x + W / 2, y], confidence: 0.9, className: "person", role: "PLAYER",
});
/** Eight players spread over the pitch, at different places and never in rows. */
const crowd: [number, number][] = [[0.12, 0.3], [0.25, 0.62], [0.36, 0.41], [0.48, 0.77], [0.55, 0.33], [0.67, 0.58], [0.79, 0.45], [0.9, 0.71]];
const scene = (frames: number, place: (p: [number, number], f: number, i: number) => [number, number]) =>
  Array.from({ length: frames }, (_, f) => crowd.map((p, i) => ({ i, row: at(f, ...place(p, f, i)) }))).flat();
const tracksOf = (made: { i: number; row: FrameDetection }[], options = {}) => {
  const { labeled } = linkPeople(made.map((m) => m.row), options);
  const by = new Map<number, Set<string>>();
  labeled.forEach((l, k) => by.set(made[k]!.i, (by.get(made[k]!.i) ?? new Set()).add(l.trackId)));
  return { labeled, by };
};

describe("following people from picture to picture", () => {
  it("keeps everybody through a fast pan that leaves no box overlapping", () => {
    const { by } = tracksOf(scene(6, ([x, y], f) => [x - f * 0.05, y + f * 0.004]));
    for (const ids of by.values()) assert.equal(ids.size, 1);
    assert.equal(new Set([...by.values()].flatMap((s) => [...s])).size, crowd.length);
  });
  it("keeps everybody while the camera zooms", () => {
    const { by } = tracksOf(scene(5, ([x, y], f) => [0.5 + (x - 0.5) * 1.06 ** f, 0.5 + (y - 0.5) * 1.06 ** f]));
    for (const ids of by.values()) assert.equal(ids.size, 1);
  });
  it("carries nobody over a camera cut", () => {
    const other: [number, number][] = [[0.2, 0.8], [0.31, 0.35], [0.44, 0.6], [0.52, 0.5], [0.6, 0.9], [0.71, 0.3], [0.84, 0.66], [0.95, 0.4]];
    const rows = [0, 1, 2, 3].flatMap((f) => (f < 2 ? crowd : other).map(([x, y]) => at(f, x, y)));
    const { labeled } = linkPeople(rows);
    const early = new Set(labeled.filter((l) => l.frameIndex < 2).map((l) => l.trackId));
    assert.ok(labeled.filter((l) => l.frameIndex >= 2).every((l) => !early.has(l.trackId)));
  });
  it("carries nobody over a cut it was told about, even between alike scenes", () => {
    const { labeled } = tracksOf(scene(4, (p) => p), { cuts: new Set([2]) });
    const early = new Set(labeled.filter((l) => l.frameIndex < 2).map((l) => l.trackId));
    assert.ok(labeled.filter((l) => l.frameIndex >= 2).every((l) => !early.has(l.trackId)));
    assert.equal(new Set(labeled.map((l) => l.trackId)).size, crowd.length * 2);
  });
  it("breaks the track instead of choosing when two people are equally likely", () => {
    const made = scene(3, (p) => p).filter((m) => !(m.i === 0 && m.row.frameIndex > 0));
    // The first player vanishes and two people appear, one on each side of the old place.
    made.push({ i: 90, row: at(1, 0.12 - 0.014, 0.3) }, { i: 91, row: at(1, 0.12 + 0.014, 0.3) });
    const { labeled, by } = tracksOf(made);
    const before = [...by.get(0)!][0];
    assert.ok(![...by.get(90)!, ...by.get(91)!].includes(before!));
    assert.ok(labeled.some((l) => l.frameIndex === 1 && l.association === "AMBIGUOUS"));
  });
  it("lets a clearly different shirt settle a close call, and never rule somebody out", () => {
    const blue = [80, 130, 80] as [number, number, number], white = [220, 128, 128] as [number, number, number];
    const made = scene(2, (p) => p).filter((m) => !(m.i === 0 && m.row.frameIndex > 0));
    made.push({ i: 90, row: at(1, 0.12 - 0.013, 0.3) }, { i: 91, row: at(1, 0.12 + 0.014, 0.3) });
    const shirts = made.map((m) => (m.i === 0 || m.i === 91 ? blue : m.i === 90 ? white : undefined));
    const { by } = tracksOf(made, { shirts });
    assert.deepEqual([...by.get(91)!], [...by.get(0)!]);
    const alone = scene(2, (p) => p), changed = alone.map((m) => (m.row.frameIndex ? white : blue));
    for (const ids of tracksOf(alone, { shirts: changed }).by.values()) assert.equal(ids.size, 1);
  });
  it("finds a player again after a short time hidden, and not after a long one", () => {
    const hidden = (missing: number) => tracksOf(scene(missing + 4, (p) => p).filter((m) => !(m.i === 2 && m.row.frameIndex >= 2 && m.row.frameIndex < 2 + missing))).by.get(2)!.size;
    assert.equal(hidden(1), 1);
    assert.equal(hidden(6), 2);
  });
  it("needs real overlap when too few people show how the camera moved", () => {
    const pair = (dx: number) => linkPeople([at(0, 0.3, 0.5), at(0, 0.7, 0.5), at(1, 0.3 + dx, 0.5), at(1, 0.7 + dx, 0.5)]).labeled.map((l) => l.trackId);
    const near = pair(0.004), far = pair(0.05);
    assert.equal(near[0], near[2]); assert.equal(near[1], near[3]);
    assert.equal(new Set(far).size, 4);
  });
  it("does not depend on the order the detector lists people in", () => {
    const made = scene(4, ([x, y], f, i) => [x - f * 0.03 + (i % 2) * f * 0.01, y]);
    const groups = (rows: typeof made) => { const { labeled } = tracksOf(rows); const g = new Map<string, string[]>(); labeled.forEach((l, k) => g.set(l.trackId, [...(g.get(l.trackId) ?? []), `${rows[k]!.i}@${l.frameIndex}`])); return [...g.values()].map((v) => v.sort().join()).sort(); };
    assert.deepEqual(groups(made), groups([...made].reverse()));
  });
  it("handles nothing and a single picture", () => {
    assert.deepEqual(linkPeople([]).labeled, []);
    assert.equal(linkPeople(crowd.map(([x, y]) => at(0, x, y))).fragmentCount, 0);
  });
  it("pairs everybody at the lowest total cost, leaving out the impossible", () => {
    assert.deepEqual(assign([[0.1, 0.2], [0.15, 0.9]], 1), [1, 0]);
    assert.deepEqual(assign([[Infinity, 0.2], [Infinity, 0.1]], 1), [-1, 1]);
    assert.deepEqual(assign([[], []], 1), [-1, -1]);
  });
});
