"""Where the pitch is in one picture, so staff and fans beside it are not counted as players.

It only speaks up when the grass is clearly green and fills enough of the picture. Olive floodlit turf,
dry grass, indoor floors and close-ups give None, and then every person is kept: losing a real player
is worse than keeping a photographer. Measured in docs/DETECTOR-BENCHMARK.md.
"""
import numpy as np

LONG, SHORT = 96, 54
LEAST = 0.25    # share of the picture that must be grass
CLEAR = 1.12    # how much greener than red typical grass must be before the outline is trusted
SLACK = 0.01    # part of the picture height
FEET = 0.15     # part of the person's height


def hull(points):
    """Smallest outline without dents. A pitch seen by a camera has none, so players standing on it leave no holes."""
    points = sorted(set(points))
    def half(rows):
        out = []
        for q in rows:
            while len(out) > 1 and (out[-1][0]-out[-2][0])*(q[1]-out[-2][1])-(out[-1][1]-out[-2][1])*(q[0]-out[-2][0]) <= 0: out.pop()
            out.append(q)
        return out
    return half(points)[:-1]+half(points[::-1])[:-1]


def biggest_patch(mask):
    h, w = mask.shape; seen = ~mask; best = []
    for start in zip(*(v.tolist() for v in np.nonzero(mask))):
        if seen[start]: continue
        seen[start] = True; todo, mine = [start], []
        while todo:
            y, x = todo.pop(); mine.append((y, x))
            for q in ((y+1, x), (y-1, x), (y, x+1), (y, x-1)):
                if 0 <= q[0] < h and 0 <= q[1] < w and not seen[q]: seen[q] = True; todo.append(q)
        if len(mine) > len(best): best = mine
    return best


def outline(image):
    """Corner points of the pitch as parts of the picture (0 to 1), or None when unsure."""
    w, h = (LONG, SHORT) if image.width >= image.height else (SHORT, LONG)
    a = np.asarray(image.convert("RGB").resize((w, h), 4), dtype=np.float32)  # 4 = average each block
    r, g, b = a[..., 0], a[..., 1], a[..., 2]; top = a.max(2)
    patch = biggest_patch((g >= r*1.02) & (g >= b*1.12) & (top-a.min(2) >= .15*top) & (top > 10))
    if len(patch) < LEAST*w*h: return None
    cells = tuple(np.array(patch).T)
    if np.median(g[cells]/np.maximum(r[cells], 1)) < CLEAR: return None
    grass = np.zeros((h+2, w+2), int); grass[cells[0]+1, cells[1]+1] = 1
    around = sum(grass[1+dy:h+1+dy, 1+dx:w+1+dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1))
    solid = (grass[1:-1, 1:-1] == 1) & (around >= 5)  # a thin thread of green leading into the crowd is not pitch
    points = hull([((x+i)/w, (y+j)/h) for y, x in zip(*(v.tolist() for v in np.nonzero(solid))) for i in (0, 1) for j in (0, 1)])
    return points if len(points) > 2 else None


def beside(box, points, shape):
    """True when the feet of this person (box in pixels) are clearly outside the pitch."""
    w, h = shape; x, y = (box[0]+box[2])/2, box[3]; far = -float("inf")
    for (x1, y1), (x2, y2) in zip(points, points[1:]+points[:1]):
        dx, dy = (x2-x1)*w, (y2-y1)*h; long = (dx*dx+dy*dy)**.5
        if long: far = max(far, (dy*(x-x1*w)-dx*(y-y1*h))/long)
    return far > SLACK*h+FEET*(box[3]-box[1])
