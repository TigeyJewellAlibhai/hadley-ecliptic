// What the info panel says and draws about an object. All of it ships with the app, so it works without internet.
import info from "../data/info.json" with { type: "json" };
import credits from "../data/pictures/credits.json" with { type: "json" };

const GREEK = { α: "Alpha", β: "Beta", γ: "Gamma", δ: "Delta", ε: "Epsilon", ζ: "Zeta", η: "Eta", θ: "Theta", ι: "Iota", κ: "Kappa", λ: "Lambda", μ: "Mu", ν: "Nu", ξ: "Xi", ο: "Omicron", π: "Pi", ρ: "Rho", σ: "Sigma", τ: "Tau", υ: "Upsilon", φ: "Phi", χ: "Chi", ψ: "Psi", ω: "Omega" };
const OF = Object.fromEntries("And Andromedae,Ant Antliae,Aps Apodis,Aqr Aquarii,Aql Aquilae,Ara Arae,Ari Arietis,Aur Aurigae,Boo Boötis,Cae Caeli,Cam Camelopardalis,Cnc Cancri,CVn Canum Venaticorum,CMa Canis Majoris,CMi Canis Minoris,Cap Capricorni,Car Carinae,Cas Cassiopeiae,Cen Centauri,Cep Cephei,Cet Ceti,Cha Chamaeleontis,Cir Circini,Col Columbae,Com Comae Berenices,CrA Coronae Australis,CrB Coronae Borealis,Crv Corvi,Crt Crateris,Cru Crucis,Cyg Cygni,Del Delphini,Dor Doradus,Dra Draconis,Equ Equulei,Eri Eridani,For Fornacis,Gem Geminorum,Gru Gruis,Her Herculis,Hor Horologii,Hya Hydrae,Hyi Hydri,Ind Indi,Lac Lacertae,Leo Leonis,LMi Leonis Minoris,Lep Leporis,Lib Librae,Lup Lupi,Lyn Lyncis,Lyr Lyrae,Men Mensae,Mic Microscopii,Mon Monocerotis,Mus Muscae,Nor Normae,Oct Octantis,Oph Ophiuchi,Ori Orionis,Pav Pavonis,Peg Pegasi,Per Persei,Phe Phoenicis,Pic Pictoris,Psc Piscium,PsA Piscis Austrini,Pup Puppis,Pyx Pyxidis,Ret Reticuli,Sge Sagittae,Sgr Sagittarii,Sco Scorpii,Scl Sculptoris,Sct Scuti,Ser Serpentis,Sex Sextantis,Tau Tauri,Tel Telescopii,Tri Trianguli,TrA Trianguli Australis,Tuc Tucanae,UMa Ursae Majoris,UMi Ursae Minoris,Vel Velorum,Vir Virginis,Vol Volantis,Vul Vulpeculae".split(",").map((s) => { const i = s.indexOf(" "); return [s.slice(0, i), s.slice(i + 1)]; }));

// Which Wikipedia article belongs to an object. Catalogue names come first, because plain ones often mean something else too.
export function articleTitles(o) {
  if (o.body) return [o.body === "Mercury" ? "Mercury (planet)" : o.body];
  if (o.shower !== undefined) return [o.name];
  if (o.sat) return { 25544: ["International Space Station"], 48274: ["Tiangong space station"], 20580: ["Hubble Space Telescope"] }[o.sat] || [];
  const words = `${o.name}, ${o.sub}`.split(", ");
  if (/^Star/.test(o.sub)) {
    const code = o.sub.split(", ")[1] || o.name, [a, con] = code.split(" "), g = GREEK[a[0]], out = [];
    if (OF[con]) out.push(g ? `${g}${a.slice(1)} ${OF[con]}` : `${a} ${OF[con]}`);
    if (o.sub.includes(",")) out.push(`${o.name} (star)`, o.name);
    return out;
  }
  const number = (re, to) => words.filter((w) => re.test(w)).map((w) => w.replace(re, to));
  return [...number(/^M (\d+)$/, "Messier $1"), ...number(/^(NGC|IC) (\d+)$/, "$1 $2"), ...(o.kind && !/^(M|NGC|IC) \d/.test(o.name) ? [o.name] : [])];
}

const ids = (o) => `${o.name}, ${o.sub}`.split(", ").map((w) => w.replace(/^(M|NGC|IC|Collinder) (\d+)/, "$1$2"));
const starOf = (o) => (/^s\d/.test(o.key || "") ? info.stars[o.key.slice(1)] || null : null);
export const picture = (o) => { const id = ids(o).find((w) => credits[w]); return id ? { src: `pictures/${id}.webp`, credit: credits[id][0], licence: credits[id][1] } : null; };
export const LICENCES = { ...Object.fromEntries(["BY 3.0", "BY 4.0", "BY-SA 2.5", "BY-SA 3.0", "BY-SA 4.0"].map((l) => [`CC ${l}`, `https://creativecommons.org/licenses/${l.toLowerCase().replace(" ", "/")}/`])), "Public data": "https://outerspace.stsci.edu/display/PANSTARRS" };
export const written = (o) => { const keys = o.sat ? [String(o.sat)] : o.body || o.shower !== undefined ? [o.name] : [...ids(o)]; const k = keys.find((x) => info.about[x]); return k ? info.about[k] : ""; };

// ---- stars. Size and total light are estimates from the spectral type, the brightness and the distance.
const TEMP = { O: [45000, 31000], B: [30000, 10500], A: [9800, 7400], F: [7300, 6000], G: [5950, 5300], K: [5200, 3950], M: [3850, 2700] };
const COLOUR = { O: "blue", B: "blue-white", A: "white", F: "yellow-white", G: "yellow", K: "orange", M: "red" };
const DISC = { O: "#9db4ff", B: "#b6c8ff", A: "#dfe7ff", F: "#fff8ec", G: "#ffeecb", K: "#ffc987", M: "#ff9a5c" };
// Light outside the range of the eye, in magnitudes (Torres 2010).
function invisible(temp) {
  const x = Math.log10(temp), c = x < 3.7 ? [-19053.7291496456, 15514.4866764412, -4212.78819301717, 381.476328422343] : x < 3.9 ? [-37051.0203809015, 38567.2629965804, -15065.1486316025, 2617.24637119416, -170.623810323864] : [-118115.450538963, 137145.973583929, -63623.3812100225, 14741.2923562646, -1705.87278406872, 78.8731721804990];
  return Math.min(0, c.reduce((a, b, i) => a + b * x ** i, 0));
}
export function starFacts(o) {
  const s = starOf(o); if (!s) return null;
  const [ly, spect, abs, varName, brightest, faintest] = s, type = (spect || "").replace(/[.:+\s]+$/, ""), m = /^(?:sd|D|g|d|c)?([OBAFGKM])(\d(?:\.\d)?)?/.exec(type), odd = /^W/.test(type) ? "Wolf-Rayet" : /^[CNRS]/.test(type) ? "carbon" : "";
  const letter = m?.[1], step = m?.[2] ? +m[2] : 5, lum = /I[ab]|[OBAFGKM][\d.]*\s?I(?![IV])/.test(type) ? 1 : /III/.test(type) ? 3 : /II/.test(type) ? 2 : /IV/.test(type) ? 4 : /V/.test(type) ? 5 : ly && abs < 2 && /[GKM]/.test(letter) ? 3 : 0; // cool stars this bright are giants
  const out = { ly, type, letter, odd, lum, varName, brightest, faintest, light: 0, wide: 0 };
  if (letter) {
    const [hot, cool] = TEMP[letter]; let temp = hot * (cool / hot) ** (step / 9.5); if (lum && lum < 4 && /[GKM]/.test(letter)) temp *= letter === "M" ? 0.97 : 0.91;
    out.temp = Math.round(temp / 100) * 100;
    if (ly) { out.light = 10 ** ((4.83 - abs) / 2.5); out.wide = Math.sqrt(10 ** ((4.73 - abs - invisible(temp)) / 2.5)) * (5772 / temp) ** 2; }
  } else if (ly) out.light = 10 ** ((4.83 - abs) / 2.5);
  if (out.ly > 3000) out.far = true; // the measured distance is then a rough one
  return out;
}
export const about = (n) => { const x = +n.toPrecision(2); return x.toLocaleString("en-US"); };
const STAGE = { 1: ["supergiant", "one of the largest and brightest kinds of star, which live only a few million years"], 2: ["bright giant", "larger and brighter than an ordinary giant"], 3: ["giant", "a star that has used up the hydrogen in its core and has swelled up"], 4: ["subgiant", "a star that is running out of hydrogen in its core and is starting to swell"], 5: ["star", "in the long, steady part of its life, burning hydrogen like the Sun"] };
const starKind = (f) => (f.odd ? `${f.odd} star` : f.letter ? `${COLOUR[f.letter]} ${STAGE[f.lum || 5][0]}` : "star");
function starText(o) {
  const f = starFacts(o); if (!f) return "";
  const kind = starKind(f), out = [`${/^[aeio]/.test(kind) ? "An" : "A"} ${kind}${f.odd ? (f.odd === "carbon" ? ", a cool, deep red star with soot in its outer layers" : ", a very hot star that is blowing its outer layers away") : f.lum && f.letter ? (f.lum === 5 ? ` ${STAGE[5][1]}` : `, ${STAGE[f.lum][1]}`) : ""}.`];
  if (f.ly) out.push(`${f.far ? "It is so far away that its distance is only roughly known. The" : "The"} light you see left it about ${about(f.ly)} years ago.`); else out.push("Its distance is not known well.");
  if (f.light) out.push(f.light > 1.3 ? `It shines about ${about(f.light)} times as brightly as the Sun would from the same distance.` : f.light < 0.77 ? `It gives off less light than the Sun, about ${Math.max(1, Math.round(f.light * 100))}% as much.` : "It gives off about as much light as the Sun.");
  if (f.varName) out.push(`Its brightness changes, between magnitude ${f.brightest} and ${f.faintest}.`);
  return out.join(" ");
}

// ---- deep sky
const KINDS = {
  "Open cluster": "A group of stars that were born together from one cloud and are slowly drifting apart.", "Globular cluster": "A ball of very old stars, often hundreds of thousands of them, that circles our galaxy.",
  "Planetary nebula": "Glowing gas that a dying star has thrown off. The name comes from its round shape, it has nothing to do with planets.", "Supernova remnant": "What is left of a star that exploded.",
  "Star cloud": "A bright patch of the Milky Way, made of far more stars than the eye can count.", Asterism: "Stars that only happen to form a pattern.", "Double star": "Two stars close together in the sky.",
  "Reflection nebula": "A cloud of dust that is lit up by stars nearby.", "Emission nebula": "A cloud of gas that glows because hot young stars light it up.", "Dark nebula": "A cloud of dust that hides the stars behind it.",
};
const deep = (o) => ids(o).map((w) => info.dso[w]).find(Boolean) || {};
const shape = (h = "") => (/^S\w*0|^S0/.test(h) ? "lens-shaped, a disc without spiral arms" : /^SB/.test(h) ? "a spiral with a bar across its middle" : /^S/.test(h) ? "a spiral" : /^E/.test(h) ? "elliptical, a smooth ball of mostly old stars" : /^I/.test(h) ? "irregular, without a clear shape" : "");
function deepText(o) {
  const d = deep(o), out = [];
  if (/^Galaxy/.test(o.kind)) { const s = shape(d.h); out.push(/pair|group|triplet/i.test(o.kind) ? "Galaxies close together in the sky, each with billions of stars." : `A galaxy, a system of billions of stars far outside our own${s ? `. This one is ${s}` : ""}.`); if (d.mly) out.push(`It is very roughly ${d.mly} million light-years away, judging by how fast it moves away from us.`); }
  else out.push(KINDS[o.kind] || (/luster/.test(o.kind) ? "A group of stars together with the gas they were born from." : /ebula/.test(o.kind) ? "A cloud of gas and dust between the stars." : ""));
  if (o.size) { const r = o.size / 31; out.push(r > 1.4 ? `It looks about ${about(r)} times as wide as the full Moon.` : r > 0.7 ? "It looks about as wide as the full Moon." : r > 0.08 ? `It looks about ${["half", "a third", "a quarter", "a fifth", "a sixth", "a seventh", "an eighth", "a ninth", "a tenth"][Math.min(8, Math.max(0, Math.round(1 / r) - 2))]} as wide as the full Moon.` : "It looks very small, so use a high magnification."); }
  return out.filter(Boolean).join(" ");
}

// The text of the panel, and rows for its table.
export const text = (o) => written(o) || (o.sat || o.body || o.shower !== undefined ? "" : o.kind ? deepText(o) : starText(o));
export function extraFacts(o) {
  const f = !o.kind && !o.sat && !o.body && o.shower === undefined ? starFacts(o) : null, d = o.kind ? deep(o) : {}, out = [];
  if (f) {
    out.push(["Kind", `${starKind(f)}${f.type ? ` (${f.type})` : ""}`], ["Distance", f.ly ? `${f.far ? "roughly " : ""}${f.far ? about(f.ly) : f.ly.toLocaleString("en-US")} light-years` : "not known well"]);
    if (f.wide && !f.far) out.push(["Width", `about ${about(f.wide)} × the Sun`]); if (f.temp) out.push(["Surface", `about ${(+(f.temp - 273).toPrecision(2)).toLocaleString("en-US")} °C`]);
  }
  if (d.mly) out.push(["Distance", `roughly ${d.mly} million light-years`]);
  return out;
}

// ---- drawings, 360 by 360. With names they are for the large view.
const svg = (inner, label) => `<svg viewBox="0 0 360 360" role="img" aria-label="${label}"><rect width="360" height="360" fill="#05070c"/>${inner}</svg>`;
const say = (x, y, t, c = "#cfd6e2") => `<text x="${x}" y="${y}" text-anchor="middle" fill="${c}" font-size="15">${t}</text>`;
// The star next to the Sun, at the same scale. For very large ones the Earth's orbit is the yardstick.
function drawStar(o, names) {
  const f = starFacts(o); if (!f) return null;
  const c = DISC[f.letter] || (f.odd === "carbon" ? "#ff7a45" : "#dfe7ff"), big = f.wide > 45, known = f.wide > 0 && !f.far, id = `g${o.key}${names ? "n" : ""}`;
  const unit = !known ? 0 : big ? Math.min(112 / f.wide, 150 / 215) : Math.min(112 / f.wide, 140 / (f.wide + 1)), r = known ? Math.max(1.5, f.wide * unit) : 90, sun = known && !big ? Math.max(1.2, unit) : 0, cx = sun ? 162 - sun : 180, cy = 172;
  const sx = cx + r + 36 + sun, parts = [`<defs><radialGradient id="${id}"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="${c}"/><stop offset="1" stop-color="${c}" stop-opacity=".82"/></radialGradient><radialGradient id="${id}h"><stop offset=".5" stop-color="${c}" stop-opacity=".45"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs>`,
    `<circle cx="${cx}" cy="${cy}" r="${r * 1.35 + 5}" fill="url(#${id}h)"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#${id})"/>`];
  if (known && big) { const q = 215 * unit; parts.push(`<circle cx="${cx}" cy="${cy}" r="${q}" fill="none" stroke="#6fb2ff" stroke-width="2" stroke-dasharray="5 6"/>`); if (names) parts.push(say(180, 24, "Blue ring: the size of the Earth's orbit", "#8fc3ff")); }
  if (sun) { parts.push(`<circle cx="${sx}" cy="${cy}" r="${sun}" fill="#ffeecb"/>`); if (names) parts.push(say(sx, cy + sun + 24, "the Sun")); }
  if (names) parts.push(say(180, 345, known ? "Drawing. Colour and size are estimates." : "Drawing of its colour. Its size is not known well."));
  return svg(parts.join(""), `Drawing of ${o.name}`);
}
// Charts and radiants: the stars around a place in the sky, north up and east left as seen in the sky.
function chart(sky, ra0, dec0, wide, mark, names) {
  const D = Math.PI / 180, s0 = Math.sin(dec0 * D), c0 = Math.cos(dec0 * D), k = 170 / Math.tan((wide / 2) * D);
  const at = (ra, dec) => { const h = (ra - ra0) * D, s = Math.sin(dec * D), c = Math.cos(dec * D), z = s0 * s + c0 * c * Math.cos(h); return z < 0.35 ? null : [180 - (k * c * Math.sin(h)) / z, 180 - (k * (c0 * s - s0 * c * Math.cos(h))) / z]; }, n = (x) => x.toFixed(1), inside = (p) => p && p[0] > 4 && p[0] < 356 && p[1] > 4 && p[1] < 356;
  const lines = sky.lines.flatMap((l) => l.slice(1).map((b, i) => [at(...l[i]), at(...b)])).filter(([p, q]) => p && q && (inside(p) || inside(q))).map(([p, q]) => `M${n(p[0])} ${n(p[1])}L${n(q[0])} ${n(q[1])}`).join("");
  const stars = [], words = [];
  for (const s of sky.stars) { if (s[2] > 5.2) break; const p = at(s[0], s[1]); if (!inside(p)) continue; const r = Math.max(0.9, (5.6 - s[2]) * 0.95); stars.push(`<circle cx="${n(p[0])}" cy="${n(p[1])}" r="${r.toFixed(1)}"/>`); if (names && s[4] && s[2] < 3 && words.length < 9 && p[1] < 320) words.push(`<text x="${n(p[0] + r + 4)}" y="${n(p[1] + 4)}" fill="#cfd6e2" font-size="12">${s[4]}</text>`); }
  if (names) for (const [t, ra, dec] of sky.labels) { const p = at(ra, dec); if (p && p[0] > 40 && p[0] < 320 && p[1] > 20 && p[1] < 320) words.push(`<text x="${n(p[0])}" y="${n(p[1])}" text-anchor="middle" fill="#7f97c4" font-size="13">${t}</text>`); }
  return `<path d="${lines}" stroke="#4c6390" stroke-width="1.6" fill="none"/><g fill="#eef2ff">${stars.join("")}</g>${mark}${words.join("")}`;
}
function drawShower(o, sky, names) {
  let streaks = ""; for (let i = 0; i < 13; i++) { const q = i * 2.4 + o.shower, a0 = 48 + ((i * 37) % 60), b = a0 + 26 + ((i * 53) % 44), c = Math.cos(q), s = Math.sin(q); streaks += `<path d="M${(180 + c * a0).toFixed(1)} ${(180 + s * a0).toFixed(1)}L${(180 + c * b).toFixed(1)} ${(180 + s * b).toFixed(1)}" stroke-width="${1.5 + (i % 3)}"/>`; }
  return svg(chart(sky, o.ra, o.dec, 62, `<g stroke="#e3d0ff" stroke-linecap="round" fill="none">${streaks}<circle cx="180" cy="180" r="30" stroke="#c9a7ff" stroke-width="2" stroke-dasharray="4 6"/></g>`, names) + (names ? say(180, 345, "Drawing. The meteors seem to come out of the ring.") : ""), `Chart of where the ${o.name} come from`);
}
const drawPlace = (o, sky, names) => svg(chart(sky, o.ra, o.dec, 34, '<circle cx="180" cy="180" r="17" fill="none" stroke="#f0b35a" stroke-width="3"/>', names) + (names ? say(180, 345, "Chart of where it is. North is up.") : ""), `Chart of where ${o.name} is`);
// The height of an orbit to scale with the Earth.
function drawOrbit(o, names) { const n = o.rec?.no; if (!n) return null; const h = (398600.4418 / (n / 60) ** 2) ** (1 / 3), r = Math.min(118, 150 / (h / 6371)), q = (r * h) / 6371; return svg(`<circle cx="180" cy="180" r="${r}" fill="#2c5f94"/><circle cx="180" cy="180" r="${r + 3}" fill="none" stroke="#79b6ee" stroke-opacity=".5" stroke-width="4"/><circle cx="180" cy="180" r="${q}" fill="none" stroke="#7fe3e8" stroke-width="1.8" stroke-dasharray="6 5"/><circle cx="${180 + q * 0.7071}" cy="${180 - q * 0.7071}" r="7" fill="#7fe3e8"/>${names ? say(180, 345, "Drawing. The height above the Earth is to scale.") : ""}`, `Drawing of the orbit of ${o.name}`); }
export const drawing = (o, sky, names) => (o.body ? null : o.sat ? drawOrbit(o, names) : o.shower !== undefined ? drawShower(o, sky, names) : o.kind ? drawPlace(o, sky, names) : drawStar(o, names));
