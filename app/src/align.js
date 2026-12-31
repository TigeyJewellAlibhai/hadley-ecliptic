// Works out how the mount sits under the sky from stars the user has centred.
// Each observation is { e, a1, a2 }: the star's hour angle frame vector and the axis angles.
import { D, dot, mul, mulT, separation, horizonMatrix, fromAltAz, toAltAz, wrap180 } from "./astro.js";

export const axisVec = (a1, a2) => [Math.cos(a2 * D) * Math.cos(a1 * D), -Math.cos(a2 * D) * Math.sin(a1 * D), Math.sin(a2 * D)];

// First guess: a level alt-az base, or an equatorial one pointed exactly at the pole.
export function defaultModel(mount, place) {
  const c = Math.cos(place.lon * D), s = Math.sin(place.lon * D);
  return { r: mount === "altaz" ? horizonMatrix(place) : [c, s, 0, -s, c, 0, 0, 0, 1], z: 0, q: 1 };
}

export function skyToAxes(model, e) {
  const m = mul(model.r, e);
  return { a1: Math.atan2(-m[1], m[0]) / D, a2: Math.asin(Math.max(-1, Math.min(1, m[2]))) / D + model.z };
}
export const axesToVec = (model, a1, a2) => mulT(model.r, axisVec(a1, a2 - model.z));

// Every axis setting inside the limits that points at e, nearest to ref first.
export function settings(model, e, cfg, ref) {
  const t = skyToAxes(model, e), out = [];
  for (const [p, q] of [[t.a1, t.a2], [t.a1 + 180, 180 - t.a2 + 2 * model.z]])
    for (let j = -2; j <= 2; j++) for (let k = -1; k <= 1; k++) {
      const a1 = p + 360 * j, a2 = q + 360 * k;
      if (a1 >= cfg.min1 && a1 <= cfg.max1 && a2 >= cfg.min2 && a2 <= cfg.max2) out.push({ a1, a2, cost: Math.max(Math.abs(a1 - ref.a1), Math.abs(a2 - ref.a2)) });
    }
  return out.sort((a, b) => a.cost - b.cost);
}

// How well turning and tilting the tripod can centre something, on an equatorial mount. Turning moves it by the cosine of its height,
// tilting north-south moves it up or down by the cosine of its direction. "side": due east or west tilting does little. "high": near overhead turning does little.
export function tripodSpot({ alt, az }) {
  if (alt > 60) return "high";
  return Math.abs(Math.cos(az * D)) < Math.SQRT1_2 ? "side" : alt < 30 ? "low" : "good";
}

// How much a next star would help, given the stars centred so far (obs). Returns a function of a direction e and the axis angles there:
// the pointing error to expect over the whole sky, in degrees, once a star there is centred as well.
// The unknowns are a small turn of the mount and the zero of axis 2, the same ones that solve() works out.
export function nextError(obs, model, place, cfg) {
  const rows = (a1, a2) => { // how the direction (a1, a2) shifts with each unknown
    const b = a2 - model.z, [x, y, w] = axisVec(a1, b), s = Math.sin(b * D);
    return [[0, w, -y, -s * Math.cos(a1 * D)], [-w, 0, x, s * Math.sin(a1 * D)], [y, -x, 0, Math.cos(b * D)]];
  };
  const add = (H, J, f) => { for (const r of J) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) H[i][j] += f * r[i] * r[j]; return H; };
  const zero = () => [0, 1, 2, 3].map(() => [0, 0, 0, 0]), CENTRED = 1 / 0.05 ** 2, h = horizonMatrix(place), sky = zero();
  let n = 0;
  for (let alt = 25; alt < 90; alt += 15) for (let az = 0; az < 360; az += 20 / Math.cos(alt * D)) {
    const at = settings(model, mulT(h, fromAltAz(az, alt)), cfg, { a1: 0, a2: 0 })[0]; if (at) { add(sky, rows(at.a1, at.a2), 1); n++; }
  }
  const known = zero(); known[3][3] = 1 / ZERO2_SIGMA ** 2; for (let i = 0; i < 3; i++) known[i][i] = 1 / 20 ** 2; // hardly anything is taken for granted about how the mount stands
  for (const o of obs) add(known, rows(o.a1, o.a2), CENTRED);
  return ({ a1, a2 }) => { // the trace of (information)^-1 * sky
    const H = add(known.map((r) => [...r]), rows(a1, a2), CENTRED), B = sky.map((r) => [...r]);
    for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) if (k !== i) { const f = H[k][i] / H[i][i]; for (let j = 0; j < 4; j++) { H[k][j] -= f * H[i][j]; B[k][j] -= f * B[i][j]; } }
    return Math.sqrt([0, 1, 2, 3].reduce((t, i) => t + B[i][i] / H[i][i], 0) / Math.max(1, n));
  };
}

// The part of the sky to take the next star from: a function of azimuth and altitude that is above 0 inside it. ref: the axis angles now.
// The first star on an equatorial mount goes where the tripod can centre it, any later one where it helps the pointing most.
export const LOWEST = 25, HIGHEST = 75;
export function goodSpots(obs, model, mount, place, cfg, ref) {
  const h = horizonMatrix(place), at = (az, alt) => settings(model, mulT(h, fromAltAz(az, alt)), cfg, ref)[0];
  if (!obs.length) {
    if (mount === "altaz") return null;
    const pole = fromAltAz(place.lat < 0 ? 180 : 0, Math.abs(place.lat)); // close to the pole a star says little about how far axis 1 has turned
    return (az, alt) => (at(az, alt) ? Math.min(45 - Math.abs(wrap180(2 * az)) / 2, alt - 30, 60 - alt, separation(fromAltAz(az, alt), pole) - 10) : -5);
  }
  const error = nextError(obs, model, place, cfg), spot = (az, alt) => { const a = at(az, alt); return a ? error(a) : Infinity; };
  let best = Infinity; for (let alt = LOWEST; alt <= HIGHEST; alt += 5) for (let az = 0; az < 360; az += 10) best = Math.min(best, spot(az, alt));
  const most = best * (obs.length === 1 ? 1.5 : 1.15); // the third star and later ones matter less, and nearly anywhere
  return (az, alt) => (alt < LOWEST || alt > HIGHEST ? -1 : Math.max(-1, (most - spot(az, alt)) / best));
}

// Best rotation taking the e vectors onto the m vectors (Horn's quaternion method).
function bestRotation(pairs) {
  const S = Array(9).fill(0);
  for (const [e, m, w = 1] of pairs) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i * 3 + j] += w * e[i] * m[j];
  const [xx, xy, xz, yx, yy, yz, zx, zy, zz] = S;
  const a = [[xx + yy + zz, yz - zy, zx - xz, xy - yx], [yz - zy, xx - yy - zz, xy + yx, zx + xz], [zx - xz, xy + yx, -xx + yy - zz, yz + zy], [xy - yx, zx + xz, yz + zy, -xx - yy + zz]];
  const v = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => +(i === j)));
  for (let sweep = 0; sweep < 30; sweep++) { // Jacobi eigenvalues
    let off = 0;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 4; q++) {
      off += a[p][q] ** 2;
      if (Math.abs(a[p][q]) < 1e-18) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = (th < 0 ? -1 : 1) / (Math.abs(th) + Math.hypot(th, 1)), c = 1 / Math.hypot(t, 1), s = t * c;
      for (let k = 0; k < 4; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
      for (let k = 0; k < 4; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
      for (let k = 0; k < 4; k++) { const x = v[k][p], y = v[k][q]; v[k][p] = c * x - s * y; v[k][q] = s * x + c * y; }
    }
    if (off < 1e-26) break;
  }
  const b = [0, 1, 2, 3].reduce((m, i) => (a[i][i] > a[m][m] ? i : m), 0), [w, x, y, z] = v.map((row) => row[b]);
  return [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
}

function golden(f, lo, hi, tol) {
  const g = (Math.sqrt(5) - 1) / 2;
  let a = hi - g * (hi - lo), b = lo + g * (hi - lo), fa = f(a), fb = f(b);
  while (hi - lo > tol) {
    if (fa < fb) { hi = b; b = a; fb = fa; a = hi - g * (hi - lo); fa = f(a); } else { lo = a; a = b; fa = fb; b = lo + g * (hi - lo); fb = f(b); }
  }
  return (lo + hi) / 2;
}
function minimise(f, range, steps, tol) { // coarse scan, then refine
  let best = 0, fb = Infinity;
  for (let i = -steps; i <= steps; i++) { const x = (range * i) / steps, y = f(x); if (y < fb) { fb = y; best = x; } }
  return golden(f, best - range / steps, best + range / steps, tol);
}

const ZERO2_SIGMA = 3; // degrees: how far the start position is likely to be off on axis 2
function solve(obs, prior) {
  const at = (z) => {
    const pairs = obs.map((o) => [o.e, axisVec(o.a1, o.a2 - z)]);
    if (obs.length === 1) { // one star leaves the turn about it open, so lean on the expected tilt
      const m = mul(prior.r, obs[0].e), a = axisVec(obs[0].a1, obs[0].a2 - z), spin = Math.atan2(-a[1], a[0]) - Math.atan2(-m[1], m[0]);
      const pole = mulT(prior.r, [0, 0, 1]), x = mulT(prior.r, [1, 0, 0]);
      pairs.push([pole, [0, 0, 1], 1e3], [x, [Math.cos(spin), -Math.sin(spin), 0], 1]);
    }
    const r = bestRotation(pairs), res = obs.map((o) => separation(mul(r, o.e), axisVec(o.a1, o.a2 - z)));
    return { r, res, ss: res.reduce((s, x) => s + x * x, 0) };
  };
  // Residuals are weighed at about 0.05 degrees, the accuracy of centring by eye.
  const z = minimise((x) => at(x).ss / 0.0025 + (x / ZERO2_SIGMA) ** 2, 20, 40, 1e-6), s = at(z);
  return { r: s.r, z, q: 2, residuals: s.res, rms: Math.sqrt(s.ss / obs.length) };
}

export function fit(obs, mount, place) {
  const prior = defaultModel(mount, place), model = solve(obs, prior);
  model.stars = obs.length;
  if (obs.length >= 2) {
    // Direction of axis 1 on the sky, compared with where it ought to point.
    const axis = mulT(model.r, [0, 0, 1]), h = horizonMatrix(place), up = mount === "altaz" ? [0, 0, 1] : mul(h, [0, 0, 1]);
    const n = mul(h, axis), flip = place.lat < 0 && mount !== "altaz" ? -1 : 1;
    const have = toAltAz(n.map((x) => x * flip)), want = toAltAz(up.map((x) => x * flip));
    model.tilt = separation(n, up);
    if (mount !== "altaz") { model.poleAlt = have.alt - want.alt; model.poleAz = wrap180(have.az - want.az); }
  }
  return model;
}

// Looks for wiring or gearing mistakes that explain a poor fit. Gearing needs four stars.
export function diagnose(obs, mount, place, cfg) {
  if (obs.length < 2) return [];
  const prior = defaultModel(mount, place), base = solve(obs, prior), found = [];
  // From the pole, a reversed declination axis looks just like axis 1 being half a turn out.
  if (mount !== "altaz" && separation(mulT(base.r, [1, 0, 0]), mulT(prior.r, [1, 0, 0])) > 120)
    return [{ kind: "direction", text: "Axis 2 seems to turn the wrong way, or axis 1 started half a turn away from the start position. Check both, then align again." }];
  if (obs.length < 3) return [];
  if (base.rms < 0.15) return [];
  const home = [cfg.home1, cfg.home2];
  const change = (s1, s2) => solve(obs.map((o) => ({ e: o.e, a1: home[0] + (o.a1 - home[0]) * s1, a2: home[1] + (o.a2 - home[1]) * s2 })), prior).rms;
  for (const [s1, s2, text] of [[-1, 1, "Axis 1 seems to turn the wrong way. Try switching its direction in Settings."], [1, -1, "Axis 2 seems to turn the wrong way. Try switching its direction in Settings."], [-1, -1, "Both axes seem to turn the wrong way. Try switching both directions in Settings."]])
    if (change(s1, s2) < base.rms * 0.2) found.push({ kind: "direction", text });
  if (!found.length && obs.length >= 4) {
    let s1 = 1, s2 = 1;
    for (let i = 0; i < 6; i++) { s1 += minimise((d) => change(s1 + d, s2), 0.15 / (i + 1), 6, 1e-5); s2 += minimise((d) => change(s1, s2 + d), 0.15 / (i + 1), 6, 1e-5); }
    if (change(s1, s2) < base.rms * 0.35 && Math.max(Math.abs(s1 - 1), Math.abs(s2 - 1)) > 0.003)
      found.push({ kind: "gearing", steps1: cfg.steps1 / s1, steps2: cfg.steps2 / s2, text: `The stars fit much better with ${(cfg.steps1 / s1).toFixed(0)} steps per degree on axis 1 and ${(cfg.steps2 / s2).toFixed(0)} on axis 2.` });
  }
  if (!found.length) found.push({ kind: "poor", text: "The stars do not agree with each other. One may have been the wrong star, or something slipped. Remove the worst one and try again." });
  return found;
}

export function separationOk(e, obs) { return obs.every((o) => { const s = separation(e, o.e); return s > 15 && s < 165; }); }
export { dot };
