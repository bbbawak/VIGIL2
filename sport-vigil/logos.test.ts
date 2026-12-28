import assert from "node:assert/strict";
import { test } from "node:test";
import { withoutLogos } from "./perception";
const at = (tSec: number, x: number, y: number) => ({ tSec, bbox: [x, y, x + 0.01, y + 0.018] as [number, number, number, number] });
test("a TV logo on one spot at the edge is not a ball", () => {
  const ball = at(60, 0.4, 0.5);
  assert.deepEqual(withoutLogos([at(10, 0.833, 0.064), at(60, 0.833, 0.064), ball, at(120, 0.834, 0.065)]), [ball]);
});
test("a ball that rests on the pitch, flies past the edge, or is seen there briefly is kept", () => {
  const rows = [at(0, 0.5, 0.5), at(100, 0.5, 0.5), at(200, 0.5, 0.5), at(10, 0.2, 0.05), at(90, 0.6, 0.05), at(300, 0.3, 0.05), at(300.5, 0.3, 0.05), at(301, 0.3, 0.05)];
  assert.deepEqual(withoutLogos(rows), rows);
});
