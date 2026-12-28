import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { extractJobFrame, probeVideo, sampleTimes } from "./decode";

test("every planned sample of a video has a picture, also the one after its last frame", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "vigil2-decode-"));
  try {
    const clip = path.join(dir, "end.mp4");
    // 48 pictures at 23.976 a second end at 2.002 s, but the last one starts at 1.96 s: 2.0 s has none of its own.
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=160x90:r=24000/1001", "-frames:v", "48", "-pix_fmt", "yuv420p", clip]);
    const end = probeVideo(clip).durationSec!;
    assert.ok(end > 2 && end < 2.01, String(end));
    const times = sampleTimes(end, 0.5, 100);
    assert.equal(times.at(-1), 2);
    for (const t of times) assert.ok(extractJobFrame(clip, t)?.startsWith("data:image/jpeg"), `no picture at ${t}`);
    assert.equal(extractJobFrame(clip, end + 1), undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
