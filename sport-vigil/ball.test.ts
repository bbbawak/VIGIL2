import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBallTrajectory, predictBallDuringGap } from "./ball";

describe("ball trajectory evidence", () => {
  it("records a long missing interval as an unknown gap without coordinates", () => {
    const trajectory = buildBallTrajectory([
      { tSec: 0, bbox: [0.1, 0.1, 0.12, 0.12], observed: true, predicted: false },
      { tSec: 1, bbox: [0.3, 0.2, 0.32, 0.22], observed: true, predicted: false },
    ]);
    const gap = trajectory.find((point) => point.gap);
    assert.ok(gap);
    assert.equal(gap.xy, undefined);
    assert.equal(gap.predicted, false);
  });

  it("does not convert predicted input into an observation", () => {
    const trajectory = buildBallTrajectory([
      { tSec: 0, bbox: [0.1, 0.1, 0.12, 0.12], observed: true, predicted: false },
      { tSec: 0.2, bbox: [0.2, 0.1, 0.22, 0.12], observed: false, predicted: true },
      { tSec: 0.4, bbox: [0.3, 0.1, 0.32, 0.12], observed: true, predicted: false },
    ]);
    assert.equal(trajectory.length, 2);
    assert.ok(trajectory.every((point) => point.observed));
  });

  it("only interpolates a short gap and marks the result predicted", () => {
    const trajectory = buildBallTrajectory([
      { tSec: 0, bbox: [0.1, 0.1, 0.12, 0.12], observed: true, predicted: false },
      { tSec: 0.3, bbox: [0.3, 0.1, 0.32, 0.12], observed: true, predicted: false },
    ]);
    const middle = predictBallDuringGap(trajectory, 0.15);
    assert.equal(middle.observed, false);
    assert.equal(middle.predicted, true);
    assert.ok(middle.xy);
  });

  it("keeps a long gap unknown", () => {
    const trajectory = buildBallTrajectory([
      { tSec: 0, bbox: [0.1, 0.1, 0.12, 0.12], observed: true, predicted: false },
      { tSec: 1, bbox: [0.3, 0.1, 0.32, 0.12], observed: true, predicted: false },
    ]);
    const middle = predictBallDuringGap(trajectory, 0.5);
    assert.equal(middle.gap, true);
    assert.equal(middle.xy, undefined);
    assert.equal(middle.predicted, false);
  });
});
