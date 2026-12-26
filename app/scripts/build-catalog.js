// Turns the source catalogues into data/catalog.json. Usage: node scripts/build-catalog.js <folder>
// Stars and constellations: d3-celestial by Olaf Frohn (BSD). Deep sky: OpenNGC by Mattia Verga (CC-BY-SA-4.0).
const fs = require("fs"), path = require("path");
const dir = process.argv[2], read = (f) => fs.readFileSync(path.join(dir, f), "utf8"), json = (f) => JSON.parse(read(f));
const r = (v, n = 4) => +(+v).toFixed(n);
const names = json("starnames.json"), cons = {};
for (const f of json("constellations.json").features) cons[f.id] = f.properties.name;

const stars = json("stars.6.json").features.map((f) => {
  const n = names[f.id] || {}, [lon, lat] = f.geometry.coordinates;
  const desig = n.bayer || n.flam;
  return [r((lon + 360) % 360), r(lat), r(f.properties.mag, 2), r(f.properties.bv || 0, 2), n.name || "", desig ? `${desig} ${n.c}` : `HIP ${f.id}`];
}).sort((a, b) => a[2] - b[2]);

const lines = json("constellations.lines.json").features.flatMap((f) => f.geometry.coordinates.map((l) => l.map(([a, b]) => [r((a + 360) % 360, 2), r(b, 2)])));
const labels = json("constellations.json").features.map((f) => [f.properties.name, r((f.geometry.coordinates[0] + 360) % 360, 1), r(f.geometry.coordinates[1], 1)]);

const kinds = { G: "Galaxy", GPair: "Galaxy pair", GTrpl: "Galaxy triplet", GGroup: "Galaxy group", OCl: "Open cluster", GCl: "Globular cluster", "Cl+N": "Cluster with nebula", PN: "Planetary nebula", HII: "Nebula", EmN: "Nebula", Neb: "Nebula", RfN: "Reflection nebula", SNR: "Supernova remnant", "*Ass": "Star cloud" };
const sex = (s) => { const [d, m, x] = s.replace(/^[+-]/, "").split(":").map(Number); return (s[0] === "-" ? -1 : 1) * (d + m / 60 + x / 3600); };
const dso = [];
for (const file of ["NGC.csv", "addendum.csv"]) {
  const [head, ...rows] = read(file).trim().split("\n").map((l) => l.split(";"));
  const col = (row, k) => (row[head.indexOf(k)] || "").trim();
  for (const row of rows) {
    const m0 = col(row, "M"), type = col(row, "Type"), kind = kinds[type] || (m0 && { "**": "Double star", Other: "Asterism" }[type]), mag = parseFloat(col(row, "V-Mag") || col(row, "B-Mag")), m = m0;
    const id = col(row, "Name");
    if (!kind || !col(row, "RA")) { if (m) console.error("skipped M", m, col(row, "Type")); continue; }
    if (!m && !(mag <= 11.5)) continue;
    const pretty = id.replace(/^(NGC|IC)0*/, "$1 ").replace(/^C0*(\d)/, "Caldwell $1").replace(/^B0*(\d)/, "Barnard $1").replace(/^M0*(\d)/, "M $1").replace(/^Mel0*/, "Melotte ").replace(/^Cl0*/, "");
    dso.push([m ? `M ${+m}` : /^\d/.test(pretty) ? `Collinder ${pretty}` : pretty, m ? pretty : "", col(row, "Common names").split(",")[0], kind, r(sex(col(row, "RA")) * 15), r(sex(col(row, "Dec"))), Number.isFinite(mag) ? r(mag, 1) : null, r(col(row, "MajAx") || 0, 1), cons[col(row, "Const").replace(/^Se[12]$/, "Ser")] || ""]);
  }
}
const seen = new Set(), unique = dso.filter((d) => !seen.has(d[0]) && seen.add(d[0]));
fs.writeFileSync(path.join(__dirname, "../data/catalog.json"), JSON.stringify({ stars, lines, labels, dso: unique }));
console.log(stars.length, "stars,", unique.length, "deep sky,", unique.filter((d) => /^M \d/.test(d[0])).length, "Messier");
console.log("missing:", [...Array(110)].map((_, i) => `M ${i + 1}`).filter((m) => !seen.has(m)).join(", "));
