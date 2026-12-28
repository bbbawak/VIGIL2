"""Which short tracks are probably the same person, over a whole recording. Numbers only; no video and no names.

Uses how people look, where they stand in their team's shape, and where they were last seen. Shirt numbers and faces
are never read. The answer is a suggestion: a person decides who anybody is.
"""
import json
from pathlib import Path
import numpy as np

JOIN_ABOVE = 0.0    # both chosen on two development matches, before the other five were scored
BEAT_RIVALS = 2.0   # how clearly a join must beat every other person seen at the same time
SURE = 3.0          # the same, for adding to somebody a parent picked
WINDOW = 480        # samples joined without asking: four minutes, the longest stretch this was ever measured on
LEAST = 2           # somebody seen once is not worth a question
FAR = 480


def unit(v): return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


class Joiner:
    """A small trained network that scores whether two groups are one person."""
    def __init__(self, file=Path(__file__).with_name("player-joiner.json")):
        d = json.loads(Path(file).read_text())
        self.mean, self.sd, self.low, self.high = (np.array(d[k]) for k in ("mean", "sd", "low", "high"))
        self.nets = [[np.array(w) for w in net] for net in d["nets"]]

    def __call__(self, x):
        x = (np.clip(prepare(x), self.low, self.high) - self.mean) / self.sd; total = 0
        for a, b, c, d, e, f in self.nets: total = total + (np.maximum(np.maximum(x @ a.T + b, 0) @ c.T + d, 0) @ e.T + f)[:, 0]
        return total / len(self.nets)


def prepare(x):
    look, dx, dy, d, gap, dist, speed, gap2, dist2, kit, low, high, n1, n2 = x.T; z, log = np.nan_to_num, np.log1p
    return np.stack([z(look), np.isnan(look) * 1., z(look) * np.sqrt(np.minimum(low, 20)), log(dx), log(dy), log(d), log(gap), log(dist), log(speed), np.exp(-gap / 4), np.exp(-gap / 4) * log(dist),
                     log(gap2), z(log(dist2)), np.isnan(dist2) * 1., kit, log(low), log(high), log(n1), log(n2), (gap <= 3) * log(dist)], 1).astype(np.float32)


def adapt(raw, piece, size=64):
    """Turns raw looks into ones that tell the people of this recording apart, learned from its own unbroken tracks."""
    x, c = raw; part = lambda a, b: np.concatenate([unit(x[a:b].astype(np.float32)), c[a:b].astype(np.float32)], 1)
    blocks = [(i, min(i + 4096, len(x))) for i in range(0, len(x), 4096)]; cut = x.shape[1]
    mean = sum(part(a, b).sum(0) for a, b in blocks) / len(x)
    def ready(a, b): p = part(a, b) - mean; return np.concatenate([unit(p[:, :cut]), unit(p[:, cut:])], 1)
    centre = sum(ready(a, b).sum(0) for a, b in blocks) / len(x)
    some = np.sort(np.random.default_rng(0).permutation(len(x))[:6000]); sample = np.concatenate([ready(a, b)[some[(some >= a) & (some < b)] - a] for a, b in blocks]) - centre
    basis = np.linalg.svd(sample, full_matrices=False)[2][:min(200, len(sample) - 1)].T; wide = basis.shape[1]
    g = np.concatenate([(ready(a, b) - centre) @ basis for a, b in blocks])
    n = np.bincount(piece); mu = np.zeros((len(n), wide)); np.add.at(mu, piece, g); mu /= np.maximum(n, 1)[:, None]
    if (n >= 3).sum() < 8: out = np.zeros((len(x), size)); k = min(size, wide); out[:, :k] = g[:, :k]; return unit(out)
    r = (g - mu[piece])[n[piece] >= 3]; within = r.T @ r / len(r); within += np.eye(wide) * np.trace(within) / wide * .3
    e, v = np.linalg.eigh(within); white = v / np.sqrt(e); e, v = np.linalg.eigh(np.cov((mu[n >= 3] @ white).T))
    out = np.zeros((len(x), size)); g = g @ white @ v[:, ::-1][:, :size]; out[:, :g.shape[1]] = g; return unit(out)


def kits(colour, piece, count):
    """0 to 1 for each track: which of the two main shirt colours it is nearer to."""
    n = np.bincount(piece, minlength=count); total = np.zeros((count, colour.shape[1])); np.add.at(total, piece, colour); total /= np.maximum(n, 1)[:, None]; ok = n >= 2; out = np.full(count, .5)
    if ok.sum() < 4: return out
    mean = total[ok].mean(0); axis = np.linalg.svd(total[ok] - mean, full_matrices=False)[2][0]; k = (total - mean) @ axis; low, high = k[ok].min(), k[ok].max()
    if high - low < 1e-6: return out
    for _ in range(30): near = np.abs(k[ok] - low) < np.abs(k[ok] - high); low, high = k[ok][near].mean(), k[ok][~near].mean()
    seen = n >= 1; out[seen] = np.clip((k[seen] - low) / (high - low), 0, 1); return out


def places(frame, box, piece, kit, aspect, chain=None):
    """Where everybody is on a steady ground, where they are among team-mates, and which unbroken shot they are in.
    `chain`: longer tracks, used only to steady the ground, where one wrong join among many does no harm."""
    chain = piece if chain is None else chain
    tall = box[:, 3] - box[:, 1]; foot = np.stack([(box[:, 0] + box[:, 2]) / 2 * aspect, box[:, 3]], 1); count = int(frame.max()) + 1
    order = np.argsort(frame, kind="stable"); at = np.split(order, np.searchsorted(frame[order], np.arange(1, count)))
    zoom, slide, shot = np.ones(count), np.zeros((count, 2)), np.zeros(count, int); team = np.zeros_like(foot)
    for f in range(count):
        if f:
            before = {chain[i]: i for i in at[f - 1]}; pairs = [(before[chain[i]], i) for i in at[f] if chain[i] in before]; zoom[f], slide[f] = zoom[f - 1], slide[f - 1]
            # Every track breaks where the picture cuts, so nobody shared means a new shot.
            shot[f] = shot[f - 1] + (not pairs and min(len(at[f]), len(at[f - 1])) >= 4)
            if len(pairs) >= 4:
                u, v = foot[[i for i, _ in pairs]], foot[[j for _, j in pairs]]; w = np.ones(len(pairs))
                for _ in range(8):
                    mu, mv = np.average(u, 0, w), np.average(v, 0, w); s = ((w[:, None] * (u - mu) * (v - mv)).sum() + .02) / ((w[:, None] * (v - mv) ** 2).sum() + .02); t = mu - s * mv; w = 1 / (.005 + np.linalg.norm(s * v + t - u, axis=1))
                zoom[f], slide[f] = zoom[f - 1] * s, zoom[f - 1] * t + slide[f - 1]
        for side in (0, 1):
            mates = at[f][(kit[piece[at[f]]] > .5) == side]
            if len(mates) >= 3: team[mates] = (foot[mates] - np.median(foot[mates], 0)) / np.median(tall[at[f]])
    return (foot * zoom[frame][:, None] + slide[frame]) / np.median(tall), team, shot[frame]


class Groups:
    def __init__(self, frame, ground, team, shot, look, has, kit, group):
        self.frame, self.ground, self.shot, self.group = frame, ground, shot, group.copy(); n = self.size = int(group.max()) + 1; self.length = int(frame.max()) + 1
        add = lambda v: np.stack([np.bincount(group, c, n) for c in v.T], 1); self.look, self.team = add(look), add(team)
        self.n, self.seen, self.kit = np.bincount(group, minlength=n).astype(float), np.bincount(group, has, n), np.bincount(group, kit, n)

    def rows(self, i): r = np.where(self.group == i)[0]; return r[np.argsort(self.frame[r], kind="stable")]

    def compare(self, i, others):
        """Evidence about group i against each other group, and whether both were ever in the same picture."""
        mine = self.rows(i); t = self.frame[mine]; clock = np.arange(self.length); k = np.searchsorted(t, clock, "right") - 1; j = np.searchsorted(t, clock, "left")
        before, after = np.where(k >= 0, t[np.maximum(k, 0)], -999), np.where(j < len(t), t[np.minimum(j, len(t) - 1)], 9999 + self.length)
        slot = np.full(self.size, -1); slot[others] = np.arange(len(others)); r = np.where(slot[self.group] >= 0)[0]; r = r[np.argsort(self.frame[r], kind="stable")]; s, f = slot[self.group[r]], self.frame[r]
        clash = np.bincount(s, before[f] == f, len(others)) > 0
        def nearest(gap, own):
            best = np.full(len(others), np.iinfo(np.int64).max); np.minimum.at(best, s, gap.astype(np.int64) * (len(r) + 1) + np.arange(len(r))); gap, at = best // (len(r) + 1), best % (len(r) + 1)
            a, b = mine[np.clip(own[f[at]], 0, len(t) - 1)], r[at]; d = np.linalg.norm(self.ground[a] - self.ground[b], axis=1)
            return gap.astype(float), d, self.shot[a] != self.shot[b]
        (ga, da, ca), (gb, db, cb) = nearest(after[f] - f, j), nearest(f - before[f], k); first = ga <= gb
        gap, dist, cut = np.where(first, ga, gb), np.where(first, da, db), np.where(first, ca, cb); gap2, dist2 = np.where(first, gb, ga), np.where(first, db, da)
        dist2 = np.where((gap2 > 400) | np.where(first, cb, ca), np.nan, dist2)
        # A cut moves the picture, so place says nothing across it: treat it as long ago and an ordinary distance away.
        if cut.any(): gap, dist = np.where(cut, np.maximum(gap, 240), gap), np.where(cut, np.median(np.linalg.norm(self.ground - np.median(self.ground, 0), axis=1)), dist)
        gap = np.minimum(gap, FAR); look = (unit(self.look[i])[None] * unit(self.look[others])).sum(1); look[(self.seen[i] < 1) | (self.seen[others] < 1)] = np.nan
        d = self.team[i] / self.n[i] - self.team[others] / self.n[others][:, None]; kit = np.abs(self.kit[i] / self.n[i] - self.kit[others] / self.n[others])
        return np.stack([look, np.abs(d[:, 0]), np.abs(d[:, 1]), np.hypot(d[:, 0], d[:, 1]), gap, dist, dist / (gap + 1), np.clip(gap2, 0, 400), dist2, kit, np.minimum(self.seen[i], self.seen[others]), np.maximum(self.seen[i], self.seen[others]), np.minimum(self.n[i], self.n[others]), np.maximum(self.n[i], self.n[others])], 1), clash

    def merge(self, i, j):
        self.group[self.group == j] = i
        for v in (self.look, self.team, self.n, self.seen, self.kit): v[i] += v[j]; v[j] = 0


def join(groups, joiner, above=JOIN_ABOVE, margin=BEAT_RIVALS, window=WINDOW, rounds=12):
    """Joins by elimination. Somebody can be only one of the people in a picture, so a join has to beat all of them, both ways.
    Only inside a window, and never two people seen in one picture."""
    start = np.full(groups.size, groups.length); np.minimum.at(start, groups.group, groups.frame); live = groups.n >= LEAST
    for w in range(0, groups.length, window):
        ids = np.where(live & (start >= w) & (start < w + window))[0]; n = len(ids)
        if n < 2: continue
        inside = np.isin(groups.group, ids); part = Groups.__new__(Groups); part.__dict__ = dict(groups.__dict__, frame=groups.frame[inside], ground=groups.ground[inside], shot=groups.shot[inside], group=groups.group[inside])
        q, together, alive, changed = np.full((n, n), -9.), np.zeros((n, n), bool), np.ones(n, bool), np.ones(n, bool)
        for _ in range(rounds):
            for a in np.where(changed & alive)[0]:
                rest = np.where(alive)[0]; rest = rest[rest != a]
                if not len(rest): break
                x, clash = part.compare(ids[a], ids[rest]); q[a, rest] = q[rest, a] = np.where(clash, -9., joiner(x)); together[a, rest] = together[rest, a] = clash
            changed[:] = False; first, second = np.where(np.triu(q >= above, 1))
            rival = lambda i, j: q[i][together[j]].max(initial=-9.)
            lead = np.array([q[i, j] - max(rival(i, j), rival(j, i)) for i, j in zip(first, second)]); clear = np.where(lead >= margin)[0]
            if not len(clear): break
            used = set()
            for k in clear[np.argsort(-(lead + q[first, second])[clear], kind="stable")]:
                a, b = first[k], second[k]
                if a in used or b in used: continue
                used |= {a, b}
                if part.n[ids[b]] > part.n[ids[a]]: a, b = b, a
                part.merge(ids[a], ids[b]); groups.group[groups.group == ids[b]] = ids[a]; alive[b], changed[a] = False, True; q[b] = q[:, b] = -9; together[b] = together[:, b] = False
    return groups


def surely(groups, joiner, mine, no, busy=(), most=11):
    """Groups that beat everybody seen at the same time as them for being this person. For a parent to check, not to count."""
    first, *rest = mine; out = []
    for j in rest: groups.merge(first, j)
    taken = np.zeros(groups.length, bool); taken[np.asarray(busy, int)] = True; blocked = np.bincount(groups.group, taken[groups.frame], groups.size) > 0
    while len(out) < most:
        others = np.where((groups.n >= LEAST) & ~blocked)[0]; others = others[~np.isin(others, [first, *no])]; found = None
        if not len(others): break
        x, clash = groups.compare(first, others); score = np.full(groups.size, -9.); score[others] = np.where(clash, -9., joiner(x))
        for j in np.argsort(-score, kind="stable")[:12]:
            if score[j] < JOIN_ABOVE: break
            rivals = np.unique(groups.group[np.isin(groups.frame, groups.frame[groups.group == j])]); rivals = rivals[rivals != j]
            if score[j] - score[rivals].max(initial=-9.) >= SURE: found = int(j); break
        if found is None: break
        groups.merge(first, found); out.append(found)
    return out


def next_tap(groups, joiner, mine, no, quiet=(), busy=(), show=9):
    """The moment most worth asking about, and the likeliest people in that picture. Nobody seen at the same time as the player is offered.
    `quiet`: people the parent was not sure about. They may still be shown, but are no reason to ask."""
    if not len(mine): return None, []
    first, *rest = mine
    for j in rest: groups.merge(first, j)
    others = np.where(groups.n >= LEAST)[0]; others = others[~np.isin(others, list(mine) + list(no))]; have = np.zeros(groups.length, bool); have[groups.frame[groups.group == first]] = True; have[np.asarray(busy, int)] = True
    if len(others): others = others[np.bincount(groups.group, have[groups.frame], groups.size)[others] == 0]
    if not len(others): return None, []
    x, clash = groups.compare(first, others); chance = np.zeros(groups.size); chance[others] = np.where(clash, 0, 1 / (1 + np.exp(-joiner(x)))); worth = chance * groups.n; worth[list(quiet)] = 0
    total = np.bincount(groups.frame, worth[groups.group], groups.length); total[have] = 0
    if total.max() <= 0: return None, []
    at = int(total.argmax()); here = np.unique(groups.group[groups.frame == at]); here = here[chance[here] > 0]
    return at, [(int(i), float(chance[i])) for i in here[np.argsort(-chance[here], kind="stable")][:show]]
