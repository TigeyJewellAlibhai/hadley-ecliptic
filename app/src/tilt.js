// The Earth's magnetic field here, and how a way of standing translates to and from the pointing model.
import geomagnetism from "geomagnetism";
import { D, dot, mul, mulT, wrap180, horizonMatrix, toAltAz, separation } from "./astro.js";
import { defaultModel } from "./align.js";

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add = (a, b, k = 1) => a.map((x, i) => x + k * b[i]);
const unit = (a) => a.map((x) => x / Math.hypot(...a));
const across = (a, n) => add(a, n, -dot(a, n)); // the part of a at right angles to n

// The Earth's field here: declination and dip in degrees, strength in microtesla.
export function earthField(place, date) {
  const f = geomagnetism.model(date, { allowOutOfBoundsModel: true }).point([place.lat, place.lon]);
  return { declination: f.decl, dip: f.incl, strength: f.f / 1000 };
}

// What a star alignment says about axis 1: its height and direction, and how far it is from level at the reading a1.
export function truthFromStars(model, mount, place, cfg, a1) {
  const h = horizonMatrix(place), n = toAltAz(mul(h, mulT(model.r, [0, 0, 1]))), top = mulT(h, [0, 0, 1]);
  const turn = (r) => { const m = mul(r, top); return Math.atan2(m[1], m[0]) / D; };
  return { alt: n.alt, az: wrap180(n.az), level: wrap180(cfg.home1 + turn(defaultModel(mount, place).r) - turn(model.r) - a1) };
}

// First pointing model for an axis that stands as measured, with the start position level.
export function modelFor(stand, mount, place) {
  const h = horizonMatrix(place), a = stand.alt * D, z = (stand.az ?? 0) * D, axis = mulT(h, [Math.cos(a) * Math.cos(z), -Math.cos(a) * Math.sin(z), Math.sin(a)]);
  const top = mulT(h, [0, 0, 1]), m = mul(defaultModel(mount, place).r, top), turn = Math.atan2(m[1], m[0]);
  const u = unit(across(top, axis)), v = cross(axis, u), c = Math.cos(turn), s = Math.sin(turn); // u lies at "turn" from x
  return { r: [...add(u.map((x) => x * c), v, -s), ...add(u.map((x) => x * s), v, c), ...axis], z: 0, q: 1 };
}
