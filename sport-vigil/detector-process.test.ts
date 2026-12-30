import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { detectLocalSportFrame } from "./adapters/local-detector";
import { closeWorkerTransport, detectorProcess } from "./adapters/worker-transport";

const PICTURE = "data:image/png;base64,iVBORw0KGgo=";

/** Runs `check` with a stand-in for the Python program, so no model is needed. */
async function withProgram(script: string, check: (dir: string) => Promise<void>) {
  const dir = mkdtempSync(path.join(tmpdir(), "vigil-detector-"));
  const before = { ...process.env };
  try {
    const program = path.join(dir, "python");
    writeFileSync(program, `#!${process.execPath}\n${script}`);
    chmodSync(program, 0o700);
    for (const name of ["players", "ball"]) {
      mkdirSync(path.join(dir, name));
      for (const file of ["config.json", "preprocessor_config.json", "model.safetensors"]) writeFileSync(path.join(dir, name, file), "{}");
    }
    writeFileSync(path.join(dir, "ball", "threshold.json"), '{"score":0.5}');
    Object.assign(process.env, { SPORT_VIGIL_PYTHON: program, VIGIL2_DETECTOR_DIR: dir });
    await check(dir);
  } finally {
    closeWorkerTransport();
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
    rmSync(dir, { recursive: true, force: true });
  }
}

test("only the new detector can be started, whatever the settings say", () => {
  const old = { VIGIL2_DETECTOR: "yolo", SPORT_VIGIL_WORKER_DIR: "/old/worker", VIGIL_DETECTOR_WEIGHTS: "/old/yolo11n.pt", VIGIL_CV_WORKER_URL: "http://127.0.0.1:8090", SPORT_VIGIL_DETECTOR_TRANSPORT: "http" };
  for (const env of [{}, old]) {
    const started = detectorProcess({ SPORT_VIGIL_PYTHON: "/a/python", VIGIL2_DETECTOR_DIR: "/a/models", ...env });
    assert.match(started.script, /scripts\/detector-bridge\.py$/);
    assert.equal(started.python, "/a/python");
  }
});

test("a missing setting stops the detector instead of picking another one", () => {
  assert.throws(() => detectorProcess({ SPORT_VIGIL_PYTHON: "/a/python" }), /setup-detector/);
  assert.throws(() => detectorProcess({ VIGIL2_DETECTOR_DIR: "/a/models" }), /setup-detector/);
});

test("the detector program gets no sign-in codes, old settings or Python search paths", async () => {
  const seen = `require("node:fs").writeFileSync(process.env.VIGIL2_DETECTOR_DIR+"/env.json",JSON.stringify(process.env));
    process.stdin.once("data",()=>process.stdout.write(JSON.stringify({status:200,body:{detections:[],inference_ok:true,detector:"dfine-s"}})+"\\n"));`;
  await withProgram(seen, async (dir) => {
    Object.assign(process.env, { VIGIL_OPERATOR_TOKEN: "secret", PYTHONPATH: "/old/packages", VIGIL_DETECTOR_WEIGHTS: "/old/yolo11n.pt" });
    assert.deepEqual(await detectLocalSportFrame({ imageB64: PICTURE, atSecond: 0 }), []);
    const env = JSON.parse(readFileSync(path.join(dir, "env.json"), "utf8"));
    for (const name of ["VIGIL_OPERATOR_TOKEN", "PYTHONPATH", "VIGIL_DETECTOR_WEIGHTS"]) assert.equal(env[name], undefined, name);
  });
});

test("an answer from any other detector is refused", async () => {
  const other = `process.stdin.once("data",()=>process.stdout.write(JSON.stringify({status:200,body:{detections:[],inference_ok:true,detector:"yolo11n"}})+"\\n"));`;
  await withProgram(other, async () => {
    assert.deepEqual(await detectLocalSportFrame({ imageB64: PICTURE, atSecond: 0 }), { unavailable: "Detector response was not verified" });
  });
});

test("the old detector is not in the repository", () => {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" }).split("\n").filter((file) => file && existsSync(file));
  const back = files.filter((file) => /^worker\/|(^|\/)cv-bridge\.py$|\.(pt|pth|onnx)$/.test(file));
  assert.deepEqual(back, [], "These files belong to the removed AGPL detector. See docs/PRODUCTION-READINESS.md.");
  const loads = /^\s*(?:from|import)\s+(?:ultralytics|torchreid|vigil_worker)\b|import_module\(\s*["'](?:ultralytics|torchreid)|^\s*["']?(?:ultralytics|torchreid)["']?\s*(?:[=<>~:\[@]|$)|pip3? install[^\n]*\b(?:ultralytics|torchreid)\b|VIGIL_CV_WORKER_URL\s*\?\?/m;
  const code = files.filter((file) => /\.(py|ts|tsx|mjs|js|sh|json|toml|txt|cfg|ya?ml)$|Dockerfile/.test(file) && !file.endsWith("detector-process.test.ts"));
  assert.deepEqual(code.filter((file) => loads.test(readFileSync(file, "utf8"))), [], "These files load or install the removed AGPL detector.");
});
