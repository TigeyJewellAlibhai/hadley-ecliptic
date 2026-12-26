// Turns the source catalogues into data/info.json: facts for every star and deep-sky object in the catalogue, and the texts of data/about.txt.
// Usage: node scripts/build-info.js <folder with hygdata_v41.csv and NGC.csv>
// Stars: HYG database 4.1 by David Nash (CC-BY-SA-4.0). Deep sky: OpenNGC by Mattia Verga (CC-BY-SA-4.0).
const fs = require("fs"), path = require("path"), dir = process.argv[2], here = (f) => path.join(__dirname, "../data", f);
const catalog = JSON.parse(fs.readFileSync(here("catalog.json"), "utf8")), sig = (x, n = 3) => +(+x).toPrecision(n);
const table = (f, sep) => {
  const [head, ...rows] = fs.readFileSync(path.join(dir, f), "utf8").trim().split(/\r?\n/).map((l) => l.split(sep).map((x) => x.replace(/^"|"$/g, "")));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
};
const hyg = table("hygdata_v41.csv", ",").filter((s) => +s.mag < 7.5 && s.proper !== "Sol"), byDec = new Map();
for (const s of hyg) { const k = Math.round(s.dec * 2); (byDec.get(k) || byDec.set(k, []).get(k)).push(s); }
let missed = 0;
const FIX = { Capella: "G8III + G0III", Dubhe: "K0III" }; // the database has the type of a faint companion or a misprint here
// [light-years, spectral type, brightness as seen from 32.6 light-years, name as a variable star, brightest, faintest]
const stars = catalog.stars.map(([ra, dec, mag]) => {
  const near = [-1, 0, 1].flatMap((d) => byDec.get(Math.round(dec * 2) + d) || []).map((s) => ({ s, d: Math.hypot((((s.ra * 15 - ra + 540) % 360) - 180) * Math.cos((dec * Math.PI) / 180), s.dec - dec) + Math.abs(s.mag - mag) * 0.01 }));
  const { s, d } = near.sort((a, b) => a.d - b.d)[0] || {}; if (!s || d > 0.04) { missed++; return 0; }
  s.spect = FIX[s.proper] || s.spect;
  const known = +s.dist > 0 && +s.dist < 99999, out = [known ? sig(s.dist * 3.26156) : 0, s.spect, known ? +(+s.absmag).toFixed(2) : 0];
  if (s.var && s.var_max && s.var_min && Math.abs(s.var_min - s.var_max) >= 0.1) out.push(`${s.var} ${s.con}`, +(+s.var_max).toFixed(1), +(+s.var_min).toFixed(1));
  return out;
});
const ngc = new Map(table("NGC.csv", ";").map((o) => [o.Name.replace(/^(NGC|IC)0*/, "$1"), o]));
const dso = {};
for (const d of catalog.dso) {
  const o = d.slice(0, 2).flatMap((x) => String(x).split(", ")).map((x) => ngc.get(x.replace(" ", ""))).find(Boolean); if (!o) continue;
  const v = +o.RadVel, inVirgo = d[4] > 180 && d[4] < 195 && d[5] > 0 && d[5] < 20, f = {};
  if (o.Hubble) f.h = o.Hubble;
  // Only fast ones: nearer galaxies also move for other reasons than the growth of the universe.
  if (v > (inVirgo ? 3500 : 1500) && /^G/.test(o.Type)) f.mly = sig((v / 70) * 3.26156, 2);
  if (Object.keys(f).length) dso[d[0].replace(/ /g, "")] = f;
}
const about = Object.fromEntries(fs.readFileSync(here("about.txt"), "utf8").trim().split("\n").filter((l) => l[0] !== "#").map((l) => l.split("\t")));
fs.writeFileSync(here("info.json"), JSON.stringify({ stars, dso, about }));
console.log(`${stars.length - missed} of ${stars.length} stars, ${Object.keys(dso).length} deep-sky objects, ${Object.keys(about).length} texts`);
