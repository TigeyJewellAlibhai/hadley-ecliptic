// Moving by hand along a direction that is not that of one motor, such as up on a tilted mount. Works out how fast each axis has to turn for it.
import { D, dot, mulT, horizonMatrix } from "./astro.js";
import { axesToVec } from "./align.js";

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const GAIN = 4; // close to where axis 1 points, that axis would have to spin. It turns at most this many times faster than the chosen speed

// frame: "ground" is up and to the right as you stand there, "sky" is north and east. s: the axis angles now. dx, dy: right or east, and up or north.
// Returns { v1, v2 } in degrees a second. part: how much of the chosen speed is left. end: it has come to the highest point, or the pole, and cannot go further. limit: the axis that is at its travel limit.
export function handSpeeds({ model, cfg, place, s, frame, dx, dy, speed }) {
  const e = axesToVec(model, s.a1, s.a2), top = frame === "ground" ? mulT(horizonMatrix(place), [0, 0, 1]) : [0, 0, 1], side = cross(e, top), wide = Math.hypot(...side);
  const still = { v1: 0, v2: 0, part: 0 }, max = cfg.maxrate || 1;
  if (wide < 1e-6 || (dy && dy * dot(e, top) > 0 && Math.asin(Math.min(1, wide)) / D < Math.max(0.3, speed * 0.7))) return { ...still, end: true };
  const right = side.map((x) => x / wide), up = cross(right, e), turn = frame === "ground" ? dx : -dx, way = e.map((_, i) => turn * right[i] + dy * up[i]);
  // Where the tube goes when only one axis turns. Axis 1 moves it by the cosine of axis 2.
  const a1 = s.a1 * D, a2 = (s.a2 - model.z) * D, c = Math.cos(a2), by1 = mulT(model.r, [-Math.sin(a1), -Math.cos(a1), 0]), by2 = mulT(model.r, [-Math.sin(a2) * Math.cos(a1), Math.sin(a2) * Math.sin(a1), c]);
  let v1 = (speed * dot(way, by1)) / (Math.abs(c) < 0.01 ? (c < 0 ? -0.01 : 0.01) : c), v2 = speed * dot(way, by2);
  const part = Math.min(1, Math.min(max, GAIN * speed) / Math.max(1e-9, Math.abs(v1)), max / Math.max(1e-9, Math.abs(v2))); v1 *= part; v2 *= part; // both by the same, which keeps the direction
  const fast = Math.max(Math.abs(v1), Math.abs(v2)), stuck = [v1, v2].findIndex((v, i) => Math.abs(v) > 0.05 * fast && (v > 0 ? s[`a${i + 1}`] > cfg[`max${i + 1}`] - 0.1 : s[`a${i + 1}`] < cfg[`min${i + 1}`] + 0.1));
  return stuck >= 0 ? { ...still, limit: stuck + 1 } : { v1, v2, part };
}
