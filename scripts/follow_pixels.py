"""Follows small patches of each person through the pictures between two samples (Lucas-Kanade, coarse to fine).

Written here because OpenCV's download contains a GPL build of FFmpeg. Needs only torch.
"""
import torch
import torch.nn.functional as F

HALF, LEVELS, ROUNDS = 6, 4, 4
COLUMNS, LINES = (0.32, 0.5, 0.68), (0.12, 0.245, 0.37, 0.495, 0.62)  # upper body: legs swing, feet hide in grass


def pyramid(grey):
    """grey: H x W, 0-255. The same picture at full, half, quarter and eighth size."""
    out = [grey[None, None]]
    for _ in range(LEVELS - 1): out.append(F.avg_pool2d(F.pad(out[-1], (0, out[-1].shape[3] % 2, 0, out[-1].shape[2] % 2), mode="replicate"), 2))
    return out


def read(picture, x, y):
    h, w = picture.shape[2:]
    # Held to the edge by hand: the Mac's graphics processor has no such setting.
    return F.grid_sample(picture, torch.stack([2 * x.clamp(0, w - 1) / (w - 1) - 1, 2 * y.clamp(0, h - 1) / (h - 1) - 1], -1)[None], align_corners=True, padding_mode="zeros")[0, 0]


def step(a, b, points, guess):
    """Where `points` (N x 2) of pyramid a are in pyramid b. `guess` is the expected movement."""
    wide = 2 * HALF + 3
    r = torch.arange(-HALF - 1, HALF + 2, device=points.device, dtype=torch.float32); oy, ox = torch.meshgrid(r, r, indexing="ij"); inner = lambda v: v[1:-1, 1:-1].reshape(1, -1)
    move, good = guess / 2 ** (LEVELS - 1), torch.ones(len(points), dtype=torch.bool, device=points.device)
    for level in range(LEVELS - 1, -1, -1):
        # Half a pixel of shift per halving, because averaging puts a small pixel in the middle of four.
        at = (points + 0.5) / 2 ** level - 0.5; x, y = at[:, :1] + inner(ox), at[:, 1:] + inner(oy)
        block = read(a[level], at[:, :1] + ox.reshape(1, -1), at[:, 1:] + oy.reshape(1, -1)).reshape(-1, wide, wide)
        patch = block[:, 1:-1, 1:-1].flatten(1); gx = ((block[:, 1:-1, 2:] - block[:, 1:-1, :-2]) / 2).flatten(1); gy = ((block[:, 2:, 1:-1] - block[:, :-2, 1:-1]) / 2).flatten(1)
        xx, xy, yy = (gx * gx).sum(1), (gx * gy).sum(1), (gy * gy).sum(1); det = xx * yy - xy * xy
        weakest = (xx + yy - torch.sqrt((xx - yy) ** 2 + 4 * xy * xy)) / 2 / gx.shape[1]
        if level == 0: good &= weakest > 1.0
        for _ in range(ROUNDS):
            off = patch - read(b[level], x + move[:, :1], y + move[:, 1:]); ex, ey = (gx * off).sum(1), (gy * off).sum(1)
            change = torch.stack([(yy * ex - xy * ey), (xx * ey - xy * ex)], 1) / det.clamp_min(1e-3)[:, None]
            move = move + change.clamp(-3, 3)
        if level: move = move * 2
    return points + move, good


def drift(a, b):
    """How far the whole picture slid from a to b, to about two pixels: the camera's own movement."""
    x, y = (p[2][0, 0] - p[2].mean() for p in (a, b)); h, w = x.shape
    fade = torch.hann_window(h, device=x.device)[:, None] * torch.hann_window(w, device=x.device)[None]
    cross = torch.fft.rfft2(y * fade) * torch.fft.rfft2(x * fade).conj(); peak = torch.fft.irfft2(cross / (cross.abs() + 1e-3 * cross.abs().max() + 1e-6), s=(h, w))
    at = int(peak.argmax()); dy, dx = divmod(at, w); dy, dx = dy - h if dy > h // 2 else dy, dx - w if dx > w // 2 else dx
    return torch.tensor([[4.0 * dx, 4.0 * dy]], device=x.device) if abs(dx) < w / 4 and abs(dy) < h / 4 else torch.zeros(1, 2, device=x.device)


def follow(pyramids, boxes):
    """boxes: list of x0, y0, x1, y1 in pixels of the first picture. Gives [dx, dy] in pixels to the last one, or None."""
    if not boxes or len(pyramids) < 2: return [None] * len(boxes)
    device = pyramids[0][0].device
    start = torch.tensor([[(b[0] + u * (b[2] - b[0]), b[1] + v * (b[3] - b[1])) for v in LINES for u in COLUMNS] for b in boxes], dtype=torch.float32, device=device).reshape(-1, 2)
    here, good, last = start, torch.ones(len(start), dtype=torch.bool, device=device), torch.zeros_like(start)  # `last` is movement on top of the camera's
    for a, b in zip(pyramids, pyramids[1:]):
        slid = drift(a, b); there, fine = step(a, b, here, slid + last); back, _ = step(b, a, there, here - there)
        good &= fine & (torch.linalg.vector_norm(back - here, dim=1) < 1.0)
        # The next step starts from this person's usual movement, so one lost patch cannot run away.
        moved = (there - here - slid).reshape(len(boxes), -1, 2); last = moved.median(1, keepdim=True).values.expand_as(moved).reshape(-1, 2); here = there
    size = len(COLUMNS) * len(LINES); total, good = (here - start).reshape(len(boxes), size, 2).cpu(), good.reshape(len(boxes), size).cpu()
    return [total[i][good[i]].median(0).values.tolist() if good[i].sum() >= 4 else None for i in range(len(boxes))]
