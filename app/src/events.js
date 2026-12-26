// What is going on in the sky here: worked out on this computer, so it needs no internet.
import * as A from "astronomy-engine";
import { altAz, body, ofDate, separation, sun, vec } from "./astro.js";

// Meteor showers: name, first and last day active [month, day], Sun's longitude at the peak (J2000), radiant RA and Dec,
// meteors an hour under a perfect sky, speed in km/s, where they come from. From the IMO, AMS and RASC lists.
export const SHOWERS = [
  ["Quadrantids", [12, 28], [1, 12], 283.15, 230, 49, 80, 41, "asteroid 2003 EH1"], ["Lyrids", [4, 14], [4, 30], 32.32, 271, 34, 18, 49, "comet Thatcher"],
  ["Eta Aquariids", [4, 19], [5, 28], 45.5, 338, -1, 50, 66, "Halley's Comet"], ["Southern Delta Aquariids", [7, 12], [8, 23], 127, 340, -16, 25, 41, "probably comet 96P/Machholz"],
  ["Alpha Capricornids", [7, 3], [8, 15], 127, 307, -10, 5, 23, "comet 169P/NEAT"], ["Perseids", [7, 17], [8, 24], 140, 48, 58, 100, 59, "comet Swift-Tuttle"],
  ["Orionids", [10, 2], [11, 7], 208, 95, 16, 20, 66, "Halley's Comet"], ["Southern Taurids", [9, 20], [11, 20], 223, 52, 14, 5, 27, "comet Encke"],
  ["Northern Taurids", [10, 20], [12, 10], 230, 58, 22, 5, 29, "comet Encke"], ["Leonids", [11, 6], [11, 30], 235.27, 152, 22, 15, 70, "comet Tempel-Tuttle"],
  ["Geminids", [12, 4], [12, 20], 262.2, 112, 33, 150, 35, "asteroid Phaethon"], ["Ursids", [12, 17], [12, 26], 270.7, 217, 76, 10, 33, "comet Tuttle"],
].map(([name, from, to, peak, ra, dec, rate, speed, parent], i) => ({ key: `m${i}`, shower: i, name, sub: "Meteor shower", from, to, peak, ra, dec, rate, speed, parent }));

const DAY = 86400000, HOUR = 3600000;
export const isActive = (s, date) => { const n = (m, d) => m * 100 + d, x = n(date.getMonth() + 1, date.getDate()), a = n(...s.from), b = n(...s.to); return a <= b ? x >= a && x <= b : x >= a || x <= b; };
// The astronomy library measures the Sun's longitude from the equinox of date. The shower lists use J2000.
function showerPeak(s, from) { const drift = ((from.getTime() / DAY - 10957.5) / 36525) * 1.39697; return A.SearchSunLongitude((s.peak + drift + 360) % 360, from, 370).date; }

// The night around a moment: hours when the Sun is below -10 degrees, or as dark as it gets.
function night(date, place) {
  const out = []; for (let h = -14; h <= 14; h++) { const t = new Date(date.getTime() + h * HOUR), a = sun(t, place).alt; if (a < -10) out.push({ t, sun: a }); }
  return out.filter((x) => Math.abs(x.t - date) <= 12 * HOUR);
}
const moonAt = (t, place) => { const m = body("Moon", t, place); return { alt: altAz(m.ra, m.dec, t, place).alt, lit: Math.round(A.Illumination("Moon", t).phase_fraction * 100) }; };
const compass = (az) => ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"][Math.round(az / 45) % 8];

function showerEvents(now, days, place) {
  const out = [];
  for (const s of SHOWERS) {
    const active = isActive(s, now), peak = showerPeak(s, new Date(now.getTime() - (active ? 45 : 1) * DAY)); if (!active && peak - now > days * DAY) continue;
    const when = peak < now - DAY / 2 ? now : peak, hours = night(when, place).map(({ t }) => { const p = ofDate(s.ra, s.dec, t); return { t, ...altAz(p.ra, p.dec, t, place) }; }), best = hours.sort((a, b) => b.alt - a.alt)[0];
    if (!best || best.alt < 10) continue; // its meteors hardly show from here
    const moon = moonAt(best.t, place), over = peak < now - DAY / 2, expect = Math.round(s.rate * Math.sin((best.alt * Math.PI) / 180));
    out.push({ kind: "meteors", key: s.key, at: peak, now: active, ends: null, title: `${s.name} meteor shower`, text: `${over ? "Past its peak, so far fewer meteors now." : `Up to about ${expect} an hour here at the peak, under a very dark sky.`} Best around ${best.t.toLocaleTimeString([], { hour: "numeric" })}, when the area they come from is ${best.alt.toFixed(0)}° up in the ${compass(best.az)}.${moon.lit > 40 && moon.alt > 0 ? ` The Moon, ${moon.lit}% lit, hides the faint ones.` : ""} Look with your eyes only, at the whole sky.` });
  }
  return out;
}
function eclipseEvents(now, days, place) {
  const out = [], last = new Date(now.getTime() + days * DAY), obs = new A.Observer(place.lat, place.lon, 0);
  for (let e = A.SearchLunarEclipse(new Date(now.getTime() - 0.3 * DAY)); e.peak.date < last; e = A.NextLunarEclipse(e.peak)) {
    const half = (e.sd_partial || e.sd_penum) * 60000, from = new Date(e.peak.date.getTime() - half), to = new Date(e.peak.date.getTime() + half); if (to < now) continue;
    const alts = [0, 0.25, 0.5, 0.75, 1].map((f) => moonAt(new Date(from.getTime() + f * 2 * half), place).alt); if (Math.max(...alts) < 3) continue;
    out.push({ kind: "eclipse", key: "Moon", at: from, ends: to, now: from <= now, title: { total: "Total eclipse of the Moon", partial: "Partial eclipse of the Moon", penumbral: "Faint eclipse of the Moon" }[e.kind], text: `Deepest at ${time(e.peak.date)}, with the Moon ${moonAt(e.peak.date, place).alt > 0 ? `${moonAt(e.peak.date, place).alt.toFixed(0)}° up` : "below your horizon"}. ${e.kind === "penumbral" ? "Only a slight shading, easy to miss." : "Safe to watch with anything."}` });
  }
  for (let e = A.SearchLocalSolarEclipse(new Date(now.getTime() - 0.3 * DAY), obs); e.peak.time.date < last; e = A.NextLocalSolarEclipse(e.peak.time, obs)) {
    const from = e.partial_begin.time.date, to = e.partial_end.time.date; if (to < now || Math.max(e.partial_begin.altitude, e.peak.altitude, e.partial_end.altitude) < 1) continue;
    out.push({ kind: "sun", at: from, ends: to, now: from <= now, title: { total: "Total eclipse of the Sun", annular: "Ring eclipse of the Sun", partial: "Partial eclipse of the Sun" }[e.kind], text: `Up to ${Math.round(e.obscuration * 100)}% of the Sun is covered here, at ${time(e.peak.time.date)}.`, warn: "Never point the telescope or finder at the Sun without a proper solar filter over the front of each. Your eyes need eclipse glasses. This app does not go to the Sun." });
  }
  return out;
}
const time = (d) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function moonEvents(now, days) {
  const out = [];
  for (const [phase, title, text] of [[0, "New Moon", "The darkest nights of the month are around now, best for galaxies and nebulae."], [180, "Full Moon", "Bright all night. Good for the Moon itself and for planets, poor for faint things."]])
    for (let t = A.SearchMoonPhase(phase, now, 40); t && t.date - now < Math.min(days, 45) * DAY; t = A.SearchMoonPhase(phase, t.AddDays(20), 40)) out.push({ kind: "moon", key: phase ? "Moon" : null, at: t.date, title, text });
  return out;
}
function planetEvents(now, days, place) {
  const out = [], end = now.getTime() + days * DAY, high = (name, t) => Math.max(-90, ...night(t, place).map(({ t: x }) => { const p = body(name, x, place); return altAz(p.ra, p.dec, x, place).alt; }));
  for (const name of ["Mars", "Jupiter", "Saturn", "Uranus", "Neptune"]) { const t = A.SearchRelativeLongitude(name, 0, now).date; if (t < end && high(name, t) > 10) out.push({ kind: "planet", key: name, at: t, title: `${name} at its best`, text: `Opposite the Sun, so it is up all night, and at its brightest and largest for the year. It climbs to ${high(name, t).toFixed(0)}° here.` }); }
  for (const name of ["Mercury", "Venus"]) { const e = A.SearchMaxElongation(name, now); if (e.time.date < end) out.push({ kind: "planet", key: name, at: e.time.date, title: `${name} far from the Sun`, text: `The best days to see it, ${e.visibility === "morning" ? "low in the east before sunrise" : "low in the west after sunset"}. Wait until the Sun is well below the horizon before pointing a telescope there.` }); }
  return out;
}
// Close pairs of the Moon and planets, only at times when both are up in a dark sky here.
async function pairEvents(now, days, place, pause) {
  const names = ["Moon", "Venus", "Mars", "Jupiter", "Saturn", "Mercury"], best = new Map(), out = [];
  for (let d = 0; d < Math.min(days, 60); d++) {
    if (d % 5 === 4) await pause();
    for (let h = 0; h < 24; h++) {
      const t = new Date(now.getTime() + d * DAY + h * HOUR); if (sun(t, place).alt > -6) continue;
      const at = names.map((n) => { const p = body(n, t, place); return { n, v: vec(p.ra, p.dec), alt: altAz(p.ra, p.dec, t, place).alt }; }).filter((p) => p.alt > 8);
      for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) {
        const gap = separation(at[i].v, at[j].v), k = `${at[i].n}|${at[j].n}`, old = best.get(k);
        if (gap > (at[i].n === "Moon" ? 4 : 2)) continue;
        if (old && t - old.t < 12 * DAY) { if (gap < old.gap) Object.assign(old, { gap, t }); } else { const x = { gap, t, a: at[i].n, b: at[j].n }; best.set(k, x); out.push(x); }
      }
    }
  }
  return out.map(({ gap, t, a, b }) => ({ kind: "pair", key: b, at: t, title: `${a === "Moon" ? "The Moon" : a} close to ${b}`, text: `${gap.toFixed(1)}° apart as seen from here${gap < 1 ? ", close enough to fit in one low-power view" : gap < 3 ? ", a fine sight in binoculars" : ""}.` }));
}

export async function events(now, place, pause = () => new Promise((r) => setTimeout(r))) {
  const out = [...showerEvents(now, 100, place)]; await pause();
  out.push(...eclipseEvents(now, 400, place)); await pause();
  out.push(...moonEvents(now, 45), ...planetEvents(now, 120, place)); await pause();
  out.push(...(await pairEvents(now, 60, place, pause)));
  return out.sort((a, b) => !!b.now - !!a.now || a.at - b.at);
}
