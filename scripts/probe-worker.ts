import { execFileSync } from "node:child_process";
import { detectLocalSportFrame } from "../sport-vigil/adapters/local-detector";
import { detectorConfiguration } from "../sport-vigil/adapters/detector-readiness";
import { extractJobFrame } from "../sport-vigil/decode";
import { closeWorkerTransport } from "../sport-vigil/adapters/worker-transport";

async function main() {
  const config = detectorConfiguration();
  if (config.status === "BLOCKED") {
    console.log(JSON.stringify(config)); process.exitCode = 1; return;
  }
  // Empty synthetic frame is a startup/inference test only, not an accuracy benchmark.
  const file = process.argv[2];
  const imageB64 = file ? extractJobFrame(file, 0) :
    "data:image/jpeg;base64," + execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=green:s=320x180:r=1", "-frames:v", "1", "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"], { timeout: 20_000 }).toString("base64");
  if (!imageB64) throw Error("No decoded frame");
  const start = Date.now();
  try {
    const result = await detectLocalSportFrame({ imageB64, atSecond: 0 });
    if (!Array.isArray(result)) {
      console.log(JSON.stringify({ status: "BLOCKED", message: result.unavailable, elapsedMs: Date.now()-start }));
      process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify({ status: "INFERENCE_WORKS", elapsedMs: Date.now()-start, boxes: result.length,
      players: result.filter(x => x.className === "person").length,
      balls: result.filter(x => x.className === "sports ball").length,
      evidence: file ? "One real decoded frame; no accuracy claim." : "Synthetic frame; no accuracy claim." }));
  } finally { closeWorkerTransport(); }
}
main().catch(e => { console.error(e.message); process.exitCode=1; });
