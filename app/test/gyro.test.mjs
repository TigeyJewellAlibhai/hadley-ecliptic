// The map that follows the phone: from what Android's sensors say to where the map looks.
import test from "node:test"; import assert from "node:assert/strict";
import { viewOf, steady } from "../src/gyro.js";
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} is not ${b}`), r = Math.SQRT1_2;
test("held upright toward a direction", () => {
  let v = viewOf([0, 1, 0, 0, 0, 1]); near(v.az, 0, "north"); near(v.alt, 0, "level"); near(v.roll, 0, "straight");
  v = viewOf([1, 0, 0, 0, 0, 1]); near(v.az, 90, "east");
  v = viewOf([0, r, r, 0, -r, r]); near(v.alt, 45, "half way up"); near(v.az, 0, "north"); near(v.roll, 0, "straight");
});
test("the compass is put right by what magnetic north is off", () => near(viewOf([0, 1, 0, 0, 0, 1], -12).az, 348, "azimuth"));
test("turned on its side, the top of the screen leads", () => { near(viewOf([0, 1, 0, 1, 0, 0]).roll, 90, "top to the east while looking north"); near(viewOf([0, 1, 0, -1, 0, 0]).roll, -90, "top to the west"); });
test("steadies small shakes and follows large turns", () => {
  const a = [0, 1, 0, 0, 0, 1, 3], little = steady(a, [0.01, 1, 0, 0, 0, 1, 3], 0.016), big = steady(a, [1, 0, 0, 0, 0, 1, 3], 0.016);
  assert.ok(little[0] / 0.01 < 0.12); assert.ok(big[0] > 0.2); assert.equal(steady(null, a, 1), a);
});
