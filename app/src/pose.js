// Calibrates the tilt sensor and compass in the casing, and turns their readings into how axis 1 stands.
//
// Two kinds of readings are fitted together. While the mount is moved by hand, gravity and the Earth's magnetism keep their
// strength and the angle between them, whichever way the sensors face. That gives each sensor's own error. During a short
// turn of axis 1 by its motor, gravity moves round axis 1. That shows how the sensors sit relative to axis 1.
// The fit also says how sure it is, so the app can tell when the mount was not moved enough.
// "alt" and "az" are the height and true direction of the northern end of axis 1. They should be the latitude and 0.
import { D, dot, mul, wrap180, separation } from "./astro.js";

export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add = (a, b, k = 1) => a.map((x, i) => x + k * b[i]), size = (a) => Math.hypot(...a), unit = (a) => a.map((x) => x / size(a));
const across = (a, n) => add(a, n, -dot(a, n)); // the part of a at right angles to n
const spin = (v, n, deg) => { const c = Math.cos(deg * D), s = Math.sin(deg * D), k = dot(v, n) * (1 - c), x = cross(n, v); return v.map((q, i) => q * c + x[i] * s + n[i] * k); };
const twist = (v, w) => { const a = size(w); return a < 1e-12 ? v : spin(v, w.map((x) => x / a), a / D); }; // w: axis times radians
const sides = (n) => { const x = unit(across(Math.abs(n[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0], n)); return [x, cross(n, x)]; };
const nudge = (n, i, j) => { const [x, y] = sides(n); return unit(add(add(n, x, i), y, j)); };

// The 24 ways one square board can sit against another.
const TURNS = [];
for (const i of [0, 1, 2]) for (const j of [0, 1, 2]) if (i !== j) for (const a of [1, -1]) for (const b of [1, -1]) {
  const x = [0, 0, 0], y = [0, 0, 0]; x[i] = a; y[j] = b; TURNS.push([...x, ...y, ...cross(x, y)]);
}

function invert(m) {
  const n = m.length, a = m.map((r, i) => [...r, ...r.map((_, j) => +(i === j))]);
  for (let i = 0; i < n; i++) {
    let p = i; for (let k = i + 1; k < n; k++) if (Math.abs(a[k][i]) > Math.abs(a[p][i])) p = k;
    [a[i], a[p]] = [a[p], a[i]]; const d = a[i][i] || 1e-300; for (let j = i; j < 2 * n; j++) a[i][j] /= d;
    for (let k = 0; k < n; k++) if (k !== i && a[k][i]) { const f = a[k][i]; for (let j = i; j < 2 * n; j++) a[k][j] -= f * a[i][j]; }
  }
  return a.map((r) => r.slice(n));
}
// Least squares with what is known beforehand among the residuals. f(x) gives residuals in units of their expected error.
function solve(f, x0) {
  let x = x0.slice(), r = f(x), cost = dotn(r, r), damp = 1e-3, H;
  for (let turn = 0; turn < 40; turn++) {
    const J = x.map((_, i) => { const y = x.slice(), h = 1e-6 * Math.max(1, Math.abs(x[i])); y[i] += h; const q = f(y); return q.map((v, k) => (v - r[k]) / h); });
    H = J.map((a) => J.map((b) => dotn(a, b))); const g = J.map((a) => dotn(a, r)); let better = false;
    for (let k = 0; k < 8; k++) {
      const M = invert(H.map((row, i) => row.map((v, j) => v * (i === j ? 1 + damp : 1)))), y = x.map((v, i) => v - dotn(M[i], g)), q = f(y), c = dotn(q, q);
      if (c < cost) { better = cost - c > 1e-7 * cost; x = y; r = q; cost = c; damp = Math.max(1e-9, damp / 5); break; }
      damp *= 6;
    }
    if (!better) break;
  }
  return { x, cost, cov: invert(H) };
}
const dotn = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
// How uncertain g(x) is, given the uncertainty of x.
const spreadOf = (g, x, cov) => { const g0 = g(x), d = x.map((v, i) => { const y = x.slice(); y[i] += 1e-5 * Math.max(1, Math.abs(v)); return wrap180(g(y) - g0) / (1e-5 * Math.max(1, Math.abs(v))); }); return Math.sqrt(Math.max(0, dotn(d, cov.map((r) => dotn(r, d))))); };

// Which way is up in the sensors, height of axis 1, and its roll: how far "up" has gone round axis 1 from a fixed mark.
const upFrom = (a, cal) => unit(add(a, cal.bias, -1));
const heading = (up, n, field) => { const north = unit(across(field, up)), east = cross(north, up), h = across(n, up); return Math.atan2(dot(h, east), dot(h, north)) / D; };

// The tilt sensor. stills: readings with the mount held still in different ways. stops: { a1, a } from the turn of axis 1.
function fitTilt(stills, stops) {
  // Expected errors in g: 4 mg for a reading held by hand, 2 mg for one on the motor. Chips are out by up to 60 mg and 3%.
  const make = (n0, p0) => {
    const parts = (x) => ({ bias: x.slice(0, 3), scale: 1 + x[3], n: nudge(n0, x[4], x[5]), p: nudge(p0, x[6], x[7]) });
    const f = (x) => {
      const { bias, scale, n, p } = parts(x), out = [bias[0] / 0.06, bias[1] / 0.06, bias[2] / 0.06, x[3] / 0.03];
      for (const a of stills) out.push((size(add(a, bias, -1)) - scale) / 0.004);
      for (const s of stops) { const g = spin(p, n, s.a1 - stops[0].a1); for (let i = 0; i < 3; i++) out.push((s.a[i] - bias[i] - scale * g[i]) / 0.002); }
      return out;
    };
    return { parts, f };
  };
  let best = null; const p0 = unit(stops[0].a);
  // Axis 1 may lie along any side of the board. Two rounds, because a step of the fit is only good for small angles.
  for (const n0 of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
    let n = n0, p = p0, x = Array(8).fill(0), fit, m;
    for (let k = 0; k < 4; k++) { m = make(n, p); fit = solve(m.f, x); const q = m.parts(fit.x); n = q.n; p = q.p; x = [...fit.x.slice(0, 4), 0, 0, 0, 0]; }
    m = make(n, p); fit = solve(m.f, x);
    if (!best || fit.cost < best.fit.cost) best = { fit, m, ...m.parts(fit.x) };
  }
  const loose = Math.max(1, Math.sqrt(best.fit.cost / Math.max(1, stills.length + 3 * stops.length - 4))), [e1, e2] = sides(best.n), at = stops[0].a;
  const spread = (g) => spreadOf((x) => { const q = best.m.parts(x), up = upFrom(at, q); return g(up, q.n); }, best.fit.x, best.fit.cov) * loose;
  return { bias: best.bias, scale: best.scale, n: best.n, misfit: loose, sure: { alt: spread((up, n) => Math.asin(dot(up, n)) / D), level: spread((up) => Math.atan2(dot(up, e2), dot(up, e1)) / D) } };
}

// The compass. moves: { a, m } while the mount is moved by hand and during the stops of axis 1.
function fitCompass(moves, tilt, field, at) {
  const sinDip = Math.sin(field.dip * D), list = moves.map((s) => ({ up: upFrom(s.a, tilt), m: s.m })), mid = [0, 1, 2].map((i) => { const v = list.map((s) => s.m[i]); return (Math.max(...v) + Math.min(...v)) / 2; });
  const w = Math.sqrt(Math.max(1, list.length / 40)); // many readings of the same few places do not add up to more certainty
  const make = (turn) => {
    const parts = (x) => ({ off: x.slice(0, 3), strength: field.strength * (1 + x[3]), see: (m) => twist(mul(turn, add(m, x, -1).slice(0, 3)), x.slice(4, 7)) });
    const f = (x) => {
      const p = parts(x), out = [x[3] / 0.15, x[4] / 0.09, x[5] / 0.09, x[6] / 0.09, x[7] / 0.05];
      for (const s of list) { const b = p.see(s.m), z = size(b); out.push((z / p.strength - 1) / 0.02 / w, (dot(b, s.up) / p.strength + sinDip + x[7]) / 0.02 / w); }
      return out;
    };
    return { parts, f, turn };
  };
  // The strength fit alone does not care how the boards sit, so it starts every way of sitting from the same centre.
  const ball = solve((x) => [x[3] / 0.15, ...list.map((s) => (size(add(s.m, x.slice(0, 3), -1)) / (field.strength * (1 + x[3])) - 1) / 0.02 / w)], [...mid, 0]);
  const tries = TURNS.map((turn) => { const m = make(turn), x = [...ball.x, 0, 0, 0, 0], r = m.f(x); return { m, x, cost: dotn(r, r) }; }).sort((a, b) => a.cost - b.cost).slice(0, 6).map((t) => ({ ...t, fit: solve(t.m.f, t.x) })).sort((a, b) => a.fit.cost - b.fit.cost);
  const { m, fit } = tries[0], loose = Math.max(1, Math.sqrt(fit.cost / Math.max(1, (2 * list.length) / w ** 2 - 4))), up = upFrom(at.a, tilt);
  const own = spreadOf((x) => heading(up, tilt.n, m.parts(x).see(at.m)), fit.x, fit.cov) * loose;
  const p = m.parts(fit.x), scatter = Math.sqrt(list.reduce((s, q) => s + (size(p.see(q.m)) / p.strength - 1) ** 2, 0) / list.length);
  // When another way of sitting fits nearly as well, the direction could be plain wrong.
  const rival = tries.slice(1).find((t) => t.fit.cost < fit.cost + 12 && Math.abs(wrap180(heading(up, tilt.n, t.m.parts(t.fit.x).see(at.m)) - heading(up, tilt.n, p.see(at.m)))) > 15);
  return { off: p.off, strength: p.strength, turn: m.turn, twist: fit.x.slice(4, 7), scatter, sure: rival ? 90 : Math.hypot(own, tilt.sure.level * Math.tan(field.dip * D), tilt.sure.alt * 0.5) };
}

export function calibrate(stills, moves, stops, field) {
  const turned = Math.max(...stops.map((s) => s.a1)) - Math.min(...stops.map((s) => s.a1)), far = Math.max(...stops.map((s) => separation(unit(s.a), unit(stops[0].a))));
  if (turned < 15) throw new Error("Axis 1 has to turn further for this. Check its travel limits");
  if (far < turned * 0.12) throw new Error("The tilt sensor hardly changed while axis 1 turned. It has to sit in the part that turns with axis 1, and axis 1 must not point straight up");
  const tilt = fitTilt(stills, stops), cal = { ...tilt, sure: { ...tilt.sure } };
  if (tilt.misfit > 12) throw new Error("The tilt readings do not fit together. Check that the sensor is fixed firmly and that axis 1 really turned");
  if (field && stops.every((s) => s.m) && moves.length > 20) {
    cal.compass = fitCompass([...moves, ...stops], cal, field, stops[0]); cal.sure.az = cal.compass.sure;
    // Turning axis 1 must not change where it points. If the compass says it does, the motors disturb it.
    const az = stops.map((s) => heading(upFrom(s.a, cal), cal.n, seen(cal, s.m))); cal.compass.drift = Math.max(...az.map((x) => Math.abs(wrap180(x - az[0]))));
  }
  return cal;
}
const seen = (cal, m) => twist(mul(cal.compass.turn, add(m, cal.compass.off, -1)), cal.compass.twist);

// How axis 1 stands, from one reading { a, m }. taught holds what stars or a level showed: { alt, az, side, level }.
// "level" in the answer is how far axis 1 has to turn until the tube side is straight on top.
export function stance(cal, s, field, taught = {}) {
  const n = cal.n, up = upFrom(s.a, cal), top = unit(across(up, n)), side = taught.side ?? nearestSide(n, top), x = unit(across(sideVec(side), n)), now = Math.atan2(dot(top, cross(n, x)), dot(top, x)) / D;
  const out = { alt: Math.asin(Math.max(-1, Math.min(1, dot(up, n)))) / D + (taught.alt || 0), side, turned: now, level: wrap180((taught.level ?? 0) - now), pull: size(add(s.a, cal.bias, -1)) / cal.scale };
  if (s.m && cal.compass && field) { const b = seen(cal, s.m); out.az = wrap180(heading(up, n, b) + field.declination + (taught.az || 0)); out.force = size(b) / cal.compass.strength; out.dip = Math.asin(-dot(unit(b), up)) / D; }
  return out;
}
const sideVec = (i) => { const v = [0, 0, 0]; v[i >> 1] = i & 1 ? -1 : 1; return v; };
const nearestSide = (n, up) => [0, 1, 2, 3, 4, 5].reduce((m, i) => (dot(sideVec(i), up) > dot(sideVec(m), up) ? i : m), 0);

// Learns what is left of the errors from the true height, direction and level of axis 1. Leave out what is not known.
export function teach(cal, s, field, truth, taught = {}) {
  const now = stance(cal, s, field, { ...taught, alt: 0, az: 0 }), out = { ...taught };
  if (truth.alt != null) out.alt = truth.alt - now.alt;
  if (truth.level != null) { out.side = now.side; out.level = wrap180(now.turned + truth.level); }
  if (truth.az != null && now.az != null) out.az = wrap180(truth.az - now.az);
  return out;
}
