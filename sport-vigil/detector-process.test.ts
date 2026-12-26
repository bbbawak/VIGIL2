import assert from "node:assert/strict";
import { test } from "node:test";
import { detectorProcess } from "./adapters/worker-transport";

test("the new detector is used only when it is set up", () => {
  const old = detectorProcess({ SPORT_VIGIL_PYTHON: "/a/python" });
  assert.equal(old.python, "/a/python");
  assert.match(old.script, /cv-bridge\.py$/);
  const next = detectorProcess({ SPORT_VIGIL_PYTHON: "/a/python", VIGIL2_DETECTOR: "dfine", VIGIL2_DETECTOR_PYTHON: "/b/python" });
  assert.equal(next.python, "/b/python");
  assert.match(next.script, /detector-bridge\.py$/);
});

test("a half-finished setup does not fall back silently", () => {
  assert.equal(detectorProcess({ SPORT_VIGIL_PYTHON: "/a/python", VIGIL2_DETECTOR: "dfine" }).python, undefined);
});
