import { boxIou, type AssociatedDetection, type FrameDetection } from "./tracks";

/** How one picture's coordinates map onto the next: zoom, then slide. Units are picture heights. */
export type CameraStep = { zoom: number; dx: number; dy: number; support: number };
type Person = { x: number; y: number; h: number };
const STILL: CameraStep = { zoom: 1, dx: 0, dy: 0, support: 0 };

const ASPECT = 16 / 9;
/** Fewer people than this cannot show how the camera moved. */
const CROWD = 4;
/** Share of people who must agree on one camera movement. Two unrelated scenes agree less than this. */
const SAME_SCENE = 0.75;
/** In body heights: the farthest followed pixels may end from the person they belong to. */
const WATCHED = 0.45;
/** A person stands clear when somebody else's box covers less of theirs than this. */
const CLEAR = 0.15;
/** Pictures farther apart than this are not compared. */
const MAX_STEP_SEC = 0.75;
/** The feet, because they stay on the ground when a box is cut short or someone raises an arm. */
function person(box: FrameDetection["bbox"], aspect: number): Person {
  return { x: ((box[0] + box[2]) / 2) * aspect, y: box[3], h: Math.max(0.005, box[3] - box[1]) };
}
const move = (step: CameraStep, p: { x: number; y: number }) => ({ x: p.x * step.zoom + step.dx, y: p.y * step.zoom + step.dy });

/**
 * Pan and zoom, read from the people themselves: most of them share one movement
 * when the camera moves. Returns null when too few agree, for instance at a cut.
 */
export function cameraFromPeople(before: Person[], after: Person[], guess: CameraStep = STILL): CameraStep | null {
  if (before.length < CROWD || after.length < CROWD) return null;
  const height = median([...before, ...after].map((p) => p.h));
  const reach = height * 1.1;
  const agreement = (step: CameraStep) => {
    let sum = 0;
    for (const p of before) {
      const q = move(step, p);
      let best = Infinity;
      for (const a of after) best = Math.min(best, Math.hypot(a.x - q.x, a.y - q.y));
      sum += Math.exp(-((best / reach) ** 2));
    }
    return sum - 0.12 * (Math.hypot(step.dx - guess.dx, step.dy - guess.dy) / height);
  };
  let best = guess, bestScore = agreement(guess);
  for (const p of before) for (const a of after) {
    if (a.h / p.h > 1.4 || p.h / a.h > 1.4) continue;
    const step = { zoom: guess.zoom, dx: a.x - p.x * guess.zoom, dy: a.y - p.y * guess.zoom, support: 0 };
    if (Math.hypot(step.dx, step.dy) > 0.5) continue;
    const score = agreement(step);
    if (score > bestScore) { best = step; bestScore = score; }
  }
  for (let round = 0; round < 6; round += 1) {
    const pairs: { p: Person; a: Person; w: number }[] = [];
    for (const p of before) {
      const q = move(best, p);
      let near: Person | undefined, d = Infinity;
      for (const a of after) { const e = Math.hypot(a.x - q.x, a.y - q.y); if (e < d) { d = e; near = a; } }
      if (near && d < reach * 2) pairs.push({ p, a: near, w: Math.exp(-((d / reach) ** 2)) });
    }
    const total = pairs.reduce((s, r) => s + r.w, 0);
    if (pairs.length < 4 || total < 2) return null;
    const mean = (f: (r: (typeof pairs)[number]) => number) => pairs.reduce((s, r) => s + r.w * f(r), 0) / total;
    const px = mean((r) => r.p.x), py = mean((r) => r.p.y), ax = mean((r) => r.a.x), ay = mean((r) => r.a.y);
    const spread = mean((r) => (r.p.x - px) ** 2 + (r.p.y - py) ** 2);
    const shared = mean((r) => (r.p.x - px) * (r.a.x - ax) + (r.p.y - py) * (r.a.y - ay));
    const zoom = Math.min(1.25, Math.max(0.8, (shared + 0.002) / (spread + 0.002)));
    best = { zoom, dx: ax - px * zoom, dy: ay - py * zoom, support: total / Math.min(before.length, after.length) };
  }
  return best;
}

/** Movement across the picture, as shares of its width and height. */
export type Move = { to?: readonly [number, number] | null; from?: readonly [number, number] | null };

export type LinkOptions = {
  /** Longest time a player may be unseen and still keep their track. */
  maxGapSec?: number;
  /** Share of people who must agree on the camera's movement for the scene to be the same one. */
  sameScene?: number;
  /** How much better the chosen pairing must be than swapping two people. */
  margin?: number;
  /** Farthest acceptable miss between where a player was expected and seen, in body heights at half a second. */
  reach?: number;
  aspect?: number;
  /** A known camera cut between the previous picture and this one: nobody is carried over. */
  cuts?: ReadonlySet<number>;
  /** Measured camera steps, by picture. Without one it is worked out from the people. */
  camera?: ReadonlyMap<number, CameraStep>;
  /** Shirt colour of each row, in the same order (Lab, 0-255). Used only to tell two nearby people apart. */
  shirts?: readonly (readonly [number, number, number] | null | undefined)[];
  /** How much a clearly different shirt counts against a pairing. */
  shirtWeight?: number;
  /** Where each person's own pixels were seen to go by the next picture, and come from since the last. Same order as the rows. */
  moves?: readonly (Move | undefined)[];
  /** Keep only what linking forwards and linking backwards in time agree on. */
  bothWays?: boolean;
};

type Track = { id: string; x: number; y: number; h: number; vx: number; vy: number; tSec: number; seen: number; role: string; row: number; frame: number; hidden: number; box: FrameDetection["bbox"]; shirt?: number[] };

type Linked = { labeled: AssociatedDetection[]; ambiguousCount: number; fragmentCount: number };

/**
 * Follow boxes from picture to picture. The camera's own movement is taken out first,
 * then everybody is paired at once. A track is a run of boxes, not a named player, and
 * a close call between two people ends both tracks: a break is honest, a swap is not.
 */
function linkOnce(rows: FrameDetection[], options: LinkOptions): Linked {
  const { maxGapSec = 1.6, margin = 0.03, reach = 1.3, aspect = ASPECT, sameScene = SAME_SCENE, shirts, shirtWeight = 0.15, moves } = options;
  const frames = new Map<number, number[]>();
  rows.forEach((row, i) => { const list = frames.get(row.frameIndex) ?? []; list.push(i); frames.set(row.frameIndex, list); });
  const labeled: AssociatedDetection[] = new Array(rows.length);
  let tracks: Track[] = [], next = 1, ambiguousCount = 0, fragmentCount = 0;
  let previous: Person[] = [], lastSec = 0, lastStep: CameraStep | undefined, first = true, lastFrame = -1;
  for (const frameIndex of [...frames.keys()].sort((a, b) => a - b)) {
    const index = frames.get(frameIndex)!;
    const people = index.map((i) => person(rows[i]!.bbox, aspect));
    const tSec = rows[index[0]!]!.tSec, dt = Math.max(0.01, tSec - lastSec);
    // A close-up shows too few people to read the camera from; there, boxes must simply overlap.
    const few = !options.camera && Math.min(previous.length, people.length) < CROWD;
    if (!first) {
      const found = options.camera?.get(frameIndex) ?? (few ? STILL : cameraFromPeople(previous, people, lastStep));
      const step = found && (few || found.support >= sameScene || stillWatching(rows, moves, frames.get(lastFrame), index, aspect)) && !options.cuts?.has(frameIndex) && dt <= MAX_STEP_SEC ? found : null;
      if (!step) tracks = [];
      else for (const t of tracks) {
        const at = move(step, t);
        t.x = at.x; t.y = at.y; t.h *= step.zoom; t.vx *= step.zoom; t.vy *= step.zoom;
      }
      lastStep = step ? { ...step, dx: step.dx * 0.7, dy: step.dy * 0.7, zoom: 1 } : undefined;
    }
    tracks = tracks.filter((t) => tSec - t.tSec <= maxGapSec);
    const covered = index.map((i) => (moves ? cover(rows[i]!.bbox, index.filter((k) => k !== i).map((k) => rows[k]!.bbox)) : 0));
    const none = 1 + shirtWeight; // the price of leaving somebody unpaired
    const cost = tracks.map((t) => people.map((p, j) => {
      const row = rows[index[j]!]!;
      if (few) { const same = boxIou(t.box, row.bbox); return same >= 0.3 && row.role === t.role && tSec - t.tSec <= MAX_STEP_SEC ? 1 - same : Infinity; }
      if (row.role !== t.role || p.h / t.h > 1.6 || t.h / p.h > 1.6) return Infinity;
      const gap = tSec - t.tSec, carry = t.seen > 1 ? Math.min(gap, 0.75) * 0.75 : 0;
      const away = Math.hypot(p.x - t.x - t.vx * carry, p.y - t.y - t.vy * carry) / t.h;
      const allowed = reach * (0.45 + 1.1 * Math.min(gap, 1)) * (t.seen > 1 ? 1 : 1.25);
      let miss = (away / allowed) ** 2;
      const watched = moves && t.frame === lastFrame ? watchedMiss(t.box, moves[t.row]?.to, row.bbox, moves[index[j]!]?.from, aspect) : undefined;
      // Pixels jump to whoever walks in front, so they decide alone only for somebody standing clear.
      if (watched !== undefined) { const clear = 1 - Math.max(t.hidden, covered[j]!); miss = clear > 1 - CLEAR ? watched : (watched + miss) / 2; }
      // A shirt may choose between two people but never rule somebody out: one small, shaded picture is a poor witness.
      return miss < 1 ? miss + shirtWeight * shirtDifference(t.shirt, shirts?.[index[j]!]) : Infinity;
    }));
    // Two people standing clear whose pixels lead to each other, and to nobody else, are settled first.
    if (moves) for (const [i, j] of certain(tracks.map((t) => (t.frame === lastFrame && t.hidden < CLEAR ? { box: t.box, to: moves[t.row]?.to } : undefined)), index.map((i, j) => (covered[j]! < CLEAR ? { box: rows[i]!.bbox, from: moves[i]?.from } : undefined)), aspect)) {
      if (!Number.isFinite(cost[i]![j]!)) continue;
      cost.forEach((line, k) => { if (k !== i) line[j] = Infinity; });
      cost[i] = cost[i]!.map((c, k) => (k === j ? 0 : Infinity));
    }
    const pick = assign(cost, none);
    const unsure = closeCalls(cost, pick, few ? 0.15 : margin, none);
    const kept: Track[] = [], taken = new Map<number, number>();
    pick.forEach((j, i) => { if (j >= 0) taken.set(j, i); });
    people.forEach((p, j) => {
      const row = rows[index[j]!]!, i = taken.get(j);
      const doubtful = unsure.people.has(j);
      if (i !== undefined && !doubtful) {
        const t = tracks[i]!, gap = Math.max(0.01, tSec - t.tSec), keep = t.seen > 1 ? 0.4 : 0;
        const limit = 5 * p.h; // faster than anybody runs, in body heights a second
        t.vx = clamp(keep * t.vx + (1 - keep) * (p.x - t.x) / gap, limit); t.vy = clamp(keep * t.vy + (1 - keep) * (p.y - t.y) / gap, limit);
        t.x = p.x; t.y = p.y; t.h = p.h; t.tSec = tSec; t.seen += 1; t.box = row.bbox; t.row = index[j]!; t.frame = frameIndex; t.hidden = covered[j]!; t.shirt = blend(t.shirt, shirts?.[index[j]!]);
        kept.push(t);
        labeled[index[j]!] = { ...row, trackId: t.id, association: "CONTINUED" };
        return;
      }
      const id = `sport-track-${next++}`;
      if (doubtful) ambiguousCount += 1;
      if (doubtful || !first) fragmentCount += 1;
      kept.push({ id, x: p.x, y: p.y, h: p.h, vx: 0, vy: 0, tSec, seen: 1, role: row.role, row: index[j]!, frame: frameIndex, hidden: covered[j]!, box: row.bbox, shirt: blend(undefined, shirts?.[index[j]!]) });
      labeled[index[j]!] = { ...row, trackId: id, association: doubtful ? "AMBIGUOUS" : "NEW_FRAGMENT" };
    });
    // Somebody not seen for a moment may come back, unless their place was in doubt.
    tracks.forEach((t, i) => { if (pick[i]! < 0 && !unsure.tracks.has(i)) kept.push(t); });
    tracks = kept; previous = people; lastSec = tSec; lastFrame = frameIndex; first = false;
  }
  return { labeled, ambiguousCount, fragmentCount };
}

/**
 * Follow boxes through a video that has already been read to the end. Working
 * backwards as well gives a second opinion on every join; where the two differ,
 * the track is broken there instead of guessing.
 */
export function linkPeople(rows: FrameDetection[], options: LinkOptions = {}): Linked {
  const forward = linkOnce(rows, options);
  if (options.bothWays === false || rows.length === 0) return forward;
  const last = rows.reduce((m, r) => Math.max(m, r.frameIndex), 0), end = rows.reduce((m, r) => Math.max(m, r.tSec), 0);
  const turned = rows.map((row) => ({ ...row, frameIndex: last - row.frameIndex, tSec: end - row.tSec }));
  const backward = linkOnce(turned, {
    ...options,
    moves: options.moves?.map((m) => m && { to: m.from, from: m.to }),
    cuts: options.cuts && new Set([...options.cuts].map((f) => last - f + 1)),
    camera: options.camera && new Map([...options.camera].map(([f, s]) => [last - f + 1, { zoom: 1 / s.zoom, dx: -s.dx / s.zoom, dy: -s.dy / s.zoom, support: s.support }])),
  });
  const before = (labels: AssociatedDetection[], order: number[]) => {
    const seen = new Map<string, number>(), out = new Array<number>(rows.length).fill(-1);
    for (const i of order) { const id = labels[i]!.trackId; out[i] = seen.get(id) ?? -1; seen.set(id, i); }
    return out;
  };
  const order = rows.map((_, i) => i).sort((a, b) => rows[a]!.frameIndex - rows[b]!.frameIndex || a - b);
  const ahead = before(forward.labeled, order), behind = before(backward.labeled, order);
  let next = 1, ambiguousCount = 0, fragmentCount = 0;
  const firstFrame = rows[order[0]!]!.frameIndex, labeled: AssociatedDetection[] = new Array(rows.length);
  for (const i of order) {
    const from = ahead[i]!, agreed = from >= 0 && from === behind[i];
    const doubtful = !agreed && (from >= 0 || behind[i]! >= 0 || forward.labeled[i]!.association === "AMBIGUOUS");
    if (doubtful) ambiguousCount += 1;
    if (!agreed && (doubtful || rows[i]!.frameIndex !== firstFrame)) fragmentCount += 1;
    labeled[i] = { ...rows[i]!, trackId: agreed ? labeled[from]!.trackId : `sport-track-${next++}`, association: agreed ? "CONTINUED" : doubtful ? "AMBIGUOUS" : "NEW_FRAGMENT" };
  }
  return { labeled, ambiguousCount, fragmentCount };
}

type Shirt = readonly number[] | null | undefined;
/** 0 for the same shirt, 1 for a clearly different one. Brightness counts less: a shadow changes it. */
export function shirtDifference(a: Shirt, b: Shirt) {
  if (!a || !b) return 0;
  return Math.min(1, (((a[0]! - b[0]!) * 0.6) ** 2 + (a[1]! - b[1]!) ** 2 + (a[2]! - b[2]!) ** 2) / 900);
}
function blend(old: number[] | undefined, seen: Shirt) { return !seen ? old : !old ? [...seen] : old.map((v, i) => v * 0.75 + seen[i]! * 0.25); }

/** How the camera moved into each picture, or null where the scene changed. */
export function cameraSteps(rows: Pick<FrameDetection, "frameIndex" | "tSec" | "bbox">[], aspect = ASPECT): Map<number, CameraStep | null> {
  const frames = new Map<number, { tSec: number; people: Person[] }>();
  for (const row of rows) {
    const at = frames.get(row.frameIndex) ?? { tSec: row.tSec, people: [] };
    at.people.push(person(row.bbox, aspect)); frames.set(row.frameIndex, at);
  }
  const out = new Map<number, CameraStep | null>();
  let before: { tSec: number; people: Person[] } | undefined, last: CameraStep | undefined;
  for (const [frame, now] of [...frames].sort((a, b) => a[0] - b[0])) {
    const step = before && now.tSec - before.tSec <= MAX_STEP_SEC ? cameraFromPeople(before.people, now.people, last) : null;
    const known = step && step.support >= SAME_SCENE ? step : null;
    out.set(frame, known);
    last = known ? { ...known, dx: known.dx * 0.7, dy: known.dy * 0.7, zoom: 1 } : undefined;
    before = now;
  }
  return out;
}

/** Largest share of a box that somebody else's box covers. */
function cover(box: FrameDetection["bbox"], others: FrameDetection["bbox"][]) {
  const area = Math.max(1e-9, (box[2] - box[0]) * (box[3] - box[1]));
  return others.reduce((most, o) => Math.max(most, (Math.max(0, Math.min(box[2], o[2]) - Math.max(box[0], o[0])) * Math.max(0, Math.min(box[3], o[3]) - Math.max(box[1], o[1]))) / area), 0);
}
/** How far apart, 0 to 1 and over, the followed pixels say two boxes are. Undefined when neither could be followed. */
function watchedMiss(a: FrameDetection["bbox"], to: Move["to"], b: FrameDetection["bbox"], from: Move["from"], aspect: number) {
  if (!to && !from) return undefined;
  const h = (a[3] - a[1] + b[3] - b[1]) / 2, dx = (b[0] + b[2] - a[0] - a[2]) / 2, dy = (b[1] + b[3] - a[1] - a[3]) / 2;
  const off = (m: readonly [number, number], sign: number) => Math.hypot((dx - sign * m[0]) * aspect, dy - sign * m[1]) / h;
  const misses = [...(to ? [off(to, 1)] : []), ...(from ? [off(from, -1)] : [])];
  return (misses.reduce((sum, m) => sum + m, 0) / misses.length / WATCHED) ** 2;
}
function certain(before: ({ box: FrameDetection["bbox"]; to: Move["to"] } | undefined)[], now: ({ box: FrameDetection["bbox"]; from: Move["from"] } | undefined)[], aspect: number) {
  const near = (from: FrameDetection["bbox"], m: readonly [number, number], list: ({ box: FrameDetection["bbox"] } | undefined)[]) => {
    const all = list.flatMap((o, k) => (o ? [{ k, d: Math.hypot(((o.box[0] + o.box[2] - from[0] - from[2]) / 2 - m[0]) * aspect, (o.box[1] + o.box[3] - from[1] - from[3]) / 2 - m[1]) / (from[3] - from[1]) }] : [])).sort((a, b) => a.d - b.d);
    return all[0] && all[0].d < 0.25 && (!all[1] || all[1].d > 0.5) ? all[0].k : -1;
  };
  const out: [number, number][] = [];
  before.forEach((a, i) => {
    if (!a?.to) return;
    const j = near(a.box, a.to, now), b = j >= 0 ? now[j] : undefined;
    if (b?.from && near(b.box, b.from, before) === i) out.push([i, j]);
  });
  return out;
}
/** Most people were followed to somebody in this picture: it is the same scene, whatever the camera did. */
function stillWatching(rows: FrameDetection[], moves: LinkOptions["moves"], before: number[] | undefined, now: number[], aspect: number) {
  if (!moves || !before || before.length < CROWD) return false;
  const met = before.filter((i) => now.some((j) => moves[i]?.to && moves[j]?.from && watchedMiss(rows[i]!.bbox, moves[i]!.to, rows[j]!.bbox, moves[j]!.from, aspect)! < 0.5));
  return met.length >= before.length / 2;
}

/** Everybody whose pairing is barely better than the next possibility. */
function closeCalls(cost: number[][], pick: number[], margin: number, none: number) {
  const tracks = new Set<number>(), people = new Set<number>();
  const doubt = (i: number, j: number) => { if (i >= 0) tracks.add(i); if (j >= 0) people.add(j); };
  const owner = new Map<number, number>(); pick.forEach((j, i) => { if (j >= 0) owner.set(j, i); });
  cost.forEach((row, i) => {
    const mine = pick[i]!, now = mine >= 0 ? row[mine]! : none;
    row.forEach((c, j) => {
      if (j === mine || !Number.isFinite(c)) return;
      const other = owner.get(j);
      if (other === undefined) { if (c - now < margin) { doubt(i, mine); doubt(-1, j); } return; }
      const theirs = cost[other]![j]!;
      // Swap the two, or let this one take the place and leave the other without.
      const back = mine >= 0 ? Math.min(cost[other]![mine]!, none + 0.25) : none;
      if (c + back - now - theirs < margin) { doubt(i, mine); doubt(other, j); }
    });
  });
  return { tracks, people };
}

/** Cheapest complete pairing (Hungarian method); -1 leaves a track unpaired at the price `none`. */
export function assign(cost: number[][], none: number): number[] {
  const n = cost.length, real = cost[0]?.length ?? 0;
  if (!n || !real) return new Array(n).fill(-1);
  const m = real + n, big = 1e6;
  const at = (i: number, j: number) => (j < real ? Math.min(cost[i]![j]!, big) : none);
  const u = new Array(n + 1).fill(0), v = new Array(m + 1).fill(0), match = new Array(m + 1).fill(0), way = new Array(m + 1).fill(0);
  for (let i = 1; i <= n; i += 1) {
    match[0] = i; let j0 = 0;
    const least = new Array(m + 1).fill(Infinity), used = new Array(m + 1).fill(false);
    do {
      used[j0] = true; const i0 = match[j0]; let delta = Infinity, j1 = 0;
      for (let j = 1; j <= m; j += 1) if (!used[j]) {
        const c = at(i0 - 1, j - 1) - u[i0] - v[j];
        if (c < least[j]) { least[j] = c; way[j] = j0; }
        if (least[j] < delta) { delta = least[j]; j1 = j; }
      }
      for (let j = 0; j <= m; j += 1) if (used[j]) { u[match[j]] += delta; v[j] -= delta; } else least[j] -= delta;
      j0 = j1;
    } while (match[j0] !== 0);
    do { const j1 = way[j0]; match[j0] = match[j1]; j0 = j1; } while (j0);
  }
  const out = new Array(n).fill(-1);
  for (let j = 1; j <= real; j += 1) if (match[j] && cost[match[j] - 1]![j - 1]! < big) out[match[j] - 1] = j - 1;
  return out;
}

const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));
function median(values: number[]) { const s = [...values].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; }
