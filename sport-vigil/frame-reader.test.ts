import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { extractJobFrame, probeVideo, sampleTimes } from "./decode";
import { closeFrameReader, readFrame } from "./frame-reader";

const dir = mkdtempSync(path.join(tmpdir(), "vigil2-reader-"));
after(() => { closeFrameReader(); rmSync(dir, { recursive: true, force: true }); });
const make = (name: string, rate: string, seconds: number, ...more: string[]) => {
  const file = path.join(dir, name);
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `testsrc2=s=96x54:r=${rate}:d=${seconds}`, ...more, "-pix_fmt", "yuv420p", file]);
  return file;
};
/** Reads samples in the given order; says which pictures differ from reading one at a time, and how many were handed over. */
async function compare(file: string, step: number, order: number[]) {
  const wrong: number[] = []; let handed = 0;
  for (const i of order) {
    const picture = await readFrame(file, "v1", i, step, (source, at) => { handed++; return extractJobFrame(source, at); });
    if (!picture || picture !== extractJobFrame(file, Number((i * step).toFixed(2)))) wrong.push(i);
  }
  return { wrong, handed };
}
const all = (file: string, step: number) => sampleTimes(probeVideo(file).durationSec!, step, 9999).map((_, i) => i);

test("one pass gives exactly the pictures of reading them one at a time", async () => {
  for (const [name, rate] of [["a.mp4", "30"], ["b.mp4", "25"], ["c.mp4", "24000/1001"], ["d.mp4", "60000/1001"]] as const) {
    const file = make(name, rate, 5.3);
    for (const step of [0.5, 0.25]) {
      const { wrong, handed } = await compare(file, step, all(file, step));
      assert.deepEqual(wrong, [], `${name} at ${step}`); assert.ok(handed <= 1, `${name}: ${handed} handed over`);
    }
  }
});

test("a frame that starts just before the sample is not taken for it", async () => {
  // At 59.94 pictures a second one starts 0.05 ms before 50 s. The picture of 50 s is the next one.
  const file = make("long.mp4", "60000/1001", 51.5, "-preset", "ultrafast");
  assert.deepEqual(await compare(file, 0.5, [97, 98, 99, 100, 101]), { wrong: [], handed: 0 });
});

test("a pause, a jump back and another video in between all give the right pictures", async () => {
  const one = make("one.mp4", "30", 6), two = make("two.mp4", "30", 6, "-vf", "hue=h=90");
  assert.deepEqual(await compare(one, 0.5, [0, 1, 2, 7, 8, 3, 4]), { wrong: [], handed: 0 });
  assert.deepEqual(await compare(two, 0.5, [5, 6]), { wrong: [], handed: 0 });
  assert.deepEqual(await compare(one, 0.5, [5, 6]), { wrong: [], handed: 0 });
});

test("a video with a long gap between pictures still gives the right picture to each sample", async () => {
  const file = make("gap.mp4", "30", 6, "-vf", "select='lt(t,1.2)+gt(t,3.7)'", "-fps_mode", "vfr");
  assert.deepEqual((await compare(file, 0.5, all(file, 0.5))).wrong, []);
});

test("a broken or missing video gives no picture instead of a wrong one", async () => {
  const good = make("good.mp4", "30", 6, "-movflags", "+faststart"), bytes = readFileSync(good), cut = path.join(dir, "cut.mp4");
  writeFileSync(cut, bytes.subarray(0, Math.round(bytes.length * 0.6)));
  let got = 0;
  for (let i = 0; i < 12; i++) {
    const picture = await readFrame(cut, "v1", i, 0.5);
    assert.equal(picture, extractJobFrame(cut, i * 0.5)); if (picture) got++;
  }
  assert.ok(got > 2 && got < 12, String(got));
  assert.equal(await readFrame(path.join(dir, "none.mp4"), "v1", 0, 0.5), undefined);
});
