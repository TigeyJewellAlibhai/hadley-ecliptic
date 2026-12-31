// Interactive sky map drawn on a canvas: stereographic, centred on an azimuth and altitude.
// Two looks: "real" is the view from where you stand, with solid ground and the brightness of the hour. "chart" shows
// every star at full strength, also those below the horizon.
import { D, vec, mul, matmul, precession, gmst, horizonMatrix, fromAltAz, toAltAz, mod360, dot } from "./astro.js";

const starColor = (bv) => (bv < 0 ? "#b9cdff" : bv < 0.4 ? "#e4ebff" : bv < 0.8 ? "#fff6e6" : bv < 1.3 ? "#ffdfb0" : "#ffc18a");
const KIND_COLOR = { Galaxy: "#d98f8f", "Open cluster": "#8fc7d9", "Globular cluster": "#d9c98f", "Planetary nebula": "#8fd9ac" };

// Sky and ground colours by height of the Sun: [Sun altitude, high sky, sky at the horizon, ground, share of star brightness]
const LIGHT = [
  [-18, [5, 7, 14], [27, 37, 54], [13, 15, 13], 1], [-12, [8, 13, 30], [36, 42, 62], [15, 17, 16], 0.95], [-6, [18, 32, 66], [112, 84, 88], [21, 23, 21], 0.75],
  [0, [34, 66, 112], [186, 132, 96], [34, 38, 30], 0.5], [8, [36, 84, 138], [112, 156, 190], [44, 54, 38], 0.4],
];
function light(sunAlt) {
  let i = 0; while (i < LIGHT.length - 2 && sunAlt > LIGHT[i + 1][0]) i++;
  const a = LIGHT[i], b = LIGHT[i + 1], f = Math.max(0, Math.min(1, (sunAlt - a[0]) / (b[0] - a[0]))), mix = (k) => a[k].map((x, j) => Math.round(x + (b[k][j] - x) * f));
  return { high: mix(1), low: mix(2), ground: mix(3), stars: a[4] + (b[4] - a[4]) * f };
}
const rgb = (c, a = 1) => `rgba(${c.join()},${a})`, shade = (c, f) => c.map((x) => Math.round(x * f));
// Magnitudes lost to the air at this altitude, compared with straight up.
const airDim = (sinAlt) => 0.2 * (1 / (sinAlt + 0.025 * Math.exp(-11 * sinAlt)) - 1);
// An imaginary low tree line, never more than 1 degree tall so that it hides nothing worth looking at.
const trees = (az) => { const s = (n, p) => Math.sin(az * D * n + p); return Math.max(0.05, 0.4 + 0.2 * s(7, 1) + 0.14 * s(23, 2) + 0.1 * s(71, 4) + 0.07 * Math.abs(s(240, 0)) + 0.05 * s(613, 3)); };

export class SkyMap {
  mode = "real"; sun = null;
  view = { az: 180, alt: 35, fov: 95, roll: 0 }; // roll: how far the screen is turned, only while it follows the phone
  following = false; onFree = null; asleep = false; // onFree: called when a finger drags the map away from what the phone points at
  layers = {}; sats = []; showers = []; // layers: { name: false } hides a kind. sats and showers: { key, name, ra, dec, ... }
  selected = null; scope = null; marks = []; planets = []; // marks: { ra, dec, text, done } of alignment stars used and suggested
  spots = null; // { from, step, rows }: a shaded part of the sky. rows[i][j] is above 0 inside it, at altitude from + i * step and azimuth j * step
  visibleHits = [];
  constructor(canvas, catalog, onSelect) {
    this.c = canvas; this.g = canvas.getContext("2d"); this.cat = catalog; this.onSelect = onSelect;
    this.starVec = catalog.stars.map((s) => vec(s[0], s[1]));
    this.dsoVec = catalog.dso.map((d) => vec(d[4], d[5]));
    this.lineVec = catalog.lines.map((l) => l.map(([a, b]) => vec(a, b)));
    this.labelVec = catalog.labels.map((l) => vec(l[1], l[2]));
    this.#input();
    new ResizeObserver(() => this.draw()).observe(canvas);
  }
  setSky(date, place) {
    // J2000 to north/west/up in one matrix. h = GMST - RA mirrors the axis, hence the sign on row 2.
    const t = gmst(date) * D, c = Math.cos(t), s = Math.sin(t);
    this.ofDateToHorizon = matmul(horizonMatrix(place), [c, s, 0, -s, c, 0, 0, 0, 1]);
    this.toHorizon = matmul(this.ofDateToHorizon, precession(date));
  }
  horizonOf(raDate, decDate) { return mul(this.ofDateToHorizon, vec(raDate, decDate)); }
  centre(raDate, decDate) { const p = toAltAz(this.horizonOf(raDate, decDate)); if (this.following) return this.draw(); this.view.az = p.az; this.view.alt = Math.max(this.mode === "real" ? 10 : -10, p.alt); this.draw(); }

  #camera() {
    const { az, fov } = this.view, alt = Math.abs(this.view.alt) < 0.3 ? 0.3 : this.view.alt, roll = (this.view.roll || 0) * D, c = Math.cos(roll), s = Math.sin(roll), f = // a level view would put the far horizon at infinity
      fromAltAz(az, alt), up0 = fromAltAz(az, alt + 90), r0 = fromAltAz(az + 90, 0), up = up0.map((x, i) => x * c + r0[i] * s), r = r0.map((x, i) => x * c - up0[i] * s);
    const w = this.c.clientWidth, h = this.c.clientHeight, k = Math.min(w, h) / (4 * Math.tan((fov / 4) * D));
    return (n, all) => { const z = dot(n, f); if (z < -0.6 && !all) return null; const q = (2 * k) / (1 + z); return [w / 2 + dot(n, r) * q, h / 2 - dot(n, up) * q]; };
  }
  draw() {
    if (!this.toHorizon || this.asleep) return;
    const { c, g, view } = this, w = c.clientWidth, h = c.clientHeight, dpr = devicePixelRatio || 1;
    if (!w || !h) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const P = this.#camera(), M = this.toHorizon, inside = (p, m = 20) => p && p[0] > -m && p[1] > -m && p[0] < w + m && p[1] < h + m;
    const real = this.mode === "real", L = real && light(this.sun?.alt ?? -90);
    this.sunAt = null; if (real) this.#air(P, w, h, L); else { g.fillStyle = "#070a10"; g.fillRect(0, 0, w, h); }
    const hits = [], on = (k) => this.layers[k] !== false; this.visibleHits = hits;
    const path = (pts) => { let pen = false, last = null; for (const p of pts) { if (!p || (last && Math.hypot(p[0] - last[0], p[1] - last[1]) > Math.max(w, h))) { pen = false; last = p; if (!p) continue; } pen ? g.lineTo(...p) : g.moveTo(...p); pen = true; last = p; } };

    // Writes a name that can be clicked like the thing it belongs to.
    const name = (t, x, y, obj) => { g.fillText(t, x, y); if (obj) { const wide = g.measureText(t).width; hits.push({ p: [x + (g.textAlign === "center" ? 0 : wide / 2), y - 4], wide: wide / 2, r: 6, obj }); } };
    if (this.sunAt) hits.push({ p: this.sunAt, r: 14, obj: { body: "Sun" } });
    else if (!real && this.sun) { const n = fromAltAz(this.sun.az, this.sun.alt), p = P(n); if (inside(p)) { g.globalAlpha = n[2] < 0 ? 0.3 : 1; g.fillStyle = "#fff1c4"; g.beginPath(); g.arc(p[0], p[1], 9, 0, 7); g.fill(); g.textAlign = "left"; g.font = "600 12px 'Segoe UI', system-ui, sans-serif"; name("Sun", p[0] + 13, p[1] + 4, n[2] > 0 && { body: "Sun" }); if (n[2] > 0) hits.push({ p, r: 14, obj: { body: "Sun" } }); g.globalAlpha = 1; } }
    // altitude and azimuth grid
    g.lineWidth = 1; g.strokeStyle = "rgba(130,150,180,.10)"; g.beginPath();
    for (let a = 30; a < 90; a += 30) path([...Array(73)].map((_, i) => P(fromAltAz(i * 5, a))));
    for (let a = 0; a < 360; a += 45) path([...Array(19)].map((_, i) => P(fromAltAz(a, i * 5))));
    g.stroke();
    if (this.spots) this.#shade(P, w, h);
    // constellations
    g.strokeStyle = "rgba(120,150,200,.28)"; g.beginPath();
    if (on("lines")) for (const l of this.lineVec) path(l.map((v) => P(mul(M, v))));
    g.stroke();
    g.font = "12px 'Segoe UI', system-ui, sans-serif"; g.textAlign = "center"; g.fillStyle = "rgba(140,165,205,.55)";
    if (view.fov > 25 && on("lines")) this.labelVec.forEach((v, i) => { const n = mul(M, v), p = P(n); if (n[2] > 0 && inside(p, 0)) g.fillText(this.cat.labels[i][0], ...p); });
    // stars
    const limit = view.fov > 100 ? 4.6 : view.fov > 60 ? 5.3 : 6.5, scale = Math.min(1.7, Math.sqrt(90 / view.fov)) * (real ? 1.2 : 1);
    g.textAlign = "left";
    if (on("stars")) for (let i = 0; i < this.starVec.length; i++) {
      const s = this.cat.stars[i]; if (s[2] > limit) break;
      const n = mul(M, this.starVec[i]); if (real && n[2] < 0) continue;
      const p = P(n); if (!inside(p)) continue;
      const mag = real ? s[2] + airDim(n[2]) : s[2]; if (mag > limit + 0.5) continue;
      const r = Math.max(0.55, (limit + 0.6 - mag) * 0.52) * scale;
      g.globalAlpha = n[2] < 0 ? 0.25 : Math.max(0.12, Math.min(1, 0.45 + (limit - mag) * 0.2)) * (real ? L.stars : 1);
      g.fillStyle = starColor(s[3]); g.beginPath(); g.arc(p[0], p[1], r, 0, 7); g.fill();
      if (s[4] && s[2] < (view.fov > 60 ? 1.8 : 3.4)) { g.globalAlpha *= 0.75; g.fillStyle = "#cfd6e2"; name(s[4], p[0] + r + 4, p[1] + 4, n[2] > 0 && { star: i }); }
      if (n[2] > 0) hits.push({ p, r: r + 4, obj: { star: i } });
    }
    // deep sky
    const dl = view.fov > 70 ? 7 : view.fov > 35 ? 9 : 12;
    for (let i = 0; i < this.dsoVec.length; i++) {
      const d = this.cat.dso[i]; if ((d[6] ?? 9) > dl || !on(d[3].startsWith("Galaxy") ? "galaxies" : /ebula$|remnant/.test(d[3]) ? "nebulae" : "clusters")) continue;
      const n = mul(M, this.dsoVec[i]), p = P(n); if (n[2] < 0 || !inside(p)) continue;
      g.globalAlpha = 0.85 * (real ? L.stars : 1); g.strokeStyle = KIND_COLOR[d[3]] || "#b9a3d6"; g.lineWidth = 1.3; g.beginPath();
      if (d[3].startsWith("Galaxy")) g.ellipse(p[0], p[1], 6, 3, -0.5, 0, 7); else if (d[3].includes("luster")) { g.setLineDash([2, 2]); g.arc(p[0], p[1], 5, 0, 7); } else g.rect(p[0] - 4, p[1] - 4, 8, 8);
      g.stroke(); g.setLineDash([]);
      if (view.fov < 60 || (d[6] ?? 9) < 5) { g.fillStyle = g.strokeStyle; name(d[0], p[0] + 9, p[1] + 4, { dso: i }); }
      hits.push({ p, r: 9, obj: { dso: i } });
    }
    // Moon and planets
    if (on("showers")) for (const s of this.showers) this.#radiant(P, s, real, inside, hits, name);
    if (on("sats")) for (const s of this.sats) {
      const n = this.horizonOf(s.ra, s.dec), p = P(n); if (n[2] < 0 || !inside(p)) continue;
      const q = s.next && P(this.horizonOf(s.next.ra, s.next.dec)); g.globalAlpha = s.lit ? 0.95 : 0.35; g.strokeStyle = g.fillStyle = s.lit ? "#7fe3e8" : "#8b97a3"; g.lineWidth = 1.2;
      if (q) { g.beginPath(); g.moveTo(...p); g.lineTo(...q); g.stroke(); }
      g.beginPath(); g.moveTo(p[0], p[1] - 4); g.lineTo(p[0] + 4, p[1]); g.lineTo(p[0], p[1] + 4); g.lineTo(p[0] - 4, p[1]); g.closePath(); g.fill();
      if (s.famous || view.fov < 45) name(s.name, p[0] + 8, p[1] - 5, { key: s.key });
      hits.push({ p, r: 11, obj: { key: s.key } });
    }
    if (on("planets")) for (const b of this.planets) {
      const n = this.horizonOf(b.ra, b.dec), p = P(n); if (!inside(p) || (real && n[2] < 0)) continue;
      g.globalAlpha = n[2] < 0 ? 0.3 : 1; g.fillStyle = b.body === "Moon" ? "#f4f0e2" : "#ffd27a"; g.beginPath(); g.arc(p[0], p[1], b.body === "Moon" ? 8 : 4.5, 0, 7); g.fill();
      g.font = "600 12px 'Segoe UI', system-ui, sans-serif"; name(b.body, p[0] + 11, p[1] + 4, n[2] > 0 && { body: b.body }); g.font = "12px 'Segoe UI', system-ui, sans-serif";
      if (n[2] > 0) hits.push({ p, r: 12, obj: { body: b.body } });
    }
    g.globalAlpha = 1;
    // ground: shade everything below the horizon
    if (real) this.#land(P, w, h, L); else this.#ground(P, w, h);
    g.textAlign = "center"; g.font = "600 14px Bahnschrift, 'Segoe UI', system-ui, sans-serif";
    ["N", "NE", "E", "SE", "S", "SW", "W", "NW"].forEach((t, i) => { const p = P(fromAltAz(i * 45, 0)); if (inside(p, 0)) { g.fillStyle = t.length === 1 ? "#f0b35a" : `rgba(240,179,90,${real ? 0.8 : 0.6})`; g.fillText(t, p[0], p[1] + 20); } });
    // selection, target and scope marks
    const at = (o) => o && P(this.horizonOf(o.ra, o.dec));
    for (const k of this.marks) {
      const p = at(k); if (!inside(p, 0)) continue;
      g.strokeStyle = k.done ? "#86c98f" : "rgba(240,179,90,.8)"; g.lineWidth = k.done ? 2.5 : 1.5; g.setLineDash(k.done ? [] : [4, 4]); g.beginPath(); g.arc(p[0], p[1], k.done ? 13 : 12, 0, 7); g.stroke(); g.setLineDash([]);
      if (k.text) { g.fillStyle = g.strokeStyle; g.textAlign = "right"; g.fillText(k.text, p[0] - 16, p[1] + 5); g.textAlign = "center"; }
    }
    const s = at(this.selected); if (s) { g.strokeStyle = "#e9e4d6"; g.lineWidth = 1.5; for (let k = 0; k < 4; k++) { g.beginPath(); g.arc(s[0], s[1], 15, k * 1.571 + 0.35, k * 1.571 + 1.22); g.stroke(); } }
    const m = at(this.scope); if (m) { g.strokeStyle = "#ff6a4d"; g.lineWidth = 2; g.beginPath(); g.arc(m[0], m[1], 11, 0, 7); for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(m[0] + x * 11, m[1] + y * 11); g.lineTo(m[0] + x * 19, m[1] + y * 19); } g.stroke(); }
    if (this.following) this.#guide(P, w, h);
  }
  // While it follows the phone: the middle of the view, and an arrow to what was chosen as long as that is out of sight.
  #guide(P, w, h) {
    const g = this.g, x = w / 2, y = h / 2; g.strokeStyle = "rgba(233,228,214,.6)"; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 22, 0, 7); g.stroke();
    if (!this.selected) return; const n = this.horizonOf(this.selected.ra, this.selected.dec), { az, alt } = this.view, off = Math.acos(Math.max(-1, Math.min(1, dot(n, fromAltAz(az, alt))))) / D, p = P(n, true); if (p[0] > 10 && p[1] > 10 && p[0] < w - 10 && p[1] < h - 10 && off < 100) return;
    const a = Math.atan2(p[1] - y, p[0] - x), r = Math.min(w, h) * 0.36; g.save(); g.translate(x + Math.cos(a) * r, y + Math.sin(a) * r); g.fillStyle = "#e9e4d6"; g.textAlign = "center"; g.fillText(`${Math.round(off)}°`, -Math.cos(a) * 26, -Math.sin(a) * 26 + 5); g.rotate(a); g.beginPath(); g.moveTo(16, 0); g.lineTo(-8, -11); g.lineTo(-3, 0); g.lineTo(-8, 11); g.closePath(); g.fill(); g.restore();
  }
  // Fills where the values of "spots" are above 0, and draws the edge of it. Each cell is cut along the line where they cross 0.
  #shade(P, w, h) {
    const g = this.g, { from, step, rows } = this.spots, n = rows[0].length, edge = [];
    g.beginPath();
    for (let i = 0; i + 1 < rows.length; i++) for (let j = 0; j < n; j++) {
      const c = [[0, 0], [0, 1], [1, 1], [1, 0]].map(([a, b]) => ({ az: (j + b) * step, alt: from + (i + a) * step, v: rows[i + a][(j + b) % n] })), out = [], cut = [];
      c.forEach((p, k) => { const q = c[(k + 1) % 4], to = (f) => fromAltAz(p.az + (q.az - p.az) * f, p.alt + (q.alt - p.alt) * f);
        if (p.v > 0) out.push(to(0)); if (p.v > 0 !== q.v > 0) { const x = to(p.v / (p.v - q.v)); out.push(x); cut.push(x); } });
      if (out.length < 3) continue; const pts = out.map((x) => P(x)); if (pts.some((p) => !p || Math.abs(p[0]) > 9 * w || Math.abs(p[1]) > 9 * h)) continue;
      pts.forEach((p, k) => (k ? g.lineTo(...p) : g.moveTo(...p))); g.closePath(); for (let k = 0; k + 1 < cut.length; k += 2) edge.push([P(cut[k]), P(cut[k + 1])]);
    }
    g.fillStyle = "rgba(134,201,143,.15)"; g.fill();
    g.strokeStyle = "rgba(134,201,143,.6)"; g.lineWidth = 1.3; g.beginPath(); for (const [a, b] of edge) { g.moveTo(...a); g.lineTo(...b); } g.stroke();
  }
  // The part of the sky that a shower's meteors come from.
  #radiant(P, s, real, inside, hits, name) {
    const g = this.g, n = this.horizonOf(s.ra, s.dec), p = P(n); if (!p || (real && n[2] < 0) || !inside(p, 60)) return;
    const c = toAltAz(n), edge = P(fromAltAz(c.az, c.alt > 80 ? c.alt - 7 : c.alt + 7)); if (!edge) return;
    const r = Math.max(14, Math.hypot(edge[0] - p[0], edge[1] - p[1]));
    g.save(); g.globalAlpha = s.active ? 0.9 : 0.55; g.strokeStyle = g.fillStyle = "#c9a7ff"; g.lineWidth = 1.3; g.setLineDash([3, 5]); g.beginPath(); g.arc(p[0], p[1], r, 0, 7); g.stroke(); g.setLineDash([]);
    g.beginPath(); for (let i = 0; i < 8; i++) { const a = i * 0.785 + 0.3; g.moveTo(p[0] + Math.cos(a) * r * 1.15, p[1] + Math.sin(a) * r * 1.15); g.lineTo(p[0] + Math.cos(a) * r * (i % 2 ? 1.6 : 1.4), p[1] + Math.sin(a) * r * (i % 2 ? 1.6 : 1.4)); } g.stroke();
    g.globalAlpha = 0.08; g.beginPath(); g.arc(p[0], p[1], r, 0, 7); g.fill(); g.globalAlpha = 0.95; g.textAlign = "center"; name(s.name, p[0], p[1] + r + 15, n[2] > 0 && { key: s.key }); g.restore();
    if (n[2] > 0) hits.push({ p, r: 12, obj: { key: s.key } });
  }
  // A gradient from one point to another, or straight up (-1) or down (1) when they are too close.
  #fade(a, b, way) { return this.view.roll || (b[1] - a[1]) * way > 1 ? this.g.createLinearGradient(a[0], a[1], b[0], b[1]) : this.g.createLinearGradient(0, a[1], 0, a[1] + way); }
  // The air: brighter and warmer toward the horizon, and around a Sun that is near or below it.
  #air(P, w, h, L) {
    const g = this.g, az = this.view.az, p0 = P(fromAltAz(az, 0), true), p1 = P(fromAltAz(az, 50), true);
    const sky = this.#fade(p0, p1, -1);
    sky.addColorStop(0, rgb(L.low)); sky.addColorStop(0.25, rgb(L.low.map((x, i) => Math.round(x * 0.45 + L.high[i] * 0.55)))); sky.addColorStop(1, rgb(L.high));
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    const s = this.sun; if (!s || s.alt < -16) return;
    const p = P(fromAltAz(s.az, Math.max(s.alt, -1))); if (!p) return;
    const r = (45 * Math.min(w, h)) / this.view.fov, glow = g.createRadialGradient(p[0], p[1], 0, p[0], p[1], r), a = s.alt < 0 ? 0.5 * (1 + s.alt / 16) : 0.5;
    glow.addColorStop(0, `rgba(255,190,120,${a})`); glow.addColorStop(1, "rgba(255,170,110,0)"); g.fillStyle = glow; g.fillRect(0, 0, w, h);
    if (s.alt > -0.8) { const q = P(fromAltAz(s.az, s.alt)); g.fillStyle = "#fff1c4"; g.beginPath(); g.arc(q[0], q[1], 11, 0, 7); g.fill(); g.textAlign = "left"; g.font = "600 12px 'Segoe UI', system-ui, sans-serif"; g.fillText("Sun", q[0] + 15, q[1] + 4); this.sunAt = q; }
  }
  // Solid ground. The horizon is a closed curve in this projection: the sky is inside it when looking up, the ground when looking down.
  #land(P, w, h, L) {
    const g = this.g, { az, alt, fov } = this.view, near = Math.min(150, fov * 1.6), fine = Math.max(0.03, fov / 350), pts = [];
    for (let d = -180; d < 180; d += Math.abs(d) < near ? fine : 1) pts.push(P(fromAltAz(az + d, Math.abs(d) < 150 ? trees(az + d) : 0), true));
    g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath();
    if (alt > -0.3) g.rect(-50, -50, w + 100, h + 100);
    const land = this.#fade(P(fromAltAz(az, 0), true), P(fromAltAz(az, -35), true), 1);
    land.addColorStop(0, rgb(shade(L.ground, 0.75))); land.addColorStop(0.06, rgb(L.ground)); land.addColorStop(1, rgb(shade(L.ground, 0.45)));
    g.fillStyle = land; g.fill("evenodd");
  }
  #ground(P, w, h) {
    // Trace the horizon and close the shape on the side facing down.
    const g = this.g, a0 = this.view.az, pts = [];
    for (let i = -110; i <= 110; i += 2) { const p = P(fromAltAz(a0 + i, 0)); if (p) pts.push(p); }
    if (pts.length < 2) return;
    g.save(); g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p)));
    g.strokeStyle = "rgba(240,179,90,.55)"; g.lineWidth = 1.5; g.stroke();
    const far = 4 * Math.max(w, h), roll = (this.view.roll || 0) * D, c = Math.cos(roll), s = Math.sin(roll), to = (p, x, y) => g.lineTo(p[0] + x * c + y * s, p[1] + y * c - x * s); // along the tilted screen
    to(pts.at(-1), far, 0); to(pts.at(-1), far, far); to(pts[0], -far, far); to(pts[0], -far, 0); g.closePath();
    g.fillStyle = "rgba(24,22,18,.72)"; g.fill(); g.restore();
  }
  #input() {
    const c = this.c, down = new Map(); let moved = 0, pinch = 0, pinched = false;
    const zoom = (f) => { this.view.fov = Math.max(4, Math.min(150, this.view.fov * f)); this.draw(); };
    const spread = () => { const [a, b] = [...down.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    c.addEventListener("pointerdown", (e) => { if (!down.size) { moved = 0; pinched = false; } down.set(e.pointerId, { x: e.clientX, y: e.clientY }); pinch = down.size === 2 ? spread() : 0; c.setPointerCapture(e.pointerId); });
    c.addEventListener("pointermove", (e) => {
      const last = down.get(e.pointerId); if (!last) return;
      const dx = e.clientX - last.x, dy = e.clientY - last.y, k = this.view.fov / Math.min(c.clientWidth, c.clientHeight) / down.size;
      moved += Math.abs(dx) + Math.abs(dy); last.x = e.clientX; last.y = e.clientY;
      if (moved < (e.pointerType === "touch" ? 12 : 5)) return;
      if (this.following && down.size === 1 && !pinched) this.onFree?.();
      c.classList.add("dragging");
      if (down.size === 2) { const now = spread(); if (pinch > 20 && now > 20) this.view.fov = Math.max(4, Math.min(150, (this.view.fov * pinch) / now)); pinch = now; pinched = true; }
      if (this.following) return this.draw(); // two fingers only zoom
      this.view.az = mod360(this.view.az - (dx * k) / Math.max(0.2, Math.cos(this.view.alt * D)));
      this.view.alt = Math.max(this.mode === "real" ? 0 : -15, Math.min(90, this.view.alt + dy * k)); this.draw();
    });
    const up = (e) => { const had = down.delete(e.pointerId); pinch = 0; if (!down.size) c.classList.remove("dragging"); return had && !down.size; };
    c.addEventListener("pointerup", (e) => {
      if (!up(e) || moved >= (e.pointerType === "touch" ? 12 : 5)) return;
      const b = c.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; let best = null, bd = e.pointerType === "touch" ? 28 : 16;
      for (const t of this.visibleHits) { const d = Math.hypot(Math.max(0, Math.abs(t.p[0] - x) - (t.wide || 0)), t.p[1] - y) - t.r * 0.6; if (d < bd) { bd = d; best = t; } }
      if (best) this.onSelect(best.obj);
    });
    c.addEventListener("pointercancel", up);
    c.addEventListener("wheel", (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
  }
}
