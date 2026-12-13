import assert from "node:assert/strict";
import { test } from "node:test";
import { CURVE_X, IDENTITY_CURVE, curveAt, curvePath, curveSlot, isIdentityCurve } from "../../apps/web/src/effects/curvesModel";

test("a straight curve maps every input to itself", () => {
  for (const x of [0, 0.1, 1 / 3, 0.5, 0.9, 1]) assert.ok(Math.abs(curveAt(IDENTITY_CURVE, x) - x) < 1e-9);
  assert.ok(isIdentityCurve(IDENTITY_CURVE));
});

test("a curve passes through its four points", () => {
  const y = [0.1, 0.5, 0.6, 0.9];
  CURVE_X.forEach((x, i) => assert.ok(Math.abs(curveAt(y, x) - y[i]!) < 1e-9));
  assert.ok(!isIdentityCurve(y));
});

test("a rising curve never overshoots between its points (monotone)", () => {
  const y = [0, 0.05, 0.95, 1];
  let last = -1;
  for (let i = 0; i <= 200; i++) {
    const v = curveAt(y, i / 200);
    assert.ok(v >= last - 1e-9 && v >= -1e-9 && v <= 1 + 1e-9);
    last = v;
  }
});

test("an inverted curve falls from 1 to 0", () => {
  const y = [1, 2 / 3, 1 / 3, 0];
  assert.ok(Math.abs(curveAt(y, 0.5) - 0.5) < 1e-9);
  assert.ok(curveAt(y, 0.1) > curveAt(y, 0.9));
});

test("slots follow the manifest order: master, red, green, blue, four points each", () => {
  assert.equal(curveSlot("m", 0), 0);
  assert.equal(curveSlot("r", 2), 6);
  assert.equal(curveSlot("b", 3), 15);
});

test("the drawn path starts at the left, ends at the right and is clamped to the box", () => {
  const d = curvePath([0, 0, 1, 1], 100, 4);
  assert.ok(d.startsWith("M0.00 100.00"));
  assert.ok(d.endsWith("L100.00 0.00"));
});
