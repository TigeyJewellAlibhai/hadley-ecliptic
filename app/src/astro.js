// Sky positions. Angles are degrees, times are JavaScript Dates.
// Frames: J2000 equator -> equator of date -> Greenwich hour angle frame (see firmware/src/mount_core.h).
import * as A from "astronomy-engine";

export const D = Math.PI / 180;
export const mod360 = (x) => ((x % 360) + 360) % 360;
export const wrap180 = (x) => mod360(x + 180) - 180;
const clamp = (x) => Math.max(-1, Math.min(1, x));

export const vec = (lon, lat) => [Math.cos(lat * D) * Math.cos(lon * D), Math.cos(lat * D) * Math.sin(lon * D), Math.sin(lat * D)];
export const mul = (m, v) => [0, 3, 6].map((i) => m[i] * v[0] + m[i + 1] * v[1] + m[i + 2] * v[2]);
export const mulT = (m, v) => [0, 1, 2].map((i) => m[i] * v[0] + m[i + 3] * v[1] + m[i + 6] * v[2]);
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const matmul = (a, b) => [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => a[i * 3] * b[j] + a[i * 3 + 1] * b[j + 3] + a[i * 3 + 2] * b[j + 6]));
export const separation = (a, b) => 2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2)) / D;

// Must match gmstDeg() in the firmware.
export const gmst = (date) => mod360(280.46061837 + 360.98564736629 * (date.getTime() / 86400000 - 10957.5));

// Rotation from J2000 to the equator of date, as rows.
export function precession(date) {
  const r = A.Rotation_EQJ_EQD(date).rot; // r[source][target]
  return [0, 1, 2].flatMap((t) => [0, 1, 2].map((s) => r[s][t]));
}
export function ofDate(ra, dec, date) {
  const v = mul(precession(date), vec(ra, dec));
  return { ra: mod360(Math.atan2(v[1], v[0]) / D), dec: Math.asin(clamp(v[2])) / D };
}

// Unit vector in the Greenwich hour angle frame for a position of date.
export function hourVec(ra, dec, date) {
  const h = (gmst(date) - ra) * D, d = dec * D;
  return [Math.cos(d) * Math.cos(h), -Math.cos(d) * Math.sin(h), Math.sin(d)];
}
export function hourVecToSky(v, date) {
  return { ra: mod360(gmst(date) - Math.atan2(-v[1], v[0]) / D), dec: Math.asin(clamp(v[2])) / D };
}
// Rotation from the hour angle frame to north / west / up at a place on Earth.
export function horizonMatrix({ lat, lon }) {
  const sl = Math.sin(lat * D), cl = Math.cos(lat * D), so = Math.sin(lon * D), co = Math.cos(lon * D);
  return [-sl * co, -sl * so, cl, so, -co, 0, cl * co, cl * so, sl];
}
export const toAltAz = (n) => ({ az: mod360(Math.atan2(-n[1], n[0]) / D), alt: Math.asin(clamp(n[2])) / D });
export const fromAltAz = (az, alt) => { const v = vec(az, alt); return [v[0], -v[1], v[2]]; };

// Degrees the atmosphere lifts an object at this true altitude (Saemundsson).
export const refraction = (alt) => (alt < -2 ? 0 : 1.02 / Math.tan((alt + 10.3 / (alt + 5.11)) * D) / 60);

export function altAz(ra, dec, date, place) {
  return toAltAz(mul(horizonMatrix(place), hourVec(ra, dec, date)));
}
// Where the object appears to be once refraction is included. This is what the scope must point at.
export function apparent(ra, dec, date, place) {
  const h = horizonMatrix(place), t = toAltAz(mul(h, hourVec(ra, dec, date)));
  const e = mulT(h, fromAltAz(t.az, t.alt + refraction(t.alt)));
  return { vec: e, ...hourVecToSky(e, date), alt: t.alt, az: t.az };
}

export const BODIES = ["Moon", "Mercury", "Venus", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"];
export function body(name, date, place) { // "Sun" works too
  const obs = new A.Observer(place.lat, place.lon, 0);
  const at = (d) => { const e = A.Equator(name, d, obs, true, true); return { ra: e.ra * 15, dec: e.dec }; };
  const p = at(date), q = at(new Date(date.getTime() + 3600000));
  return { ...p, dra: wrap180(q.ra - p.ra), ddec: q.dec - p.dec, mag: A.Illumination(name, date).mag };
}
export function illumination(name, date) { const i = A.Illumination(name, date); return { lit: i.phase_fraction, km: i.geo_dist * A.KM_PER_AU }; }
export function sun(date, place) {
  const e = A.Equator("Sun", date, new A.Observer(place.lat, place.lon, 0), true, true);
  const p = { ra: e.ra * 15, dec: e.dec };
  return { ...p, vec: hourVec(p.ra, p.dec, date), ...altAz(p.ra, p.dec, date, place) };
}

// Present position of a catalogue object: { ra, dec, dra, ddec } of date.
export function position(obj, date, place) {
  if (obj.body) return body(obj.body, date, place);
  return { ...ofDate(obj.ra, obj.dec, date), dra: 0, ddec: 0 };
}

export function riseSet(ra, dec, date, place) {
  const c = (Math.sin(-0.57 * D) - Math.sin(place.lat * D) * Math.sin(dec * D)) / (Math.cos(place.lat * D) * Math.cos(dec * D));
  const ha = wrap180(gmst(date) + place.lon - ra), hours = (deg) => mod360(deg) / 15.0410686, when = (h) => new Date(date.getTime() + h * 3600000), transit = when(hours(-ha));
  if (c <= -1) return { always: true, transit };
  if (c >= 1) return { never: true, transit };
  const H = Math.acos(c) / D;
  return { rise: when(hours(-H - ha)), set: when(hours(H - ha)), transit };
}

const pad = (n) => String(n).padStart(2, "0");
export function fmtRa(ra) { const s = Math.round(mod360(ra) * 240) % 86400; return `${pad(Math.floor(s / 3600))}h ${pad(Math.floor(s / 60) % 60)}m ${pad(s % 60)}s`; }
export function fmtDec(d) { const s = Math.round(Math.abs(d) * 3600); return `${d < 0 ? "−" : "+"}${pad(Math.floor(s / 3600))}° ${pad(Math.floor(s / 60) % 60)}′ ${pad(s % 60)}″`; }
export function fmtAngle(d) { const a = Math.abs(d); return a >= 1 ? `${a.toFixed(1)}°` : a * 60 >= 1 ? `${(a * 60).toFixed(1)}′` : `${Math.round(a * 3600)}″`; }
