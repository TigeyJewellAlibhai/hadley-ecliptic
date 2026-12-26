// The only parts of the app that use the internet: satellite orbits from CelesTrak and sky photos from the CDS in Strasbourg.
// Everything fetched is kept on this computer and used again without a connection.
const { app, net } = require("electron"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const HOUR = 3600000, AGENT = "HadleyEcliptic/1.0 (desktop telescope app)";
const dir = () => { const d = path.join(app.getPath("userData"), "online"); fs.mkdirSync(d, { recursive: true }); return d; };
const load = (name) => { try { return JSON.parse(fs.readFileSync(path.join(dir(), name), "utf8")); } catch { return null; } };
const save = (name, data) => { const f = path.join(dir(), name); fs.writeFileSync(`${f}.new`, JSON.stringify(data)); fs.renameSync(`${f}.new`, f); };
async function get(url, ms = 12000) {
  const r = await net.fetch(url, { headers: { "User-Agent": AGENT }, credentials: "omit", signal: AbortSignal.timeout(ms) });
  if (r.status !== 200) throw Object.assign(new Error(`${new URL(url).host} answered ${r.status}`), { status: r.status });
  return r;
}

// CelesTrak asks for each list at most once per update (2 hours), and to stop at any answer other than 200.
let asking = null;
async function satellites(now) {
  const old = load("satellites.json") || {}, age = Date.now() - (old.at || 0), sinceTry = Date.now() - (old.tried || 0);
  if (now !== "saved" && age > (now ? 2 : 12) * HOUR && sinceTry > (old.refused ? 2 * HOUR : now ? 3000 : 60000)) {
    asking ??= (async () => {
      const next = { ...old, tried: Date.now(), refused: false };
      try {
        const lists = [];
        for (const group of ["stations", "visual"]) {
          const text = await (await get(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=csv`, 20000)).text();
          if (!/^OBJECT_NAME,/.test(text)) throw Object.assign(new Error("CelesTrak sent something unexpected"), { status: 0 });
          lists.push(text);
        }
        Object.assign(next, { lists, at: Date.now(), problem: "" });
      } catch (e) { next.problem = e.status !== undefined ? e.message : "No internet"; next.refused = e.status !== undefined; }
      save("satellites.json", next);
    })().finally(() => (asking = null));
    await asking;
  }
  const { lists = [], at = 0, problem = "" } = load("satellites.json") || {};
  return { lists, at, problem };
}

// A photo of one place in the sky, from the Digitized Sky Survey. The answer is a data URL, or null without internet.
const SURVEY = ["https://alasky.cds.unistra.fr", "https://alaskybis.cds.unistra.fr"];
async function skyPhoto(ra, dec, fov, cachedOnly) {
  if (![ra, dec, fov].every(Number.isFinite) || Math.abs(dec) > 90 || fov < 0.05 || fov > 5) return null;
  const at = { ra: ra.toFixed(4), dec: dec.toFixed(4), fov: fov.toFixed(2) }, file = path.join(dir(), `p-${crypto.createHash("sha256").update(Object.values(at).join()).digest("hex").slice(0, 20)}.jpg`), url = (b) => `data:image/jpeg;base64,${b.toString("base64")}`;
  try { return url(fs.readFileSync(file)); } catch { if (cachedOnly) return null; }
  for (const host of SURVEY) try {
    const r = await get(`${host}/hips-image-services/hips2fits?${new URLSearchParams({ hips: "CDS/P/DSS2/color", width: "480", height: "480", projection: "TAN", coordsys: "icrs", format: "jpg", ...at })}`, 15000), data = Buffer.from(await r.arrayBuffer());
    if (data.length > 3e6 || data[0] !== 0xff || data[1] !== 0xd8) continue;
    fs.writeFileSync(`${file}.new`, data); fs.renameSync(`${file}.new`, file); return url(data);
  } catch { /* try the second server */ }
  return null;
}
module.exports = { satellites, skyPhoto };
