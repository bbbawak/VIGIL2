/**
 * Reads the pictures of an analysis in one pass through the video, a few ahead of the detector.
 *
 * It must give exactly the pictures that extractJobFrame gives one at a time: the first frame at or after each
 * sample time, with the same JPEG settings. Whenever that is not certain (a gap in the video, the end, a broken
 * file, a stalled program) it hands over to extractJobFrame, which decides alone whether the picture exists.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { extractJobFrame } from "./decode";
import { keepAwakeWhile } from "./keep-awake";

/** Pictures waiting for the detector. More would only use memory: the detector is the slower half. */
export const AHEAD = 4;
const STALL_MS = 20_000;
const IDLE_MS = 15_000;
const BIGGEST = 16 * 1024 * 1024;
const END = Buffer.from([0xff, 0xd9]); // inside a JPEG picture this pair never occurs

type Waiter = { resolve: (picture: Buffer | undefined) => void; timer: ReturnType<typeof setTimeout> };

class Pass {
  readonly child: ChildProcess;
  private parts: Buffer[] = []; private size = 0; private log = "";
  private ready: Buffer[] = []; private times: number[] = [];
  private waiter: Waiter | undefined; private over = false;
  private given = 0;

  constructor(source: string, readonly start: number, readonly step: number) {
    // One picture per step: the first whose time has reached the next sample. A hundredth of a millisecond covers rounding in the file; more would pick the frame before at 59.94 a second.
    const pick = `select='gte(t,selected_n*${step}-0.00001)',showinfo=checksum=0`;
    this.child = spawn("ffmpeg", ["-hide_banner", "-nostats", "-v", "info", "-ss", String(start), "-i", source, "-an", "-sn", "-dn", "-vf", pick, "-fps_mode", "passthrough", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "3", "pipe:1"], { stdio: ["ignore", "pipe", "pipe"] });
    keepAwakeWhile(this.child.pid);
    this.child.on("error", () => this.finish()); this.child.stdout!.on("error", () => this.finish());
    this.child.stdout!.on("data", (chunk: Buffer) => this.take(chunk)); this.child.on("close", () => this.finish());
    this.child.stderr!.setEncoding("utf8"); this.child.stderr!.on("data", (text: string) => {
      this.log += text; const lines = this.log.split(/[\r\n]/); this.log = lines.pop()!.slice(-4096);
      for (const line of lines) { const at = /showinfo.* pts_time:\s*(-?[\d.]+)/.exec(line); if (at) this.times.push(Number(at[1])); }
      this.offer();
    });
  }
  private take(chunk: Buffer) {
    for (let rest = chunk; rest.length;) {
      const last = this.parts.at(-1);
      // The pair can be split over two chunks.
      const split = last && last[last.length - 1] === 0xff && rest[0] === 0xd9;
      const at = split ? 1 : rest.indexOf(END) + 2;
      if (!split && at === 1) { this.parts.push(rest); this.size += rest.length; if (this.size > BIGGEST) this.close(); break; }
      this.ready.push(Buffer.concat([...this.parts, rest.subarray(0, at)])); this.parts = []; this.size = 0; rest = rest.subarray(at);
    }
    if (this.ready.length >= AHEAD) this.child.stdout!.pause();
    this.offer();
  }
  private finish() { this.over = true; this.offer(); }
  private offer() {
    if (!this.waiter) return;
    let picture: Buffer | undefined;
    if (this.ready.length && this.times.length) {
      const late = this.times.shift()! - this.given * this.step; picture = this.ready.shift();
      // After a gap longer than a step the same picture belongs to several samples, so this pass can no longer be counted.
      if (late < -0.001 || late >= this.step - 0.001) { picture = undefined; this.close(); }
      this.given++;
    } else if (!this.over) return;
    const { resolve, timer } = this.waiter; this.waiter = undefined; clearTimeout(timer);
    if (this.ready.length < AHEAD) this.child.stdout!.resume();
    resolve(picture);
  }
  /** The picture of the next sample, or undefined when this pass cannot vouch for it. */
  next(): Promise<Buffer | undefined> {
    return new Promise((resolve) => {
      this.waiter = { resolve, timer: setTimeout(() => { this.close(); this.waiter = undefined; resolve(undefined); }, STALL_MS) };
      this.offer();
    });
  }
  get usable() { return !this.over; }
  get waiting() { return this.ready.length; }
  close() { this.over = true; this.ready = []; this.parts = []; this.child.kill("SIGKILL"); }
}

let open: { key: string; next: number; pass: Pass; idle?: ReturnType<typeof setTimeout> } | undefined;

export function closeFrameReader() {
  if (open?.idle) clearTimeout(open.idle);
  open?.pass.close(); open = undefined;
}

/** Picture number `index` of a video sampled every `step` seconds. Asked for in order, it is usually ready already. */
export async function readFrame(source: string, version: string, index: number, step: number, single = extractJobFrame): Promise<string | undefined> {
  const at = Number((index * step).toFixed(2)), key = `${version}|${step}|${source}`;
  if (open?.idle) clearTimeout(open.idle);
  // A new pass starts for another video, after a jump, or when the last one could not vouch for a picture.
  if (open?.key !== key || open.next !== index || (!open.pass.usable && !open.pass.waiting)) {
    closeFrameReader();
    open = { key, next: index, pass: new Pass(source, at, step) };
  }
  const mine = open, picture = await mine.pass.next();
  if (open === mine) { mine.next = index + 1; mine.idle = setTimeout(closeFrameReader, IDLE_MS); mine.idle.unref(); }
  return picture ? `data:image/jpeg;base64,${picture.toString("base64")}` : single(source, at);
}
