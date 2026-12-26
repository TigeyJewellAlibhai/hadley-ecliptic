// Artificial satellites: where they are, when they pass, and what following one asks of the mount.
// The orbits come from CelesTrak as CSV. They are good for a few days, then the timing drifts by seconds.
import { json2satrec, propagate, gstime, eciToEcf, geodeticToEcf } from "satellite.js";
import { D, dot, mul, mulT, horizonMatrix, toAltAz, fromAltAz, refraction, hourVecToSky, sun, separation } from "./astro.js";
import { skyToAxes } from "./align.js";

export const FAMOUS = { 25544: "International Space Station", 48274: "Tiangong space station", 20580: "Hubble Space Telescope" };
const EARTH = 6371, xyz = (o) => [o.x, o.y, o.z], tidy = (s) => s.trim().replace(/\s+/g, " ");

export function parseOrbits(csv) {
  const [head, ...rows] = csv.trim().split(/\r?\n/), keys = head.split(","), out = [];
  for (const row of rows) {
    const o = Object.fromEntries(row.split(",").map((v, i) => [keys[i], v])), id = Number(o.NORAD_CAT_ID);
    if (!id || !o.EPOCH) continue;
    try { const rec = json2satrec(o); if (!rec.error) out.push({ key: `n${id}`, sat: id, name: FAMOUS[id] || tidy(o.OBJECT_NAME), sub: `Satellite${FAMOUS[id] ? `, ${tidy(o.OBJECT_NAME)}` : ""}`, rec, epoch: Date.parse(`${o.EPOCH.replace(/Z$/, "")}Z`) }); } catch { /* skip a damaged line */ }
  }
  return out;
}
// Other parts of the same station carry their own entries on the same orbit. One mark is enough.
export function mergeOrbits(...lists) {
  const seen = new Map(); for (const s of lists.flat()) if (!seen.has(s.sat)) seen.set(s.sat, s);
  const all = [...seen.values()].sort((a, b) => !!FAMOUS[b.sat] - !!FAMOUS[a.sat]), kept = [];
  for (const s of all) { const docked = kept.some((k) => FAMOUS[k.sat] && k.sat !== 20580 && Math.abs(k.rec.inclo - s.rec.inclo) < 2e-4 && Math.abs(k.rec.no - s.rec.no) < 2e-6 && Math.abs(k.rec.nodeo - s.rec.nodeo) < 0.02); if (!docked) kept.push(s); }
  return kept;
}

const sunAt = (date) => sun(date, { lat: 0, lon: 0 }).vec; // towards the Sun, in the frame that turns with the Earth
// Where a satellite appears: height and direction, position of date, distance, and whether the Sun lights it.
export function look(s, date, place, toSun = sunAt(date)) {
  const p = propagate(s.rec, date)?.position; if (!p || !Number.isFinite(p.x)) return null;
  const e = xyz(eciToEcf(p, gstime(date))), o = xyz(geodeticToEcf({ latitude: place.lat * D, longitude: place.lon * D, height: 0 })), d = e.map((x, i) => x - o[i]), range = Math.hypot(...d);
  const h = horizonMatrix(place), t = toAltAz(mul(h, d.map((x) => x / range))), v = mulT(h, fromAltAz(t.az, t.alt + refraction(t.alt)));
  const along = dot(e, toSun), lit = along > 0 || Math.hypot(...e) ** 2 - along ** 2 > EARTH ** 2;
  return { ...hourVecToSky(v, date), vec: v, alt: t.alt, az: t.az, range, height: Math.hypot(...e) - EARTH, lit };
}

// Passes higher than "low" degrees that start within the given hours. "seen" means lit by the Sun in a dark sky.
export function passes(s, from, hours, place, low = 10) {
  const out = [], step = 20000, end = from.getTime() + hours * 3600000; let cur = null;
  for (let t = from.getTime(); t < end || cur; t += step) {
    const date = new Date(t), l = look(s, date, place); if (!l || t > end + 3600000) break;
    if (l.alt > low) {
      cur ??= { start: date, peak: -90, seen: false, ongoing: t === from.getTime() };
      const dark = l.lit && sun(date, place).alt < -5;
      if (l.alt > cur.peak) Object.assign(cur, { peak: l.alt, peakAt: date, peakAz: l.az });
      if (dark) { cur.seen = true; cur.seenFrom ??= date; cur.seenTo = date; }
      cur.end = date;
    } else if (cur) { out.push(cur); cur = null; }
  }
  return out;
}

const near = (x, ref, turn = 360) => x + turn * Math.round((ref - x) / turn);
// The axis angles that stay with one side of the mount, from "start" on.
function trace(model, cfg, s, from, to, place, flip) {
  const pts = []; let last = null;
  for (let t = from; t <= to; t += 1000) {
    const l = look(s, new Date(t), place); if (!l) break;
    const p = skyToAxes(model, l.vec), two = [[p.a1, p.a2], [p.a1 + 180, 180 - p.a2 + 2 * model.z]];
    let a;
    if (last) a = two.map(([x, y]) => [near(x, last[0]), near(y, last[1])]).sort((u, v) => Math.max(Math.abs(u[0] - last[0]), Math.abs(u[1] - last[1])) - Math.max(Math.abs(v[0] - last[0]), Math.abs(v[1] - last[1])))[0];
    else a = [near(two[flip][0], (cfg.min1 + cfg.max1) / 2), near(two[flip][1], (cfg.min2 + cfg.max2) / 2)];
    pts.push({ t, a1: a[0], a2: a[1], alt: l.alt, vec: l.vec }); last = a;
  }
  return pts;
}
// How a pass looks to the mount. Picks the longest stretch inside the limits, on either side of the mount, then the slower
// one. It may begin after the pass does. "whole" means that it runs to the end of the pass.
export function planPass(model, cfg, s, from, to, place) {
  const plans = [];
  for (const flip of [0, 1]) {
    const pts = trace(model, cfg, s, from, to, place, flip);
    for (const j of [-360, 0, 360]) for (const k of [-360, 0, 360]) {
      let run = [];
      const done = (whole) => { if (run.length > 1) plans.push({ pts: run, whole }); run = []; };
      for (const p of pts) { const q = { ...p, a1: p.a1 + j, a2: p.a2 + k }; if (q.a1 >= cfg.min1 && q.a1 <= cfg.max1 && q.a2 >= cfg.min2 && q.a2 <= cfg.max2) run.push(q); else done(false); }
      done(true);
    }
  }
  for (const p of plans) {
    p.seconds = p.pts.length - 1; p.fast = p.behind = 0;
    for (let i = 1; i < p.pts.length; i++) { const v = Math.max(Math.abs(p.pts[i].a1 - p.pts[i - 1].a1), Math.abs(p.pts[i].a2 - p.pts[i - 1].a2)); p.fast = Math.max(p.fast, v); if (v > cfg.maxrate * 0.95) p.behind++; }
  }
  const best = plans.sort((a, b) => b.seconds - 3 * b.behind - (a.seconds - 3 * a.behind) || a.fast - b.fast)[0]; if (!best) return null;
  best.sun = Math.min(...best.pts.map((p) => separation(p.vec, sun(new Date(p.t), place).vec)));
  return best;
}
