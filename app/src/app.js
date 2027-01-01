import catalog from "../data/catalog.json";
import * as S from "./astro.js";
import * as L from "./align.js";
import { Link, flashUsb, needsFlashMode, scanForMounts } from "./link.js";
import { SkyMap } from "./skymap.js";
import { orientPicture } from "./orient.js";
import { makeCasing } from "./casing.js";
import { earthField } from "./tilt.js";
import { FAMOUS, parseOrbits, mergeOrbits, look, passes } from "./satellites.js";
import { SHOWERS, events, isActive } from "./events.js";
import * as I from "./info.js";
import { REACH, fromHome, isBeyond, makeWatch } from "./reach.js";
import { makeFollow } from "./follow.js";
import { KEEP, gap, makeSunGuard } from "./sunsafe.js";
import { handSpeeds } from "./hand.js";
import { makeSlider } from "./slider.js";
import { makeTimebar, clockText } from "./timebar.js";
import { creditsPage } from "./credits.js";
import { makeCamera } from "./camera.js";
import { makeGallery } from "./gallery.js";
import { makeGyro } from "./gyro.js";
import { makePhone } from "./phone.js";
import about from "../package.json" with { type: "json" };

const $ = (q, r = document) => r.querySelector(q), api = window.ecliptic;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => localStorage.setItem(k, JSON.stringify(v)) };
const link = new Link();
// The same pages run on Android (docs/develop.md). There api.phone is set, the location comes from the phone, and USB flashing stays on the computer.
const SYSTEM = api.phone ? "the phone" : "Windows", LOCATE = api.phone ? "Use my location" : "Use Windows location";
const st = { place: store.get("place", null), cfg: null, model: null, hello: null, status: null, obs: [], alignTarget: null, alignSel: null, alignTab: null, swap: null, sel: null, filter: "Best now", speed: 2, side: "find", pad: store.get("pad", null), log: [], usbPort: null, device: null, retry: null, up: 0 };
// Until a location is set the map needs somewhere to draw from. Slewing is blocked until then.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Bluetooth codes and names of the mounts this computer has met, by hardware id.
const knownMount = (id) => store.get("mounts", {})[id] || {};
const rememberMount = (id, facts) => store.set("mounts", { ...store.get("mounts", {}), [id]: { ...knownMount(id), ...facts } });
const place = () => st.place || { lat: 40, lon: -75 };
// The mount's own clock is set from this computer on connecting, so both agree.
const now = () => new Date();
// The time that the Sky page shows, up to 12 hours ahead. Only for showing: everything that moves, measures or protects uses now().
const shown = () => timebar.date(), ahead = () => timebar.ahead > 0;

// ---------------------------------------------------------------- small UI helpers
function toast(text, bad) { const d = document.createElement("div"); d.textContent = text; if (bad) d.className = "err"; $("#toasts").append(d); setTimeout(() => d.remove(), bad ? 7000 : 3500); }
// NotFoundError only means that the port chooser was cancelled.
const attempt = async (fn, btn) => { if (btn) btn.disabled = true; try { return await fn(); } catch (e) { if (e.name !== "NotFoundError") toast(e.message, true); return undefined; } finally { if (btn?.isConnected) { btn.disabled = false; render.links(); } } };
function dialog(html, wire) {
  const d = $("#dlg"); if (d.open) d.close("replaced");
  d.innerHTML = html; d.returnValue = "";
  return new Promise((res) => { d.onclose = () => res(d.returnValue); d.showModal(); d.querySelectorAll("[data-close]").forEach((b) => (b.onclick = () => d.close(b.dataset.close))); wire?.(d); });
}
const confirmBox = async (title, text, yes) => (await dialog(`<h3>${esc(title)}</h3><p>${esc(text)}</p><div class="foot"><button data-close="">Cancel</button><button class="primary" data-close="yes">${esc(yes)}</button></div>`)) === "yes";
const eq = () => (st.cfg?.mount || "gem") !== "altaz";
let askedAt = 0; // when the user last had the mount do something
const send = (cmd, args, opt) => { if (!opt?.quiet) askedAt = Date.now(); return link.ask(cmd, args, opt); };

// ---------------------------------------------------------------- objects
const sats = { list: [], at: 0, problem: "", byId: new Map() };
// Position of date, for anything that can be chosen. Satellites are worked out from their orbit.
function positionOf(o, t, at) { if (!o.sat) return S.position(o, t, at); const l = look(o, t, at); return l ? { ...l, dra: 0, ddec: 0 } : { ra: 0, dec: -90, alt: -90, az: 0, dra: 0, ddec: 0 }; }
function lookup(o) {
  if (o.body) return { key: o.body, name: o.body, sub: { Moon: "Moon", Sun: "Our star" }[o.body] || "Planet", body: o.body };
  if (o.star !== undefined) { const s = catalog.stars[o.star]; return { key: `s${o.star}`, name: s[4] || s[5], sub: `Star${s[4] ? `, ${s[5]}` : ""}`, ra: s[0], dec: s[1], mag: s[2] }; }
  const d = catalog.dso[o.dso];
  return { key: `d${o.dso}`, name: d[2] || d[0], sub: [d[2] ? d[0] : "", d[1], d[3].toLowerCase(), d[8] && `in ${d[8]}`].filter(Boolean).join(", "), ra: d[4], dec: d[5], mag: d[6], size: d[7], kind: d[3] };
}
const where = (o, t = now()) => { const p = positionOf(o, t, place()); return o.sat ? p : { ...p, ...S.altAz(p.ra, p.dec, t, place()) }; };
const FILTERS = { "Best now": () => true, "Moon and planets": (o) => o.body, Galaxies: (o) => /^Galaxy/.test(o.kind), Clusters: (o) => /luster/.test(o.kind), Nebulae: (o) => /ebula|remnant/.test(o.kind), Stars: (o) => /^Star/.test(o.sub), Satellites: (o) => o.sat };
const byKey = (k) => (/^n\d/.test(k) ? sats.byId.get(k) : /^m\d/.test(k) ? SHOWERS[k.slice(1)] : byCatalog(k));
const byCatalog = (k) => lookup(k[0] === "s" ? { star: +k.slice(1) } : k[0] === "d" ? { dso: +k.slice(1) } : { body: k });
const all = [...["Sun", ...S.BODIES].map((b) => ({ body: b })), ...catalog.dso.map((_, i) => ({ dso: i })), ...catalog.stars.slice(0, 1200).map((_, i) => ({ star: i }))].map(lookup);
const norm = (s) => s.toLowerCase().replace(/[^a-zα-ω0-9]/g, "").replace(/^messier/, "m");
const index = all.map((o) => { const words = `${o.name}, ${o.sub}`.split(", ").map(norm); return { o, words }; });

function search(q, t = now(), alignable = false) {
  const hit = [], more = alignable ? [] : [...SHOWERS, ...sats.list].map((o) => ({ o, words: [norm(o.name), norm(o.sub), o.sat === 25544 ? "iss" : ""].filter(Boolean) }));
  for (const { o, words } of [...index, ...more]) { const s = Math.min(...words.map((w) => (w === q ? 0 : w.startsWith(q) ? 1 : q.length > 2 && w.includes(q) ? 2 : 9))); if (s < 9) hit.push([s, o]); }
  return hit.sort((a, b) => a[0] - b[0] || (a[1].mag ?? 0) - (b[1].mag ?? 0)).slice(0, 40).map(([, o]) => ({ o, w: where(o, t) }));
}
function listing() {
  const q = norm($("#search").value), t = shown(), f = FILTERS[st.filter];
  if (q) return search(q, t);
  const rows = [];
  if (st.filter === "Satellites") return sats.list.map((o) => ({ o, w: where(o, t) })).filter(({ w }) => w.alt > 10).sort((a, b) => !!FAMOUS[b.o.sat] - !!FAMOUS[a.o.sat] || b.w.lit - a.w.lit || b.w.alt - a.w.alt);
  for (const o of all) {
    if (!f(o) || (o.mag ?? 0) > (o.kind ? 9.5 : 3)) continue;
    if (o.body === "Sun" && !guard.filter) continue;
    if (st.filter === "Best now" && /^Star/.test(o.sub)) continue;
    const w = where(o, t); if (w.alt < 15) continue;
    // What shows well in a small telescope: bright, high up and not spread too thin.
    const mag = o.body ? (w.mag ?? 0) : (o.mag ?? 8), spread = o.kind ? Math.max(0, 2.2 * Math.log10(Math.max(1, (o.size || 5) / 8))) : 0;
    rows.push({ o, w, score: mag + spread + (90 - w.alt) / 25 - (/^M \d/.test(o.sub) || /^M \d/.test(o.name) ? 1.5 : 0) });
  }
  return rows.sort((a, b) => a.score - b.score).slice(0, 60);
}

// ---------------------------------------------------------------- map
const map = new SkyMap($("#map"), catalog, (o) => select(o.key ? byKey(o.key) : lookup(o)));
const amap = new SkyMap($("#amap"), catalog, (o) => alignPick(lookup(o))); // the one on the Align page
$("#amapbar").innerHTML = $(".mapbar").innerHTML; $("#amapbar .layers").remove();
// What the Sky page shows. The Align page always shows everything that can be aligned on.
const LAYERS = [["stars", "Stars"], ["lines", "Constellations"], ["planets", "Moon and planets"], ["galaxies", "Galaxies"], ["clusters", "Star clusters"], ["nebulae", "Nebulae"], ["sats", "Satellites"], ["showers", "Meteor showers"]];
const layers = store.get("layers", {}), goesOnline = () => layers.online !== false;
function refreshSky(m = st.view === "align" ? amap : map) {
  const t = m === map ? shown() : now(); if (m === map) { timebar.draw(); markScope(); } m.setSky(t, place()); m.sun = S.sun(t, place());
  if (m === map) { placeSats(t); m.showers = SHOWERS.filter((s) => isActive(s, t) || st.sel === s).map((s) => ({ key: s.key, name: s.name, active: isActive(s, t), ...S.ofDate(s.ra, s.dec, t) })); }
  m.planets = S.BODIES.map((b) => ({ body: b, ...S.body(b, t, place()) }));
  const chosen = m === map ? st.sel : st.alignTarget?.o || st.alignSel;
  m.selected = chosen ? positionOf(chosen, t, place()) : null;
  if (m === amap) {
    m.marks = st.obs.map((x, i) => ({ ...positionOf(byKey(x.key), t, place()), text: String(i + 1), done: true }));
    m.spots = st.alignTarget || (st.alignTab || "align") !== "align" ? null : goodSpots()?.map;
    if (!st.alignTarget && !st.alignSel) m.marks.push(...alignStars().slice(0, 6).map(({ w }) => ({ ra: w.ra, dec: w.dec })));
  }
  m.draw();
  $(m === map ? "#mapinfo" : "#amapinfo").textContent = `${m === map ? "" : `${t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}  `}${st.place ? `${Math.abs(st.place.lat).toFixed(2)}° ${st.place.lat < 0 ? "S" : "N"}, ${Math.abs(st.place.lon).toFixed(2)}° ${st.place.lon < 0 ? "W" : "E"}` : "Location not set. Set it on the Setup page."}${m.mode === "real" && m.sun.alt > -6 ? `   ${m.sun.alt > -0.8 ? "Daylight" : "Twilight"}: the stars are there but hard to see` : ""}`;
}
// While it tracks, or goes to a star to track it, the telescope stays with that star. Otherwise the sky moves on and it keeps its direction above the ground.
function markScope() {
  const s = st.status, at = link.kind && s?.posKnown && s.ra != null ? { ra: s.ra, dec: s.dec } : null; amap.scope = at;
  map.scope = at && ahead() && !["tracking", "slewing"].includes(s.state) ? { ra: S.mod360(at.ra + S.gmst(shown()) - S.gmst(now())), dec: at.dec } : at;
}
function placeSats(t = shown()) {
  if (layers.sats === false) { map.sats = []; return; }
  const soon = new Date(t.getTime() + 20000), toSun = S.sun(t, place()).vec;
  map.sats = sats.list.flatMap((s) => { const l = look(s, t, place(), toSun); return l && l.alt > 0 ? [{ key: s.key, name: s.name, famous: !!FAMOUS[s.sat], ra: l.ra, dec: l.dec, lit: l.lit, next: look(s, soon, place(), toSun) }] : []; });
}
// Orbits are fetched at most twice a day, or when asked, and kept for use without internet.
async function loadSats(ask) {
  if (!goesOnline() && ask) throw new Error("Turn on \"Use the internet\" first");
  const r = goesOnline() || !sats.at ? await api.satellites(goesOnline() ? !!ask : "saved") : null; if (!r) return;
  const chosen = st.sel?.sat; sats.list = mergeOrbits(...r.lists.map(parseOrbits)); sats.at = r.at; sats.problem = r.problem; sats.byId = new Map(sats.list.map((s) => [s.key, s]));
  if (chosen) st.sel = sats.byId.get(`n${chosen}`) || st.sel;
  drawLayers(); if (st.view === "sky") { refreshSky(map); render.list(); if (st.sel?.sat) render.object(); }
  if (ask) toast(r.problem ? `Could not get new orbits: ${r.problem}` : "Satellite orbits are up to date", !!r.problem);
}
const orbitAge = () => (Date.now() - Math.max(0, ...sats.list.filter((s) => FAMOUS[s.sat]).map((s) => s.epoch), 0)) / 86400000;
const orbitText = () => (!sats.at ? `No satellite orbits yet. They need the internet once${sats.problem && sats.problem !== "No internet" ? `. ${sats.problem}` : ""}.` : `Orbits from ${new Date(sats.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}${orbitAge() > 7 ? ", too old to be exact" : ""}.`);
function drawLayers() {
  const el = $("#layerList");
  el.innerHTML = `${LAYERS.map(([k, t]) => `<label><input type="checkbox" data-k="${k}" ${layers[k] !== false ? "checked" : ""}>${t}</label>`).join("")}<hr><div class="small dim">${esc(orbitText())}</div><button id="orbitBtn">Get new orbits</button><hr><label title="Photos of the sky from the Digitized Sky Survey, orbits from CelesTrak"><input type="checkbox" data-k="online" ${goesOnline() ? "checked" : ""}>Use the internet</label><div class="small dim">Texts and pictures come with the app. The internet adds photos of the sky.</div>`;
  el.onchange = (e) => { layers[e.target.dataset.k] = e.target.checked; store.set("layers", layers); map.layers = layers; if (e.target.dataset.k === "online") { drawLayers(); if (e.target.checked) loadSats().catch(() => {}); render.object(); } refreshSky(map); };
  $("#orbitBtn").onclick = (e) => attempt(() => loadSats(true), e.target);
}
map.layers = layers;
document.addEventListener("pointerdown", (e) => { const d = $(".layers"); if (d.open && !d.contains(e.target)) d.open = false; });
function setMapMode(mode) { map.mode = amap.mode = mode; store.set("map", mode); document.querySelectorAll(".mapbar [data-m]").forEach((b) => b.classList.toggle("on", b.dataset.m === mode)); refreshSky(); }
function face(m, az, alt = 25) { m.view = { az, alt, fov: 90 }; m.draw(); }
document.querySelectorAll(".mapbar").forEach((bar, i) => (bar.onclick = (e) => { const { m, a } = e.target.dataset, on = [map, amap][i]; if (m) setMapMode(m); else if (a === "up") face(on, on.view.az, 89); else if (a) face(on, +a); }));
function select(o, centre) { st.sel = o; const p = positionOf(o, shown(), place()); map.selected = p; if (centre) map.centre(p.ra, p.dec); else map.draw(); if (st.side !== "info" && !$("#sky aside").classList.contains("cam")) side("info"); else render.object(); render.list(); } // the Camera tab names what is chosen, so it stays open

// The map follows the slider at once. The list and the panel take longer to work out, so they follow when it rests.
let mapDue = false, panelDue = null;
const timebar = makeTimebar($("#timebar"), () => {
  if (!mapDue) { mapDue = true; requestAnimationFrame(() => { mapDue = false; refreshSky(map); }); }
  clearTimeout(panelDue); panelDue = setTimeout(() => { if (st.view !== "sky") return; render.list(); if (st.sel && st.side === "info") render.object(); }, 200);
});

// ---------------------------------------------------------------- slewing
function pointAt(o, t = now()) { const p = positionOf(o, t, place()), a = S.apparent(p.ra, p.dec, t, place()); return { ...a, dra: p.dra, ddec: p.ddec }; }
async function goTo(o) {
  if (o.sat || o.shower !== undefined) throw new Error("The scope cannot go to this");
  if (!link.kind) throw new Error("Connect to the mount first");
  if (!st.place) throw new Error("Set your location on the Setup page first");
  if (!st.status?.posKnown) throw new Error("Confirm the start position first, on the Align page");
  const t = now(), p = pointAt(o, t), sunVec = guard.danger();
  if (p.alt < 0) throw new Error(`${o.name} is below the horizon${ahead() && st.view === "sky" ? " right now. The map shows a later time" : ""}`);
  if (guard.tooClose(p.vec)) throw new Error(`${o.body === "Sun" ? "The app does not go to the Sun" : `${o.name} is ${S.separation(p.vec, sunVec).toFixed(0)}° from the Sun, and the app stays ${KEEP}° away from it`}. With a proper solar filter over the front of the tube, slide over "Sun filter" at the top first`);
  // The mount takes the nearest way to point there, and so does this.
  const end = L.settings(st.model, p.vec, st.cfg, st.status)[0], far = !!end && isBeyond(st.cfg, end.a1);
  if (far && !(await confirmBox(`Axis 1 goes past ${REACH}°`, `To reach ${o.name}, axis 1 turns to ${fromHome(st.cfg, end.a1).toFixed(0)}° from home. The telescope could hit the mount there. Make sure that it has room, or choose something else.`, "It has room, slew"))) return false;
  if (far) reach.allow(Date.now());
  st.went = o;
  await travel(end, () => { const q = pointAt(o); return send("goto", { ra: q.ra, dec: q.dec, dra: q.dra, ddec: q.ddec }); });
  return true;
}
// Sends the mount to these axis angles, around the Sun when that is in the way. "last" gives the command for the final part.
let trip = null;
const halt = () => { trip = null; follow.cancel(); };
async function travel(to, last) {
  const from = await send("status"), legs = to ? guard.route(from, to) : [];
  if (!legs) throw new Error("There is no way there that stays clear of the Sun. Try again when the Sun has moved on");
  halt(); if (!legs.length) return last();
  const me = (trip = {}), alive = () => trip === me, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const rest = async () => { for (;;) { const s = await send("status", {}, { quiet: true }); if (!alive() || (!s.moving && s.state === "idle")) return s; await wait(150); } };
  if (from.moving || from.state !== "idle") await send("stop");
  toast("The Sun is in the way, so the mount goes around it");
  (async () => {
    await rest();
    for (const p of legs) {
      if (!alive()) return;
      await send("axis", { a1: p.a1, a2: p.a2 }); await wait(200); const s = await rest();
      if (alive() && (Math.abs(s.a1 - p.a1) > 0.05 || Math.abs(s.a2 - p.a2) > 0.05)) throw new Error("The mount stopped on its way around the Sun");
    }
    if (alive()) await last();
  })().catch((e) => { if (alive()) toast(e.message, true); }).finally(() => { if (alive()) { trip = null; if (st.view === "align") render.align(); } });
}
// ---------------------------------------------------------------- the Sun
const guard = makeSunGuard({ st });
const sunSlide = makeSlider($("#sunSlide"), (on) => { guard.filter = on; $("#sunWarn").hidden = !on; if (st.view === "sky") { render.list(); refreshSky(map); } });
// Without a start position nobody knows where the tube points, so the app can only say so, once for each connection.
let toldBlind = false;
function warnBlind() { if (toldBlind || !guard.blind()) return; toldBlind = true; toast("The app does not know yet where the telescope points, so it cannot keep it away from the Sun. Keep the tube covered by day", true); }
function clearAxes(s, to) { warnBlind(); if (guard.blocks(s, to)) throw new Error("That move goes too close to the Sun"); }
// Called with every new status: stops hand moves and tracking close to the Sun, and warns when the Sun comes to a parked telescope.
async function watchSun() {
  const s = st.status, hand = !!jogTimer && guard.toward(s, ...jogSpeed), found = guard.check(s, hand); if (!hand && !found) return;
  const going = hand || trip || follow.active() || s.moving || s.state !== "idle", away = gap(st.model, s, guard.danger());
  if (going) stopAll();
  api.alert?.("Close to the Sun", `${going ? "The mount was stopped. " : ""}The telescope points ${Math.ceil(away)}° from the Sun. Cover the tube and the finder`);
  const answer = await dialog(`<h3>Close to the Sun</h3><p>${going ? "The mount was stopped. " : ""}The telescope points ${Math.ceil(away)}° from the Sun. ${going ? "" : "The Sun moves 15° an hour, so it can shine straight in. "}Cover the tube and the finder, or move away from the Sun. Never look through the telescope now.</p><div class="foot"><button data-close="">OK</button><button data-close="home">Return home</button></div>`);
  if (answer === "home") attempt(goHome);
}
// Called with every new status: warns when tracking or moving by hand takes axis 1 past 90 degrees from home.
const reach = makeWatch();
async function watchReach() {
  const s = st.status; if (!reach.check(st.cfg, s, Date.now(), follow.active() || !!trip)) return;
  const hand = !!jogTimer; if (hand) jogStop(); // a popup over a held button could miss its release
  const going = !hand && s.state !== "idle", text = `Axis 1 is ${Math.ceil(fromHome(st.cfg, s.a1))}° from home. The telescope could hit the mount. ${hand ? "The move was stopped. Look before you move further." : going ? `It is still ${s.state === "tracking" ? "tracking" : "moving"}.` : "Look before you move further."}`;
  api.alert?.(`Axis 1 is past ${REACH}°`, text);
  const answer = await dialog(`<h3>Axis 1 is past ${REACH}°</h3><p>${esc(text)}</p><div class="foot"><button data-close="">${going ? "Keep going" : "OK"}</button><button data-close="home">Return home</button>${going ? '<button class="stop" data-close="stop">Stop</button>' : ""}</div>`);
  if (answer === "stop") stopAll(); else if (answer === "home") attempt(goHome);
}
// Follows whatever the scope points at now, without a goto. Moving by hand carries on from the new spot.
async function toggleTracking() {
  halt();
  if (st.status?.state === "tracking") { await send("track", { on: 0 }); return toast("Tracking off"); }
  if (!st.place) throw new Error("Set your location on the Setup page first");
  if (!st.status?.posKnown) throw new Error("Confirm the start position first, on the Align page");
  if (guard.danger() && gap(st.model, st.status, guard.danger()) < KEEP) throw new Error("The telescope points too close to the Sun to track there");
  await send("track", { on: 1 }); toast("Tracking what the scope points at");
}
// Drives back to the start position and stops there. The alignment is kept.
async function goHome() {
  if (!link.kind) throw new Error("Connect to the mount first");
  if (!st.status?.posKnown) throw new Error("The mount does not know where it is, so it cannot find its way home. Move it to the start position by hand, then confirm that on the Align page.");
  toast("Returning home"); await travel({ a1: st.cfg.home1, a2: st.cfg.home2 }, () => send("home"));
}
const stopAll = () => { casing.cancel(); halt(); clearInterval(jogTimer); jogTimer = null; if (link.kind) attempt(() => send("stop")); };

// ---------------------------------------------------------------- hand controller
const SPEEDS = [["Fine", 0.01], ["Centre", 0.06], ["Find", 0.4], ["Fast", 99]];
let jogTimer = null, jogSpeed = [0, 0], letGo = false; // letGo: the last hand move ended normally. Slowing down from full speed can outlast the mount's own link check, which then reports a lost link
// What the arrows mean: "sky" is north, south, west and east, "ground" is up, down, left and right. One of the two is simply the motors, the other mostly needs both.
const padMode = () => st.pad || (eq() ? "sky" : "ground"), ownWay = () => padMode() === (eq() ? "sky" : "ground");
let slowAt = 0; // when it last said that a direction is slow
function jogStart(dx, dy, direct) { // direct: turn axis 1 and axis 2 themselves instead of moving along the sky
  if (!link.kind) return toast("Connect to the mount first", true);
  const both = !direct && !ownWay(), v = Math.min(SPEEDS[st.speed][1], st.cfg?.maxrate || 1);
  if (both && !st.place) return toast("Set your location on the Setup page first", true);
  if (both && !(st.status?.posKnown && st.model)) return toast(`${padMode() === "ground" ? "Up, down, left and right" : "North, south, west and east"} only work once the app knows where the telescope points. Confirm the start position on the Align page, or switch the arrows over`, true);
  clearInterval(jogTimer); jogTimer = null; letGo = false; halt(); warnBlind();
  // The mix of both motors changes along the way, so it is worked out again each time. Returns why it cannot go on, if so.
  const aim = () => {
    let v1 = dx * v, v2 = dy * v;
    if (both) {
      if (!st.status?.posKnown) return "The mount no longer knows where it points";
      const h = handSpeeds({ model: st.model, cfg: st.cfg, place: place(), s: st.status, frame: padMode(), dx, dy, speed: v });
      if (h.end) return padMode() === "ground" ? (dy > 0 ? "It points straight up, so it cannot go higher" : "It points straight down") : "It is at the pole. Any way from here leads away from it";
      if (h.limit) return `Axis ${h.limit} is at its travel limit, so it cannot go further that way`;
      if (h.part < 0.25 && Date.now() - slowAt > 60000) { slowAt = Date.now(); toast("Axis 1 has to turn a long way for this direction, so it moves slowly here"); }
      ({ v1, v2 } = h);
    } else if (!direct && eq()) { v1 = -v1; if (st.status && Math.cos((st.status.a2 - (st.model?.z || 0)) * S.D) < 0) v2 = -v2; } // east is a smaller hour angle; past the pole north is a smaller angle
    if ((both || !jogTimer) && guard.toward(st.status, v1, v2)) return "That way leads to the Sun. Move another way";
    jogSpeed = [v1, v2]; return "";
  };
  const no = aim(); if (no) return toast(no, true);
  const go = () => { const why = both && aim(); if (why) { jogStop(); return toast(why, true); } send("jog", { v1: jogSpeed[0], v2: jogSpeed[1] }, { quiet: true, timeout: 900 }).catch(() => {}); };
  send("jog", { v1: jogSpeed[0], v2: jogSpeed[1] }).catch((e) => { jogStop(); toast(e.message, true); });
  jogTimer = setInterval(go, 250);
}
function jogStop() { if (!jogTimer) return; clearInterval(jogTimer); jogTimer = null; send("jog", { v1: 0, v2: 0 }).then(() => (letGo = true)).catch(() => send("stop").catch(() => {})); }
function drawPad(el) {
  const sky = padMode() === "sky", t = sky ? ["N", "W", "E", "S"] : ["▲", "◀", "▶", "▼"], d = [[0, 1], [-1, 0], [1, 0], [0, -1]];
  el.innerHTML = `<div class="ways" role="group" aria-label="What the arrows mean"><button data-pad="sky" class="${sky ? "on" : ""}" aria-pressed="${sky}" title="Along the sky, toward and around the pole">N / S / W / E</button><button data-pad="ground" class="${sky ? "" : "on"}" aria-pressed="${!sky}" title="As you see it from the ground, the same as on the map">Up / down / left / right</button></div><div class="pad"><div class="keys">${["n", "w", "e", "s"].map((c, i) => `<button class="${c}" data-i="${i}" aria-label="Move ${sky ? { n: "north", w: "west", e: "east", s: "south" }[c] : { n: "up", w: "left", e: "right", s: "down" }[c]}">${t[i]}</button>`).join("")}</div><div class="speeds">${SPEEDS.map(([n, v], i) => `<button data-s="${i}" class="${i === st.speed ? "on" : ""}">${n} <span class="dim">${v > 50 ? "full speed" : v >= 0.1 ? `${v}°/s` : `${(v * 60).toFixed(1)}′/s`}</span></button>`).join("")}</div></div>${el.id === "padAlign" ? `<div class="axes">${[1, 2].map((i) => `<span>Axis ${i}</span><output data-angle="${i}"></output><button data-ax="${i}" data-way="-1" aria-label="Turn axis ${i} backward">−</button><button data-ax="${i}" data-way="1" aria-label="Turn axis ${i} forward">+</button>`).join("")}</div>` : ""}<div class="under"><button class="needlink tracking" title="Follows whatever the scope points at now. You can still move by hand">Start tracking</button><button class="needlink home" title="Drives the scope back to its start position and stops there">Return home</button></div>`;
  $(".home", el).onclick = (e) => attempt(goHome, e.target);
  $(".tracking", el).onclick = (e) => attempt(toggleTracking, e.target);
  drawTracking();
  const hold = (b, ...way) => { b.onpointerdown = (e) => { b.setPointerCapture(e.pointerId); jogStart(...way); }; b.onpointerup = b.onpointercancel = b.onlostpointercapture = jogStop; };
  el.querySelectorAll(".keys button").forEach((b) => hold(b, ...d[b.dataset.i]));
  el.querySelectorAll("[data-ax]").forEach((b) => hold(b, b.dataset.ax === "1" ? +b.dataset.way : 0, b.dataset.ax === "2" ? +b.dataset.way : 0, true));
  drawAngles();
  el.querySelectorAll("[data-pad]").forEach((b) => (b.onclick = () => { jogStop(); store.set("pad", (st.pad = b.dataset.pad)); render.pads(); render.links(); }));
  el.querySelectorAll("[data-s]").forEach((b) => (b.onclick = () => { st.speed = +b.dataset.s; render.pads(); render.links(); }));
}

function drawTracking() {
  const s = link.kind ? st.status : null, on = s?.state === "tracking", busy = !!s && !on && (s.moving || s.state !== "idle");
  document.querySelectorAll(".tracking").forEach((b) => { b.disabled = !link.kind || busy; if (!busy) { b.textContent = on ? "Stop tracking" : "Start tracking"; b.classList.toggle("on", on); } });
}
function drawAngles() { document.querySelectorAll("[data-angle]").forEach((o) => { const v = st.status?.[`a${o.dataset.angle}`]; o.textContent = v == null ? "" : `${v.toFixed(2)}°`; });
  for (const i of [1, 2]) { const o = $(`[data-o="now${i}"]`), s = st.status; if (o) o.textContent = s?.[`a${i}`] == null ? "" : `${s[`steps${i}`] == null ? "" : `${s[`steps${i}`].toLocaleString()} steps, `}${s[`a${i}`].toFixed(2)}°`; }
}

// ---------------------------------------------------------------- alignment
const mountName = () => st.cfg?.mount || "gem";
const startText = () => (mountName() === "altaz" ? "Point the tube level and due north." : `Point the tube along the polar axis, at the ${place().lat < 0 ? "south" : "north"} celestial pole${mountName() === "gem" ? ", with the tube straight on top of the mount" : ""}.`);
async function sendModel(m) { const a = { z: m.z, q: m.q }; m.r.forEach((v, i) => (a[`r${i}`] = v)); await send("model", a); st.model = m; }
// The stars used are kept on this computer, so more can be added after the app or the link restarts.
// They only count while the mount still holds the alignment that was worked out from them.
const sameModel = (a, b) => a && b && Math.abs(a.z - b.z) < 1e-4 && a.r.every((v, i) => Math.abs(v - b.r[i]) < 1e-7);
function keepStars() { const all = store.get("stars", {}); all[st.hello.hwid] = { obs: st.obs, model: { r: st.model.r, z: st.model.z, rms: st.model.rms, residuals: st.model.residuals, tilt: st.model.tilt, poleAlt: st.model.poleAlt, poleAz: st.model.poleAz } }; store.set("stars", all); }
function restoreStars() { const s = store.get("stars", {})[st.hello.hwid]; if (st.model.q === 2 && sameModel(s?.model, st.model)) { st.obs = s.obs; st.model = { ...s.model, ...st.model }; } }

async function confirmStart() {
  await send("setpos", { home: 1 });
  st.obs = []; st.alignTarget = st.alignSel = st.swap = null; st.alignTab = "align";
  await sendModel(L.defaultModel(mountName(), place()));
  st.status = await send("status"); keepStars();
  toast("Start position set"); render.state(); render.align(); faceNext();
}
// Adds what is in the middle of the view to the alignment, or measures an earlier entry again.
async function record(o, replace) {
  const s = await send("status"), t = now();
  if (s.state !== "tracking" && s.moving) throw new Error("Wait for the mount to stop");
  if (replace == null) { const i = st.obs.findIndex((x) => x.key === o.key); if (i >= 0) replace = i; } // the same star again replaces its old measurement
  const x = { key: o.key, name: o.name, e: pointAt(o, t).vec, a1: s.a1, a2: s.a2, t: t.getTime() };
  if (replace == null) st.obs.push(x); else st.obs[replace] = x;
  await refit(); if (replace == null) faceNext();
  toast(replace == null ? `${o.name} added` : `${o.name} measured again`);
}
// Starts over from a first guess, without stars.
async function freshModel(m) { st.obs = []; st.alignTarget = st.alignSel = st.swap = null; await sendModel(m || L.defaultModel(mountName(), place())); keepStars(); }
async function refit() {
  st.alignTarget = st.alignSel = st.swap = null;
  await sendModel(st.obs.length ? L.fit(st.obs, mountName(), place()) : L.defaultModel(mountName(), place()));
  keepStars(); render.align();
}
// One star is enough to recover after a restart, as long as the mount's feet have not moved.
async function resync(o) {
  const s = await send("status"), e = pointAt(o).vec, best = L.settings(st.model, e, { min1: -720, max1: 720, min2: -720, max2: 720 }, s)[0];
  await send("setpos", { a1: best.a1, a2: best.a2 });
  st.status = await send("status"); st.alignSel = null;
  toast(`Synced on ${o.name}`); render.state(); render.align();
}
function alignPick(o) {
  if (st.alignTarget) return toast(`Finish with ${st.alignTarget.o.name} first, or cancel it`);
  st.alignSel = o; st.alignTab = "align"; render.align();
}
// Slews to an object and then waits for the user to centre it.
async function alignOn(o, replace) { if (await goTo(o)) { st.alignTarget = { o, replace }; st.alignSel = null; st.alignTab = "align"; render.align(); } }
// Only the first star may be centred by moving the tripod, because that spoils every star measured before. An alt-az base has to stay level.
const tripodStar = (key, replace) => eq() && st.obs.every((x, i) => i === replace || x.key === key);
// Where the next star should be, shaded on the map. Worked out again when the stars, the mount or the Sun have moved.
let spots = null;
function goodSpots() {
  const s = st.status; if (!link.kind || !s?.posKnown || !st.model || !st.cfg || !st.place || st.swap != null) return null;
  const key = JSON.stringify([st.obs.map((x) => [x.a1, x.a2]), st.model.r, st.model.z, mountName(), place(), st.cfg, Math.round(s.a1 / 5), Math.round(s.a2 / 5), Math.floor(now() / 60000), guard.filter]);
  if (spots?.key === key) return spots;
  const inside = L.goodSpots(st.obs, st.model, mountName(), place(), st.cfg, s), h = S.horizonMatrix(place()), step = 5, rows = [];
  if (inside) for (let alt = L.LOWEST - step; alt <= L.HIGHEST + step; alt += step) rows.push([...Array(360 / step)].map((_, j) => (guard.tooClose(S.mulT(h, S.fromAltAz(j * step, alt))) ? -1 : inside(j * step, alt))));
  return (spots = { key, inside, map: inside && { from: L.LOWEST - step, step, rows } });
}
function alignStars() {
  const t = now(), out = [], inside = goodSpots()?.inside;
  for (let i = 0; i < 90 && (inside || out.length < 12); i++) {
    const o = lookup({ star: i }); if (!catalog.stars[i][4]) continue;
    const w = where(o, t); if (w.alt < 25 || w.alt > 80) continue;
    const p = pointAt(o, t); if (st.cfg && st.model && !L.settings(st.model, p.vec, st.cfg, { a1: 0, a2: 0 }).length) continue;
    // Prefer stars far from those already used.
    const gap = Math.min(90, ...st.obs.map((x) => S.separation(x.e, p.vec))); if (gap < 12) continue;
    out.push({ o, w, gap, score: (o.mag ?? 0) - gap / 20 });
  }
  out.sort((a, b) => a.score - b.score);
  const good = inside ? out.filter(({ w }) => inside(w.az, w.alt) > 0) : [];
  return good.length > 2 ? good : out;
}

// Turns the map to the best next star, so that the shaded part is in sight.
function faceNext() { const next = goodSpots()?.map && alignStars()[0]; if (next) amap.centre(next.w.ra, next.w.dec); }

const compass = (az) => ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"][Math.round(az / 45) % 8];
// Why the tripod is no good for centring this one, if so.
const tripodNo = (w) => ({ side: `It is toward the ${Math.sin(w.az * S.D) > 0 ? "east" : "west"}, where tilting the tripod barely moves it.`, high: "It is high up, where turning the tripod barely moves it." })[L.tripodSpot(w)];
const quality = (n, m) => (!n ? "" : n === 1 ? "Pointing is good near this one. Add another, well apart from it, to cover the whole sky." : m.rms < 0.05 ? "Excellent. Everything should land in a low-power eyepiece." : m.rms < 0.2 ? "Good enough to find things with a low-power eyepiece." : "The stars do not agree well with each other.");

function alignOrient(el, { on, lost }) {
  const guided = st.place && casing.position(el, $("#orient"), { on, lost }); if (guided === true) return;
  if (!st.place) { $("#orient").innerHTML = "<p>The angles depend on where you are, so set your location first.</p>"; el.innerHTML = '<h3>Place the mount</h3><p>Set your location on the Setup page to see the angles.</p><button class="primary" id="toSetup">Set location</button>'; $("#toSetup").onclick = () => show("setup"); return; }
  const south = st.place.lat < 0, lat = Math.round(Math.abs(st.place.lat)), pole = south ? "south" : "north", i = catalog.stars.findIndex((s) => s[4] === "Polaris"), p = !south && i >= 0 && where(lookup({ star: i }));
  $("#orient").innerHTML = orientPicture({ mount: mountName(), lat: st.place.lat, polaris: p && p.alt > 0 ? p : null });
  if (guided === "plain") return;
  el.innerHTML = `<h3>Place the mount</h3><p class="dim">Within a few degrees is fine. The stars correct the rest.</p><ol>${eq() ? `<li><b>Tilt it.</b> Axis 1, the one that follows the sky, rises ${lat}° above level, your latitude. If it comes straight out of the plate under the mount, that plate leans ${90 - lat}°. A tilted tripod tips over more easily, so put one leg under the side it leans toward.</li><li><b>Turn it</b> until axis 1 points true ${pole}${south ? "" : ", at Polaris"}.</li>` : "<li><b>Level the base.</b></li>"}<li><b>Move the scope to its start position.</b> ${esc(startText())}</li></ol>${on ? `<button class="${lost ? "primary" : ""}" id="startBtn">${lost ? "It is in the start position" : "Start over from here"}</button>${lost ? "" : '<p class="dim" style="margin-top:8px">This moves nothing: it takes the way the scope points now as its start position, and forgets the alignment. To drive the scope back there, use Return home.</p>'}` : "<p>Connect to the mount to go on.</p>"}<div id="senseCard"></div>`;
  if (on && eq()) casing.position($("#senseCard"), $("#orient"), { on, lost });
  if ($("#startBtn")) $("#startBtn").onclick = async (e) => { if (!lost && !(await confirmBox("Start the alignment again?", `Nothing will move. This forgets the current alignment and takes the way the scope points now as its start position. ${startText()}`, "It is in the start position"))) return; attempt(confirmStart, e.target); };
}

function alignStep(el, { n, m, on, lost, resume }) {
  if (!on) { el.innerHTML = "<h3>Align</h3><p>Connect to the mount to begin.</p>"; return; }
  if (lost && !resume) { el.innerHTML = '<h3>Start position first</h3><p>The mount needs to know roughly where it points before it can find a star.</p><button class="primary" id="toOrient">Show me how to place it</button>'; $("#toOrient").onclick = () => { st.alignTab = "orient"; render.align(); }; return; }
  const t = st.alignTarget, o = st.alignSel;
  if (t) {
    const slewing = st.status.state === "slewing" || !!trip, first = tripodStar(t.o.key, t.replace), no = first && tripodNo(where(t.o)), name = esc(t.o.name);
    const how = !first ? `Bring it to the middle with the buttons below, slower as you get close.</p>${st.obs.length ? '<p class="dim">Do not move the tripod. That would spoil the stars you already centred.</p>' : ""}`
      : no ? `Bring it to the middle with the buttons below, slower as you get close.</p><p class="dim">${no} To move the tripod instead, cancel and choose a star toward the south or north, 30 to 60° up.</p>`
      : `Leave the Barlow out for now.</p><p>If it is a few degrees off, moving the tripod is quicker than the buttons:</p><ol><li><b>Turn and tilt the tripod</b> until ${name} is close to the middle. Hold the scope while you do, because a tilted tripod tips over easily.</li><li><b>Lock the tripod.</b> From here on it must not move.</li><li><b>Finish with the buttons below</b>, slower as you get close.</li></ol><p class="dim">More than about 5° off? Check the tilt, true ${place().lat < 0 ? "south" : "north"} and the start position on the Position tab first.</p>`;
    el.innerHTML = `<h3>${slewing ? "Slewing to" : "Centre"} ${esc(t.o.name)}</h3><p>${slewing ? "Wait for it to arrive." : `Find ${name} in the finder, then in the eyepiece. ${how}`}${slewing ? "</p>" : ""}<div class="row"><button class="primary" id="centredBtn" ${slewing ? "disabled" : ""}>It is centred</button><button id="cancelBtn">Cancel</button></div>${t.replace != null ? `<p class="dim" style="margin-top:10px">This replaces measurement ${t.replace + 1}.</p>` : ""}`;
    $("#centredBtn").onclick = (e) => attempt(() => record(t.o, t.replace), e.target);
    $("#cancelBtn").onclick = () => { st.alignTarget = null; render.align(); };
    return;
  }
  if (o) {
    const w = where(o), low = w.alt < 0, head = `<h3>${esc(o.name)}</h3><p class="dim">${esc(o.sub)}. ${low ? "Below the horizon now." : `${w.alt.toFixed(0)}° up, ${compass(w.az)}.`}</p>`, back = '<button id="backBtn">Choose another</button>';
    if (st.swap != null) {
      const old = st.obs[st.swap];
      el.innerHTML = `${head}<p>Was it really ${esc(o.name)} that you centred, and not ${esc(old.name)}?</p><div class="row"><button class="primary" id="swapBtn">Yes, correct it</button>${back}</div>`;
      $("#swapBtn").onclick = (e) => attempt(async () => { const was = new Date(old.t); const p = pointAt(o, was); if (p.alt < 0) throw new Error(`${o.name} was below the horizon then`); st.obs[st.swap] = { ...old, key: o.key, name: o.name, e: p.vec }; await refit(); toast(`Changed to ${o.name}`); }, e.target);
    } else if (resume) {
      el.innerHTML = `${head}<p>The mount restarted. Centre ${esc(o.name)} with the buttons below, then sync. This brings the whole alignment back, as long as the mount's feet have not moved.</p><div class="row"><button class="primary" id="syncBtn" ${low ? "disabled" : ""}>It is centred, sync</button>${back}</div>`;
      $("#syncBtn").onclick = (e) => attempt(() => resync(o), e.target);
    } else {
      const used = st.obs.findIndex((x) => x.key === o.key);
      el.innerHTML = `${head}${used >= 0 ? `<p>Already used as number ${used + 1}. Centring it again replaces that measurement.</p>` : /Galaxy|ebula|luster/.test(o.kind || "") ? '<p class="dim">It has no sharp middle, so a star or planet aligns better.</p>' : ""}${!low && tripodStar(o.key) && tripodNo(w) ? `<p class="dim">${tripodNo(w)} For the first star, one toward the south or north and 30 to 60° up is better.</p>` : ""}${!low && n && used < 0 && spots?.inside && !(spots.inside(w.az, w.alt) > 0) ? `<p class="dim">It is outside the shaded part of the map, so it helps less than a star in there.</p>` : ""}<div class="row"><button class="primary" id="slewBtn" ${low ? "disabled" : ""}>Slew to it</button><button id="hereBtn" ${low ? "disabled" : ""}>It is already centred</button>${back}</div>`;
      $("#slewBtn").onclick = (e) => attempt(() => alignOn(o), e.target);
      $("#hereBtn").onclick = (e) => attempt(() => record(o), e.target);
    }
    $("#backBtn").onclick = () => { st.alignSel = null; render.align(); };
    return;
  }
  const title = st.swap != null ? `What was number ${st.swap + 1} really?` : resume ? "Pick up where you left off" : ["Choose your first star", "Add a second star", "Add a third star"][n] || "Add another star";
  const hint = st.swap != null ? "Click the star or planet that you had centred." : resume ? "The mount restarted but remembers its alignment. Click any star you can see, centre it and sync." : n === 1 ? `Do not skip this one: with one star everything can look right while axis 1 still points the wrong way. The shaded part of the map is where it helps most. ${eq() ? "Leave the tripod where it is and use only the buttons. " : ""}If the tripod gets bumped, remove the stars on the Alignments tab and start again.` : n ? quality(n, m) + (m.rms >= 0.2 ? " See the Alignments tab." : "") + (n === 2 ? " A third star" : " Another star") + " helps most in the shaded part of the map." : `${eq() ? "Best is a bright star in the shaded parts of the map, toward the south or north and 30 to 60° up. Then you can centre it by moving the tripod, which barely works in the east, in the west or overhead. " : ""}Click anything on the map, or take one of these bright stars. They are ringed on the map.`;
  el.innerHTML = `<h3>${title}</h3><p>${hint}</p><input type="search" id="alignFind" placeholder="Or find by name" autocomplete="off" spellcheck="false" aria-label="Find an object to align on"><div id="alignPicks"></div>${st.swap != null ? '<button id="noSwap">Cancel</button>' : ""}`;
  const picks = () => {
    const q = norm($("#alignFind").value), rows = q ? search(q, now(), true).filter(({ w }) => w.alt > 0).slice(0, 12) : alignStars().slice(0, 6);
    $("#alignPicks").innerHTML = rows.map(({ o: x, w }) => `<button class="pick" data-k="${x.key}"><b>${esc(x.name)}</b><span>${w.alt.toFixed(0)}° up</span><small>${esc(x.sub)}</small><small>${compass(w.az)}</small></button>`).join("") || `<p class="dim">${q ? "Nothing by that name is up." : "No bright stars are well placed right now."}</p>`;
    el.querySelectorAll("[data-k]").forEach((b) => (b.onclick = () => { const x = byKey(b.dataset.k), p = where(x); amap.centre(p.ra, p.dec); alignPick(x); }));
  };
  $("#alignFind").oninput = picks; picks();
  if ($("#noSwap")) $("#noSwap").onclick = () => { st.swap = null; render.align(); };
}

function alignList(el, { n, m, on, lost }) {
  if (!on) { el.innerHTML = "<h3>Alignments</h3><p>Connect to the mount to see them.</p>"; return; }
  if (!n) { el.innerHTML = `<h3>Alignments</h3><p>${m?.q === 2 ? "The mount is aligned, but this computer does not have the list of stars that were used. Adding a star starts a new list." : "Nothing yet. Every star, planet or object that you align on is listed here."}</p>`; return; }
  const issues = L.diagnose(st.obs, mountName(), place(), st.cfg), worst = n > 2 && m.residuals ? m.residuals.indexOf(Math.max(...m.residuals)) : -1, off = lost || st.alignTarget ? "disabled" : "";
  el.innerHTML = `<h3>Alignments</h3><p>${quality(n, m)}</p>${st.obs.map((x, i) => { const w = where(byKey(x.key)), e = n > 1 && m.residuals?.[i]; return `<div class="entry"><div class="top"><span class="badge">${i + 1}</span><b>${esc(x.name)}</b><span class="${e > 0.2 && i === worst ? "bad" : "dim"}">${n > 1 && e != null ? `${S.fmtAngle(e)} off` : ""}</span></div><div class="dim small">Centred at ${new Date(x.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. ${w.alt > 0 ? `Now ${w.alt.toFixed(0)}° up, ${compass(w.az)}` : "Now below the horizon"}</div><div class="row"><button data-goto="${i}" ${w.alt > 0 ? off : "disabled"}>Go to</button><button data-again="${i}" ${w.alt > 0 ? off : "disabled"}>Realign</button><button data-swap="${i}" ${off}>Wrong star</button><button data-del="${i}" ${off}>Remove</button></div></div>`; }).join("")}
  ${n > 1 ? `<dl><dt>Typical error</dt><dd>${S.fmtAngle(m.rms)}</dd>${m.poleAlt != null ? `<dt>Axis 1 height</dt><dd>${S.fmtAngle(m.poleAlt)} too ${m.poleAlt > 0 ? "high" : "low"}</dd><dt>Axis 1 direction</dt><dd>${S.fmtAngle(m.poleAz)} too far ${m.poleAz > 0 !== place().lat < 0 ? "east" : "west"}</dd>` : m.tilt != null ? `<dt>Base tilt</dt><dd>${S.fmtAngle(m.tilt)}</dd>` : ""}</dl><p class="dim">The app already allows for this, so there is no need to move the mount.${n === 2 ? " A third star makes these figures reliable." : ""}</p>` : ""}${issues.map((i, k) => `<p class="bad">${esc(i.text)}${i.kind === "gearing" ? ` <button data-fix="${k}">Use these values</button>` : ""}</p>`).join("")}<div class="row"><button id="addBtn" class="primary">Add another</button>${casing.canLearn() ? `<button id="learnBtn" ${lost || casing.busy() ? "disabled" : ""}>Correct the sensors</button>` : ""}</div>${casing.canLearn() ? '<p class="dim" style="margin-top:8px">The stars show how axis 1 really stands. This teaches it to the tilt sensor and compass, for a better start next time. Do it before you move the mount.</p>' : ""}`;
  if ($("#learnBtn")) $("#learnBtn").onclick = (e) => attempt(casing.learnFromStars, e.target);
  const each = (k, fn) => el.querySelectorAll(`[data-${k}]`).forEach((b) => (b.onclick = () => attempt(() => fn(+b.dataset[k]), b)));
  each("goto", async (i) => { if (await goTo(byKey(st.obs[i].key))) toast(`Slewing to ${st.obs[i].name}`); });
  each("again", (i) => alignOn(byKey(st.obs[i].key), i));
  each("swap", async (i) => { st.swap = i; st.alignSel = null; st.alignTab = "align"; render.align(); });
  each("del", async (i) => { st.obs.splice(i, 1); await refit(); });
  each("fix", async (k) => { const i = issues[k]; await saveConfig({ steps1: Math.round(i.steps1), steps2: Math.round(i.steps2) }); toast("Gearing updated. Return to the start position and align again."); });
  $("#addBtn").onclick = () => { st.alignTab = "align"; render.align(); };
}

// ---------------------------------------------------------------- the Sky page panel
const showDay = ([m, d]) => new Date(2000, m - 1, d).toLocaleDateString([], { month: "short", day: "numeric" });
function bodyFacts(name, t) { const i = S.illumination(name, t); return { lit: i.lit, far: name === "Moon" ? `${Math.round(i.km / 1000).toLocaleString()} thousand km` : `${(i.km / 1e6).toFixed(0)} million km` }; }
function drawSatNow() {
  const el = $("#satNow"), l = st.sel?.sat && look(st.sel, shown(), place()); if (!el) return;
  el.textContent = !l ? "its orbit is too old to use" : l.alt > 0 ? `${l.alt.toFixed(0)}° up, ${compass(l.az)}, ${Math.round(l.range).toLocaleString()} km away${l.lit ? ", lit by the Sun" : ", in the Earth's shadow"}` : `below the horizon, ${Math.round(l.height).toLocaleString()} km high`;
}
function drawPasses(o) {
  const next = passes(o, now(), 48, place()), good = next.filter((p) => p.seen), rows = (good.length ? good : next).slice(0, 4), day = (d) => d.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
  $("#satPasses").innerHTML = rows.length ? `<table class="passes"><tr><th>${good.length ? "Visible passes" : "Next passes, none visible"}</th><th>Highest</th><th>Lasts</th></tr>${rows.map((p) => `<tr><td>${p.ongoing ? "now" : day(p.seenFrom || p.start)}</td><td>${p.peak.toFixed(0)}°, ${compass(p.peakAz)}</td><td>${Math.max(1, Math.round((p.end - p.start) / 60000))} min</td></tr>`).join("")}</table>` : '<p class="dim small">It does not rise above 10° here in the next two days.</p>';
}
// The text and the picture ship with the app. With internet there is also a photo of that place in the sky.
const SURVEY_CREDIT = "Digitized Sky Survey (STScI/NASA), coloured and served by CDS hips2fits";
const enlarge = (o, html, note) => dialog(`<h3>${esc(o.name)}</h3><div class="large">${html}</div><p class="small dim">${esc(note)}</p><div class="foot"><button data-close="">Close</button></div>`, (d) => d.classList.add("wide")).then(() => $("#dlg").classList.remove("wide"));
function drawAbout(o) {
  const el = $("#about"), pic = $("#pic"), shot = I.picture(o), says = I.text(o), title = I.articleTitles(o)[0], note = shot ? `${shot.credit}, ${shot.licence}` : "", terms = shot && I.LICENCES[shot.licence];
  el.innerHTML = `${says ? `<p>${esc(says)}</p>` : ""}<div id="photo"></div><p class="small">${shot ? `Picture: ${esc(shot.credit)}, ${terms ? `<a href="${terms}" target="_blank">${esc(shot.licence)}</a>` : esc(shot.licence)}. Made smaller. ` : ""}${title ? `<a href="https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}" target="_blank">Read more on Wikipedia</a>` : ""}</p>`;
  const put = (html, large, text) => { pic.innerHTML = html; pic.firstChild.onclick = () => enlarge(o, large, text); };
  if (shot) { const img = `<img src="${esc(shot.src)}" alt="Picture of ${esc(o.name)}">`; put(img, img, note); }
  else { const small = I.drawing(o, catalog); if (small) put(small, I.drawing(o, catalog, true), o.sat || o.shower !== undefined || o.kind ? "Drawn by the app" : "Drawn by the app from the star's type, brightness and distance"); }
  if (o.body || o.sat || o.shower !== undefined || shot) return;
  const fov = o.kind ? Math.max(0.12, Math.min(3, ((o.size || 5) * 1.7) / 60)) : 0.5;
  api.skyPhoto(o.ra, o.dec, fov, !goesOnline()).catch(() => null).then((src) => {
    if (!src || st.sel?.key !== o.key || $("#photo") === null) return;
    const text = `${fov < 1 ? `${Math.round(fov * 60)}′` : `${fov.toFixed(1)}°`} wide. ${SURVEY_CREDIT}.`, img = `<img src="${src}" alt="Photo of the sky around ${esc(o.name)}">`;
    if (o.kind) { put(img, img, text); $("#photo").innerHTML = `<p class="small">Photo: ${esc(SURVEY_CREDIT)}.</p>`; }
    else { $("#photo").innerHTML = `${img}<p class="small">The sky around it, ${esc(text)}</p>`; $("#photo img").onclick = () => enlarge(o, img, text); }
  });
}
// The edge of the panel can be dragged. A double click goes back to the normal width.
document.querySelectorAll("aside").forEach((el) => {
  const grip = document.createElement("div"), key = `side-${el.parentElement.id}`, cam = () => el.classList.contains("cam"); // with the camera's picture in it, the panel has a width of its own
  const set = (w, c = cam()) => { const name = c ? "--cam" : "--side"; if (w) el.style.setProperty(name, `${Math.round(w)}px`); else el.style.removeProperty(name); store.set(c ? `${key}-cam` : key, w); };
  grip.className = "grip"; grip.title = "Drag to make the panel wider"; el.prepend(grip); let from = null;
  if (store.get(key, 0)) set(store.get(key, 0), false); if (store.get(`${key}-cam`, 0)) set(store.get(`${key}-cam`, 0), true);
  grip.onpointerdown = (e) => { from = { x: e.clientX, w: el.offsetWidth }; grip.setPointerCapture(e.pointerId); grip.classList.add("on"); e.preventDefault(); };
  grip.onpointermove = (e) => { if (from) set(Math.max(cam() ? 620 : 280, Math.min(innerWidth * (cam() ? 0.8 : 0.65), from.w + from.x - e.clientX))); };
  grip.onpointerup = grip.onpointercancel = () => { from = null; grip.classList.remove("on"); };
  grip.ondblclick = () => set(0);
});
function side(tab) { st.side = tab; document.querySelectorAll("#sideTabs button").forEach((b) => b.classList.toggle("on", b.dataset.t === tab)); $("#findPane").hidden = tab !== "find"; $("#object").hidden = tab !== "info"; if (tab === "info") render.object(); $("#eventPane").hidden = tab !== "events"; $("#cameraPane").hidden = tab !== "camera"; if (tab === "events") drawEvents(); phone.side(); camera.draw(); }
let eventList = null;
async function drawEvents() {
  const el = $("#eventPane"), t = now(), p = place(), key = `${p.lat.toFixed(1)},${p.lon.toFixed(1)},${Math.floor(t / 3600000)},${sats.at}`;
  if (!st.place) { el.innerHTML = '<p class="empty">Set your location on the Setup page to see what is coming up where you are.</p>'; return; }
  if (eventList?.key !== key) {
    if (!eventList) el.innerHTML = '<p class="empty">Working out what is coming up…</p>';
    const list = await events(t, p);
    for (const s of sats.list.filter((x) => FAMOUS[x.sat])) for (const v of passes(s, t, 48, p, 15).filter((x) => x.seen)) list.push({ kind: "sat", key: s.key, at: v.seenFrom, now: v.ongoing, title: `${s.name} passes over`, text: `Up to ${v.peak.toFixed(0)}° high in the ${compass(v.peakAz)}, for ${Math.max(1, Math.round((v.end - v.start) / 60000))} min. A steady bright light, easy to see without a telescope.` });
    eventList = { key, list: list.sort((a, b) => !!b.now - !!a.now || a.at - b.at) };
    if (st.side !== "events") return;
  }
  const when = (e) => (e.now ? `Now${e.kind === "meteors" ? (e.at > t - 43200000 ? `, peak ${day(e.at)}` : `, peaked ${day(e.at)}`) : ""}` : day(e.at, ["sun", "eclipse", "sat", "pair"].includes(e.kind))), day = (d, hour) => d.toLocaleString([], { weekday: "short", month: "short", day: "numeric", ...(d.getFullYear() !== t.getFullYear() && { year: "numeric" }), ...(hour && { hour: "numeric", minute: "2-digit" }) });
  el.innerHTML = eventList.list.map((e, i) => `<${e.key ? "button" : "div"} class="event ${e.key ? "" : "off"}" data-i="${i}"><span class="when">${esc(when(e))}</span><br><b>${esc(e.title)}</b><small>${esc(e.text)}</small>${e.warn ? `<small class="warn">${esc(e.warn)}</small>` : ""}</${e.key ? "button" : "div"}>`).join("");
  el.querySelectorAll("button.event").forEach((b) => (b.onclick = () => { const o = byKey(eventList.list[b.dataset.i].key); if (o) select(o, true); }));
}

// ---------------------------------------------------------------- views
const render = {
  list() {
    const rows = listing(), when = ahead() ? "then" : "right now"; $("#chips [data-f='Best now']").textContent = ahead() ? "Best then" : "Best now";
    $("#list").innerHTML = rows.length ? rows.map(({ o, w }) => `<li><button data-k="${o.key}" class="${st.sel?.key === o.key ? "on" : ""}"><b>${esc(o.name)}</b><span class="r">${w.alt < 0 ? `<span class="dim">${o.sat ? "not up" : "set"}</span>` : `${w.alt.toFixed(0)}°`}</span><small>${esc(o.sub)}</small><small class="r">${o.mag != null ? `mag ${o.mag}` : ""}</small></button></li>`).join("") : `<li class="empty">${$("#search").value ? "Nothing matches that name." : st.filter === "Satellites" ? esc(sats.at ? `None are above 10° ${when}.` : orbitText()) : `Nothing of this kind is above 15° ${when}.`}</li>`;
  },
  object() {
    const o = st.sel, el = $("#object");
    if (!o) { el.innerHTML = '<div class="objbody dim">Choose something on the map or under Find to see what it is.</div>'; return; }
    const t = shown(), w = where(o, t), hm = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), mag = o.mag ?? w.mag, facts = [];
    if (o.sat) facts.push([ahead() ? `At ${esc(clockText(t))}` : "Now", '<span id="satNow"></span>']);
    else {
      const r = S.riseSet(w.ra, w.dec, t, place());
      if (o.shower !== undefined) facts.push(["Active", `${showDay(o.from)} to ${showDay(o.to)}`], ["At its peak", `up to ${o.rate} an hour under a perfect sky`], ["Speed", `${o.speed} km/s`], ["Dust from", o.parent]);
      facts.push([o.shower !== undefined ? "Area" : "Height", `${w.alt.toFixed(1)}°, ${compass(w.az)}${ahead() ? `, at ${clockText(t)}` : ""}`]);
      if (o.shower === undefined) facts.push(["Position", `${S.fmtRa(w.ra)}, ${S.fmtDec(w.dec)}`]);
      if (mag != null) facts.push(["Brightness", `magnitude ${(+mag).toFixed(1)}`]);
      if (o.body && o.body !== "Sun") facts.push(["Lit", `${Math.round(bodyFacts(o.body, t).lit * 100)}%`]);
      if (o.body) facts.push(["Distance", bodyFacts(o.body, t).far]);
      facts.push(...I.extraFacts(o));
      if (o.size) facts.push(["Size", `${o.size}′ across`]);
      facts.push([r.always || r.never ? "Visible" : w.alt > 0 ? "Sets" : "Rises", r.always ? "never sets here" : r.never ? "never rises here" : hm(w.alt > 0 ? r.set : r.rise)]);
      if (!r.never && o.shower === undefined) facts.push(["Highest", `at ${hm(r.transit)}, ${(90 - Math.abs(place().lat - w.dec)).toFixed(0)}° up`]);
    }
    const old = el.dataset.key === o.key ? $(".objbody", el).scrollTop : 0; el.dataset.key = o.key;
    el.innerHTML = `<div class="objbody"><div class="objtop"><div id="pic"></div><div><h3>${esc(o.name)}</h3><div class="dim small">${esc(o.sub)}</div><dl>${facts.map(([a, b]) => `<dt>${a}</dt><dd>${o.sat ? b : esc(b)}</dd>`).join("")}</dl></div></div>${o.sat ? '<div id="satPasses"></div>' : o.shower !== undefined ? '<p class="dim small">The ring on the map is where its meteors seem to come from. They cross the whole sky, so watch without a telescope.</p>' : ""}<div id="about"></div></div>${o.shower !== undefined ? "" : `<div class="objact">${o.sat ? '<button class="needlink" id="followBtn">Follow it (experimental)</button>' : `<button class="primary needlink" id="goBtn">Go to ${o.body === "Sun" ? "the Sun" : esc(o.name)}</button>`}</div>`}`;
    if ($("#goBtn")) $("#goBtn").onclick = (e) => attempt(async () => { if (await goTo(o)) toast(`Slewing to ${o.body === "Sun" ? "the Sun" : o.name}`); }, e.target);
    if (o.sat) { drawSatNow(); drawPasses(o); $("#followBtn").onclick = (e) => attempt(() => { timebar.reset(); return follow.start(o); }, e.target); }
    drawAbout(o); $(".objbody", el).scrollTop = old;
    render.links();
  },
  pads() { drawPad($("#padSky")); drawPad($("#padAlign")); },
  links() { document.querySelectorAll(".needlink").forEach((b) => (b.disabled = !link.kind)); drawTracking(); },
  state() {
    const s = st.status, el = $("#state"), on = !!link.kind;
    el.className = `state ${!on || !s ? "" : s.state === "tracking" ? "track" : s.moving ? "busy" : "idle"}`;
    const what = !s ? "" : s.state === "idle" ? (s.moving ? "Stopping" : { limit: "Stopped at an axis limit", "link lost": letGo ? "" : "Stopped, connection was lost" }[s.reason] || (s.motors ? "Ready" : "Ready, motors off")) : { tracking: "Tracking", slewing: "Slewing", jog: "Moving" }[s.state];
    $("#stateText").textContent = st.retry ? "Reconnecting" : !on ? "Not connected" : `${what}${s?.ra != null && s.posKnown ? `   ${S.fmtRa(s.ra)}  ${S.fmtDec(s.dec)}` : ""}`;
    $("#linkBtn").textContent = st.retry ? "Stop trying" : on ? "Disconnect" : "Connect"; $("#linkBtn").className = on || st.retry ? "" : "primary";
    markScope();
    drawTracking();
    api.keep?.({ mount: on || !!st.retry, text: st.retry ? "Reconnecting to the mount" : `Mount: ${what || "connected"}` });
    let text = "", acts = [];
    if (st.busy) { /* an update is running and must not be disturbed */ }
    // Before everything else: updating needs neither a location nor a start position, and it restarts the mount.
    else if (on && s && st.oldFirmware) { text = `This app carries newer mount firmware, version ${st.oldFirmware}. Your settings and star alignment are kept, but the mount restarts.`; acts = [["Update the mount", (e) => attempt(() => updateMount(), e.target)], ["Later", () => { st.oldFirmware = false; render.state(); }]]; }
    else if ((api.windows || api.phone) && store.get("geo", null) === null) { text = `Get your location from ${SYSTEM}? It is used to work out where things are in the sky, and the app keeps it on this computer.`; acts = [[LOCATE, (e) => attempt(() => findPlace(true), e.target)], ["I'll type it in", () => { store.set("geo", "no"); render.state(); show("setup"); }]]; }
    else if (on && !st.place) { text = "Set your location so the app can work out where things are."; acts = [["Set location", () => show("setup")]]; }
    else if (on && s && !s.posKnown && !(st.view === "align" && (st.alignTab || "orient") === "orient" && (st.model?.q !== 2 || casing.guides()))) { text = st.model?.q === 2 ? "The mount restarted. If its feet have not moved, one star brings the alignment back." : "The mount does not know where it is pointing. The Position tab helps you place it and set home."; acts = st.model?.q === 2 ? [["Open Align", () => { st.alignTab = "align"; show("align"); }]] : [["Open Position", () => { st.alignTab = "orient"; show("align"); }]]; }
    else if (on && s && s.state === "idle" && s.reason === "link lost" && !letGo) { text = "The mount stopped because the connection was lost. The alignment is kept."; acts = [["Track from here", (e) => attempt(toggleTracking, e.target)]]; }
    const n = $("#notice"), key = text + acts.map((a) => a[0]); n.hidden = !text;
    if (n.dataset.key !== key) { n.dataset.key = key; $("span", n).textContent = text; const box = $("div", n); box.innerHTML = ""; for (const [t, f] of acts) { const b = document.createElement("button"); b.textContent = t; b.onclick = f; box.append(b); } }
  },
  align() {
    const n = st.obs.length, m = st.model, on = !!link.kind && !!st.status, lost = on && !st.status.posKnown, resume = lost && m?.q === 2;
    const tab = st.alignTab || (on && !(lost && !resume) ? "align" : "orient"), el = $("#alignMain");
    $("#alignTabs").innerHTML = [["orient", "Position"], ["align", "Align"], ["list", `Alignments${n ? ` (${n})` : ""}`]].map(([k, t]) => `<button data-t="${k}" class="${k === tab ? "on" : ""}">${t}</button>`).join("");
    $("#alignTabs").onclick = (e) => { if (e.target.dataset.t) { st.alignTab = e.target.dataset.t; render.align(); render.state(); } };
    $("#orient").hidden = tab !== "orient";
    ({ orient: alignOrient, align: alignStep, list: alignList })[tab](el, { n, m, on, lost, resume });
    refreshSky(amap); render.links();
  },
  setup() { drawSetup(); }, settings() { drawSettings(); }, camera() { camera.draw(); }, gallery() { gallery.draw(); }, diag() { drawDiag(); },
};
function show(v) { document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("on", b.dataset.view === v)); document.querySelectorAll(".view").forEach((s) => s.classList.toggle("on", s.id === v)); st.view = v; if (v === "sky") { refreshSky(map); render.list(); } else render[v](); phone.view(); camera.draw(); render.state(); render.links(); }

// ---------------------------------------------------------------- settings shared by Setup and Settings
function presets(mount, lat) {
  const s = lat < 0;
  if (mount === "altaz") return { mount, min1: -270, max1: 270, home1: 0, min2: -5, max2: 91, home2: 0 };
  if (mount === "fork") return { mount, min1: -180, max1: 180, home1: 0, min2: -95, max2: 95, home2: s ? -90 : 90 };
  return { mount, min1: -190, max1: 10, home1: -90, min2: s ? -275 : -95, max2: s ? 95 : 275, home2: s ? -90 : 90 };
}
async function loadConfig() { const g = await send("get"); st.cfg = g.config; if (g.config.code && link.kind === "usb") rememberMount(st.hello.hwid, { code: g.config.code }); st.model = { ...g.modelData }; st.pins = g.pins; }
async function saveConfig(changes) {
  const geometry = ["mount", "min1", "max1", "home1", "min2", "max2", "home2"].some((k) => k in changes && String(changes[k]) !== String(st.cfg[k]));
  const r = await send("set", changes), keep = st.model;
  // Stars measured with other steps or directions no longer say where the axes were.
  if (["steps1", "steps2", "rev1", "rev2"].some((k) => k in changes && Number(changes[k]) !== Number(st.cfg[k]))) { st.obs = []; st.alignTarget = st.alignSel = st.swap = null; if (keep) keepStars(); }
  await loadConfig();
  if (geometry && "mount" in changes && st.place) { st.obs = []; await sendModel(L.defaultModel(mountName(), place())); keepStars(); } else st.model = { ...keep, ...st.model, residuals: keep?.residuals, rms: keep?.rms };
  render.pads();
  if (r.reboot && (await confirmBox("Restart the mount?", "These changes take effect after a restart. The mount will need its start position or one star afterwards.", "Restart now"))) await restart();
}
async function restart() {
  const device = link.kind === "bluetooth" && st.device, usb = link.kind === "usb";
  await send("reboot");
  toast("Restarting");
  if (usb) return;
  await link.close(); st.status = null; render.state();
  if (device) reconnect(device, 3000);
}

// ---------------------------------------------------------------- location
const flipped = (lat) => st.cfg.mount !== "altaz" && st.cfg.home2 !== 0 && lat < 0 !== st.cfg.home2 < 0;
async function setPlace(p) {
  st.place = p; store.set("place", p);
  if (link.kind && st.cfg) { if (flipped(p.lat)) await saveConfig(presets(st.cfg.mount, p.lat)); else if (st.model?.q !== 2) await sendModel(L.defaultModel(mountName(), p)); }
  render.state(); if (st.view === "sky") refreshSky(); if (st.view === "setup") drawSetup();
}
let locatedAt = 0;
async function findPlace(asked) {
  let p;
  try { p = await api.locate(); } catch (e) {
    if (!asked) return;
    const pick = await dialog(`<h3>No location from ${SYSTEM}</h3><p>${esc(e.message)}. ${api.phone ? "Turn location on, and allow it for this app" : 'In Windows Settings, turn on "Location services", "Let apps access your location" and "Let desktop apps access your location"'}, then try again.</p><div class="foot"><button data-close="">Type it in</button><button data-close="again">Try again</button><button class="primary" data-close="open">Open ${api.phone ? "the app's settings" : "Windows Settings"}</button></div>`);
    if (pick === "again") return findPlace(true);
    if (pick === "open") { await api.openSettings("privacy-location"); return; }
    store.set("geo", store.get("geo", "no")); render.state(); show("setup"); $("#lat").focus();
    return;
  }
  locatedAt = Date.now(); store.set("geo", "yes");
  const next = { lat: +p.lat.toFixed(4), lon: +p.lon.toFixed(4), accuracy: Math.round(p.accuracy || 0), auto: true }, old = st.place;
  if (!asked && old && Math.abs(old.lat - next.lat) < 0.03 && Math.abs(S.wrap180(old.lon - next.lon)) < 0.03) return; // same place
  await setPlace(next);
  toast(next.accuracy > 30000 ? `Location set, but ${SYSTEM} only knows it to about ${Math.round(next.accuracy / 1000)} km. Check it on the Setup page.` : `Location set from ${SYSTEM}`);
}
const refreshPlace = () => { if (store.get("geo", null) === "yes" && Date.now() - locatedAt > 1800000) findPlace(false).catch(() => {}); };

function drawSetup() {
  const el = $("#setupMain"), c = st.cfg, on = !!link.kind, usb = link.kind === "usb", bt = link.kind === "bluetooth", p = st.place;
  el.innerHTML = `<h2>Set up the mount</h2><p>Work down the page the first time. Each step can be repeated later.</p>
  ${api.phone ? '<div class="step"><div class="num">1</div><div><h3>Load the firmware on a computer</h3><p>The first time, the mount gets its firmware over USB from the Windows app. After that, this app updates it over Bluetooth, on the Settings page.</p></div></div>' : `<div class="step"><div class="num">1</div><div><h3>Load the firmware over USB</h3><p>Plug the ESP32 into this computer. This replaces OnStepX, or whatever is on the board. Turn off motor power while you do it. The app sees by itself whether it is an ESP32 or an ESP32-S3.</p><p>An ESP32-S3-Nano needs one extra step the first time: join its B1 and GND pins with a wire, press RST, take the wire off, then flash. Windows gives it a new port when you do.</p><div id="plan"></div><div class="row"><button class="primary" id="flashBtn">Flash over USB</button><label class="check"><input type="checkbox" id="erase"> Also erase saved settings</label></div><div id="flashOut" hidden><div class="bar"><i></i></div><div class="dim small" id="flashText"></div></div></div></div>`}
  <div class="step ${bt ? "done" : ""}"><div class="num">2</div><div><h3>Go wireless</h3>${!on && api.phone ? "<p>Power the mount and press Connect. The first time, the app asks for the mount's Bluetooth code. The Windows app shows it on its Setup page, step 2, while it is connected. There is nothing to pair in Android's settings.</p>" : !on ? '<p>The app talks to the mount over Bluetooth, so this computer stays on the internet. Flashing the mount, or connecting to it once over USB, teaches this computer its Bluetooth code. After that unplug the cable, power the mount and press Connect. There is nothing to pair in Windows.</p><button id="usbBtn">Connect over USB</button>' : bt ? "<p>Connected over Bluetooth.</p>" : `<p>${usb ? "This computer now knows the mount's code. Unplug the cable, power the mount and press Connect. Another computer will ask for the code once." : "The demo mount has no Bluetooth."}</p>`}${on && link.kind !== "demo" ? `<dl><dt>Bluetooth name</dt><dd>Hadley-${esc(st.hello.hwid)}</dd><dt>Code</dt><dd><span style="user-select:all">${esc(c.code || knownMount(st.hello.hwid).code)}</span></dd></dl>` : ""}</div></div>
  <div class="step ${p ? "done" : ""}"><div class="num">3</div><div><h3>Location and time</h3><p>${p?.auto ? `Set from ${SYSTEM}${p.accuracy ? `, good to about ${p.accuracy < 1000 ? `${p.accuracy} m` : `${Math.round(p.accuracy / 1000)} km`}` : ""}, and checked again each time the app starts.` : "Within a few miles is close enough. Map apps show these numbers when you right-click a place. West and south are negative."}</p>${api.windows || api.phone ? '<div class="row"><button id="geoBtn" class="' + (p ? "" : "primary") + '">' + LOCATE + "</button></div>" : ""}<div class="fields"><label><span>Latitude</span><input id="lat" value="${p ? p.lat : ""}" placeholder="40.71"></label><label><span>Longitude</span><input id="lon" value="${p ? p.lon : ""}" placeholder="-74.01"></label></div><button id="placeBtn">Save typed location</button><p style="margin-top:12px">The mount's clock is set from this computer whenever they connect. It is now <span id="clock"></span>.</p></div></div>
  <div class="step"><div class="num">4</div><div><h3>Mount type</h3><p>This sets the start position and how far each axis may turn.</p><div class="fields"><label><span>Type</span><select id="mount" ${on ? "" : "disabled"}><option value="gem">Equatorial, tube on one side</option><option value="fork">Equatorial fork</option><option value="altaz">Alt-az</option></select></label></div><button id="mountBtn" class="needlink">Save mount type</button></div></div>
  <div class="step"><div class="num">5</div><div><h3>Check the motors</h3><p>Put the scope in the start position with room to move, and turn motor power on. Each test turns one axis 10° and back.</p><table>
    <tr><td><b>Axis 1</b><br><span class="dim">${eq() ? `Facing the pole, the whole scope should turn ${place().lat < 0 ? "clockwise" : "anticlockwise"} first.` : "Seen from above, the scope should turn clockwise first."}</span></td><td style="text-align:right"><button class="needlink" data-test="1">Test</button> <button class="needlink" data-rev="1">It went the wrong way</button></td></tr>
    <tr><td><b>Axis 2</b><br><span class="dim">${eq() ? "The front of the tube should tip away from the pole, toward the east, first." : "The front of the tube should rise first."}</span></td><td style="text-align:right"><button class="needlink" data-test="2">Test</button> <button class="needlink" data-rev="2">It went the wrong way</button></td></tr></table></div></div>
  <div class="step"><div class="num">6</div><div><h3>Motor steps</h3><p>${c ? "How the mount turns motor steps into degrees, for each axis. Change the parts and the steps per degree follow, or type the steps per degree and the gear reduction follows." : "Connect to see and change these."}</p>
  <table class="steps"><tr><th></th><th>Axis 1</th><th>Axis 2</th></tr>${STEP_ROWS.map(([k, label]) => `<tr><td>${label}</td>${[1, 2].map((i) => `<td>${k === "rev" ? `<select data-p="rev${i}" ${c ? "" : "disabled"} aria-label="${label}, axis ${i}"><option value="0">Normal</option><option value="1">Reversed</option></select>` : `<input data-p="${k}${i}" ${c ? "" : "disabled"} aria-label="${label}, axis ${i}">`}</td>`).join("")}</tr>`).join("")}
  ${[["turn", "Steps for one full turn"], ["size", "Smallest movement"], ["rate", "Steps per second at top speed"], ["now", "Position now"]].map(([k, label]) => `<tr class="dim"><td>${label}</td>${[1, 2].map((i) => `<td><output data-o="${k}${i}"></output></td>`).join("")}</tr>`).join("")}
  <tr><td></td><td><button class="needlink" data-copy="1">Copy to axis 2</button></td><td><button class="needlink" data-copy="2">Copy to axis 1</button></td></tr></table>
  <p class="bad" id="rateNote" hidden></p><div class="row"><button class="needlink primary" id="kSave">Save to the mount</button><button class="needlink" id="kUndo">Undo changes</button></div>
  <details><summary>Microstep switches on a TB6600</summary><p>The microsteps above must match the small switches on each driver, because the app cannot change them. This is the usual table; go by the one printed on the case if it differs.</p><table style="max-width:420px"><tr><th>Microsteps</th><th>S1</th><th>S2</th><th>S3</th></tr>${[[1, "on", "on", "off"], [2, "on", "off", "on"], [4, "on", "off", "off"], [8, "off", "on", "off"], [16, "off", "off", "on"], [32, "off", "off", "off"]].map((r) => `<tr>${r.map((x) => `<td>${x}</td>`).join("")}</tr>`).join("")}</table></details></div></div>
  <div class="step"><div class="num">7</div><div><h3>Correct the steps by measuring</h3><p>If the motor test moved more or less than 10°, turn an axis by a larger amount, measure what it really did, and the app corrects that axis. You can apply the same correction to both.</p><div class="fields"><label><span>Axis</span><select id="gAxis"><option value="1">Axis 1</option><option value="2">Axis 2</option></select></label><label><span>Turn by (degrees)</span><input id="gCmd" value="90"></label><label><span>It really turned (degrees)</span><input id="gGot" placeholder="measured"></label></div><div class="row"><button class="needlink" id="gMove">Turn it</button><button class="needlink" id="gBack">Turn it back</button><button class="needlink" id="gSave">Correct the steps</button></div></div></div>
  <div class="step"><div class="num">8</div><div><h3>Save battery</h3><p>The motors use most of the power, also while they only hold the scope still. The mount can switch them off after it has stood still for a while, and on again by itself at the next move. It never does this while tracking or slewing.</p><p>The gearbox holds the scope while the motors rest, so the alignment is kept. A motor can settle by a hundredth of a degree or so when it comes back on.</p><div class="fields"><label><span>Rest after standing still for</span><select id="restSel" ${c ? "" : "disabled"}>${[...new Set([0, 1, 5, 10, 30, c?.idleoff ?? 0])].sort((a, b) => a - b).map((m) => `<option value="${m}">${m ? `${m} minute${m > 1 ? "s" : ""}` : "Never"}</option>`).join("")}</select></label></div><button class="needlink" id="restBtn">Save</button><p style="margin-top:12px">The current switches on each TB6600 matter even more, because they also count while tracking. Use the lowest setting at which the motors never skip, and never more than the motor's own rating. The table is printed on the driver.</p></div></div>
  <div class="step"><div class="num">9</div><div><h3>Travel limits</h3><p>How far each axis may turn, so that the tube does not hit the tripod. Move the scope to a place it must not pass, then use its position, or type the angles.</p><p class="dim">A goto to somewhere outside is refused before anything moves. Tracking and moving by hand stop at the limit. There are no switches, so the limits are only right while the start position is.</p>
  <table class="steps"><tr><th></th><th>Axis 1</th><th>Axis 2</th></tr>${[["min", "Lowest angle"], ["max", "Highest angle"]].map(([k, label]) => `<tr><td>${label}</td>${[1, 2].map((i) => `<td><input data-l="${k}${i}" value="${c ? c[k + i] : ""}" ${c ? "" : "disabled"} aria-label="${label}, axis ${i}"><button class="needlink" data-here="${k}${i}" style="margin-top:4px">Use position now</button></td>`).join("")}</tr>`).join("")}
  <tr class="dim"><td>Start position</td><td>${c ? `${c.home1}°` : ""}</td><td>${c ? `${c.home2}°` : ""}</td></tr><tr class="dim"><td>Position now</td>${[1, 2].map((i) => `<td><output data-angle="${i}"></output></td>`).join("")}</tr></table>
  <div class="row"><button class="needlink primary" id="limSave">Save limits</button><button class="needlink" id="limUsual">Usual limits for this mount</button></div></div></div>`;
  const v = (id) => $(id).value.trim(), num = (id, what) => { const x = Number(v(id)); if (v(id) === "" || !Number.isFinite(x)) throw new Error(`Enter a number for ${what}`); return x; };
  if (c) $("#mount").value = c.mount;
  if ($("#flashBtn")) { drawPlan(); $("#flashBtn").onclick = (e) => attempt(flash, e.target); }
  if ($("#usbBtn")) $("#usbBtn").onclick = (e) => attempt(connectUsb, e.target);
  if ($("#geoBtn")) $("#geoBtn").onclick = (e) => attempt(() => findPlace(true), e.target);
  drawClock();
  $("#placeBtn").onclick = (e) => attempt(async () => {
    const lat = num("#lat", "latitude"), lon = num("#lon", "longitude");
    if (Math.abs(lat) > 89.9 || Math.abs(lon) > 180) throw new Error("Latitude goes from -90 to 90 and longitude from -180 to 180");
    store.set("geo", "no"); // a typed place is not replaced by the Windows one
    await setPlace({ lat, lon }); toast("Location saved");
  }, e.target);
  $("#mountBtn").onclick = (e) => attempt(async () => { await saveConfig(presets(v("#mount"), place().lat)); toast("Mount type saved"); drawSetup(); }, e.target);
  const by = async (axis, deg) => { const s = await send("status"); if (s.moving) throw new Error("Wait for the mount to stop"); const to = { a1: s.a1 + (axis === 1 ? deg : 0), a2: s.a2 + (axis === 2 ? deg : 0) }; clearAxes(s, to); await send("axis", to); };
  const settle = async () => { for (let i = 0; i < 1200; i++) { await new Promise((r) => setTimeout(r, 200)); const s = await send("status", {}, { quiet: true }); if (!s.moving && s.state === "idle") return s; } throw new Error("The mount is still moving"); };
  // From the pole, axis 2 heads east when its angle shrinks (north) or grows (south).
  const way = (axis) => (axis === 1 || !eq() ? 10 : place().lat < 0 ? 10 : -10);
  el.querySelectorAll("[data-test]").forEach((b) => (b.onclick = () => attempt(async () => { const a = +b.dataset.test; await by(a, way(a)); const s = await settle(); if (s.reason === "stopped") return; await by(a, -way(a)); await settle(); }, b)));
  el.querySelectorAll("[data-rev]").forEach((b) => (b.onclick = () => attempt(async () => { const k = `rev${b.dataset.rev}`; await saveConfig({ [k]: st.cfg[k] ? 0 : 1 }); toast(`Axis ${b.dataset.rev} direction switched. Test it again.`); drawSetup(); }, b)));
  let last = null;
  $("#gMove").onclick = (e) => attempt(async () => { const d = num("#gCmd", "the turn"), a = +v("#gAxis"); await by(a, d); last = { a, d }; }, e.target);
  $("#gBack").onclick = (e) => attempt(async () => { if (!last) throw new Error("Turn it first"); await by(last.a, -last.d); }, e.target);
  $("#gSave").onclick = (e) => attempt(async () => {
    const got = Math.abs(num("#gGot", "the measured angle")), cmd = Math.abs(last?.d ?? num("#gCmd", "the turn")), k = `steps${last?.a ?? v("#gAxis")}`;
    if (got < 1) throw new Error("The measured angle must be at least 1°");
    const other = `steps${3 - k.at(-1)}`, n = +((st.cfg[k] * cmd) / got).toFixed(3), both = +((st.cfg[other] * cmd) / got).toFixed(3), A = k.at(-1), B = other.at(-1);
    const pick = await dialog(`<h3>Correct the steps?</h3><p>Axis ${A} turned ${got}° when asked for ${cmd}°. Its steps per degree would change from ${st.cfg[k]} to ${n}.</p><p>If both axes have the same motor, driver setting and gears, axis ${B} needs the same correction, from ${st.cfg[other]} to ${both}.</p><div class="foot"><button data-close="">Cancel</button><button data-close="one">Axis ${A} only</button><button class="primary" data-close="both">Both axes</button></div>`);
    if (!pick) return;
    await saveConfig(pick === "both" ? { [k]: n, [other]: both } : { [k]: n }); toast(`${pick === "both" ? "Both axes" : `Axis ${A}`} corrected. ${AGAIN}`); drawSetup();
  }, e.target);
  if (c) $("#restSel").value = c.idleoff;
  $("#restBtn").onclick = (e) => attempt(async () => { await saveConfig({ idleoff: +v("#restSel") }); toast("Saved"); drawSetup(); }, e.target);
  const lim = (k) => $(`[data-l="${k}"]`, el), LIMITS = ["min1", "max1", "min2", "max2"];
  el.querySelectorAll("[data-here]").forEach((b) => (b.onclick = () => attempt(async () => { const s = await send("status"); if (!s.posKnown) throw new Error("Confirm the start position first, on the Align page"); lim(b.dataset.here).value = s[`a${b.dataset.here.at(-1)}`].toFixed(1); }, b)));
  $("#limUsual").onclick = () => { const u = presets(c.mount, place().lat); for (const k of LIMITS) lim(k).value = u[k]; };
  $("#limSave").onclick = (e) => attempt(async () => {
    const ch = {}; for (const k of LIMITS) { const x = Number(lim(k).value.trim() || NaN); if (!(Math.abs(x) <= 360)) throw new Error("Enter angles from -360 to 360"); if (x !== Number(c[k])) ch[k] = x; }
    if (Object.keys(ch).length) await saveConfig(ch); toast("Limits saved"); drawSetup();
  }, e.target);
  if (c) stepTable(el);
  render.links();
}

// The mount only stores steps per degree. The parts it is worked out from are remembered here.
const STEP_ROWS = [["motor", "Motor steps per turn"], ["micro", "Microsteps set on the driver"], ["gear", "Gear reduction (to 1)"], ["steps", "Steps per degree"], ["rev", "Direction"]], maxPulses = () => 18000 / ((st.cfg.pulse || 25) / 25); // the firmware refuses more
const AGAIN = "Return the scope to its start position, confirm it on the Align page and align again.";
function stepTable(el) {
  const c = st.cfg, f = (k) => $(`[data-p="${k}"]`, el), val = (k) => Number(f(k).value.trim() || NaN), trim = (x, d) => (Number.isFinite(x) ? String(+x.toFixed(d)) : "");
  const gearOf = (i) => (val(`steps${i}`) * 360) / (val(`motor${i}`) * val(`micro${i}`));
  const fill = () => { const saved = store.get("parts", {})[st.hello.hwid] || {}; for (const i of [1, 2]) { const p = saved[i] || { motor: 200, micro: 16 }; f(`motor${i}`).value = p.motor; f(`micro${i}`).value = p.micro; f(`steps${i}`).value = c[`steps${i}`]; f(`rev${i}`).value = c[`rev${i}`]; f(`gear${i}`).value = trim(gearOf(i), 3); } show(); };
  const show = () => {
    const MAX = maxPulses(); let fast = 0;
    for (const i of [1, 2]) {
      const n = val(`steps${i}`), ok = n > 0, set = (k, t) => ($(`[data-o="${k}${i}"]`, el).textContent = ok ? t : "");
      set("turn", Math.round(n * 360).toLocaleString()); set("size", `${(3600 / n).toFixed(2)}″`); set("rate", Math.round(n * c.maxrate).toLocaleString()); fast = Math.max(fast, ok ? n : 0);
      for (const k of ["steps", "rev"]) f(k + i).classList.toggle("changed", String(f(k + i).value).trim() !== String(c[k + i]));
    }
    const over = fast * c.maxrate > MAX; $("#rateNote").hidden = !over;
    if (over) $("#rateNote").textContent = `That is more than the ${MAX.toLocaleString()} steps per second the mount can make at its top speed of ${c.maxrate}°/s. Saving will also lower the top speed to ${Math.floor((MAX / fast) * 100) / 100}°/s.`;
    return over ? Math.floor((MAX / fast) * 100) / 100 : 0;
  };
  el.querySelectorAll("[data-p]").forEach((x) => (x.oninput = () => {
    const k = x.dataset.p.slice(0, -1), i = x.dataset.p.at(-1);
    if (k === "steps") f(`gear${i}`).value = trim(gearOf(i), 3); else if (k !== "rev") f(`steps${i}`).value = trim((val(`motor${i}`) * val(`micro${i}`) * val(`gear${i}`)) / 360, 4);
    show();
  }));
  el.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = () => { const i = b.dataset.copy; for (const k of ["motor", "micro", "gear", "steps"]) f(k + (3 - i)).value = f(k + i).value; show(); }));
  $("#kUndo").onclick = fill;
  $("#kSave").onclick = (e) => attempt(async () => {
    for (const [k, label] of STEP_ROWS.slice(0, 4)) for (const i of [1, 2]) if (!(val(k + i) > 0)) throw new Error(`Enter a number above 0 for ${label.toLowerCase()} on axis ${i}`);
    const ch = {}, slower = show(); for (const i of [1, 2]) for (const k of ["steps", "rev"]) if (val(k + i) !== Number(c[k + i])) ch[k + i] = val(k + i);
    const parts = Object.fromEntries([1, 2].map((i) => [i, { motor: val(`motor${i}`), micro: val(`micro${i}`) }]));
    if (slower) ch.maxrate = slower;
    if (Object.keys(ch).length) await saveConfig(ch);
    store.set("parts", { ...store.get("parts", {}), [st.hello.hwid]: parts });
    toast(ch.steps1 || ch.steps2 ? `Steps saved. ${AGAIN}` : "Saved"); drawSetup();
  }, e.target);
  fill(); drawAngles();
}

function drawClock() { const el = $("#clock"); if (el) el.textContent = now().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" }); }

// Pins by the names printed on the board. The ESP32-S3-Nano has those of the Arduino Nano ESP32.
const PIN = "pin", NANO = { 1: "A0", 2: "A1", 3: "A2", 4: "A3", 11: "A4", 12: "A5", 13: "A6", 14: "A7", 5: "D2", 6: "D3", 7: "D4", 8: "D5", 9: "D6", 10: "D7", 17: "D8", 18: "D9", 21: "D10", 38: "D11", 47: "D12", 48: "D13" };
const pinName = (p, board) => (board === "esp32s3" && NANO[p] ? `${NANO[p]} (GPIO ${p})` : `GPIO ${p}`);
const pinOptions = (pins, board) => pins?.map((p) => [p, pinName(p, board)]).sort((a, b) => a[1].startsWith("GPIO") - b[1].startsWith("GPIO") || a[1].localeCompare(b[1], "en", { numeric: true }));
const DRIVERS = [
  ["TB6600, minus sides joined to GND", { enuse: 1, enlow: 1, stepinv: 0, pulse: 25, dirwait: 25, wakewait: 0 }],
  ["DM542 or DM556, minus sides joined to GND", { enuse: 1, enlow: 1, stepinv: 0, pulse: 25, dirwait: 25, wakewait: 200 }],
  ["TB6600 or DM542, plus sides joined to 3.3 V", { enuse: 1, enlow: 0, stepinv: 1, pulse: 25, dirwait: 25, wakewait: 200 }],
  ["A4988, DRV8825 or TMC2209 board", { enuse: 1, enlow: 1, stepinv: 0, pulse: 25, dirwait: 25, wakewait: 10 }],
];
const GROUPS = [
  ["Motors", [["steps1", "Axis 1 steps per degree"], ["steps2", "Axis 2 steps per degree"], ["rev1", "Axis 1 direction", { 0: "Normal", 1: "Reversed" }], ["rev2", "Axis 2 direction", { 0: "Normal", 1: "Reversed" }], ["maxrate", "Top speed (°/s)"], ["accel", "Acceleration (°/s²)"], ["idleoff", "Rest motors after (minutes, 0 = never)"]]],
  ["If the connection is lost", [["hold", "A goto or tracking", { 0: "Stops", 1: "Carries on" }]]],
  ["Axis limits", [["min1", "Axis 1 lowest angle"], ["max1", "Axis 1 highest angle"], ["home1", "Axis 1 start position"], ["min2", "Axis 2 lowest angle"], ["max2", "Axis 2 highest angle"], ["home2", "Axis 2 start position"]]],
  ["Motor drivers", [["step1", "Axis 1 step pin", PIN], ["dir1", "Axis 1 direction pin", PIN], ["en1", "Axis 1 enable pin", PIN], ["step2", "Axis 2 step pin", PIN], ["dir2", "Axis 2 direction pin", PIN], ["en2", "Axis 2 enable pin", PIN],
    ["enuse", "Enable wires", { 1: "Connected", 0: "Not connected" }], ["enlow", "Drivers are enabled by", { 1: "Low signal", 0: "High signal" }], ["stepinv", "A step is a", { 0: "High pulse", 1: "Low pulse" }],
    ["pulse", "Step pulse length", { 25: "25 µs", 50: "50 µs", 100: "100 µs", 200: "200 µs" }], ["dirwait", "Wait after changing direction", { 25: "25 µs", 50: "50 µs", 100: "100 µs", 200: "200 µs", 500: "500 µs", 1000: "1000 µs" }], ["wakewait", "Wait after switching on (ms)"]]],
  ["Tilt sensor and compass", [["sda", "SDA pin", PIN], ["scl", "SCL pin", PIN]]],
  ["Identity", [["name", "Mount name"], ["mount", "Mount type", { gem: "Equatorial, tube on one side", fork: "Equatorial fork", altaz: "Alt-az" }], ["code", "Bluetooth code (8 to 32 characters)"]]],
];
const fieldHtml = ([k, label, opts], v, off) => `<label data-f="${k}"><span>${label}</span>${opts ? `<select>${(opts.some(([o]) => String(o) === String(v)) ? opts : [...opts, [v, v]]).map(([o, t]) => `<option value="${esc(o)}" ${String(v) === String(o) ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>` : `<input value="${esc(off ? "" : v)}" ${off ? `disabled placeholder="${api.phone ? "change it in the Windows app" : "connect over USB"}"` : ""}>`}</label>`;
const driverOptions = () => DRIVERS.map(([t], i) => `<option value="${i}">${t}</option>`).join("") + '<option value="">Custom</option>';
const fieldOf = (el, k) => $(`[data-f="${k}"] input, [data-f="${k}"] select`, el);
function useDriver(el, i) { for (const [k, v] of Object.entries(DRIVERS[i]?.[1] || {})) fieldOf(el, k).value = v; }
// Shows which preset the fields amount to, and greys out what an unwired enable input makes pointless.
function matchDriver(el, sel) {
  const i = DRIVERS.findIndex(([, d]) => Object.entries(d).every(([k, v]) => fieldOf(el, k).value.trim() === String(v)));
  sel.value = i < 0 ? "" : String(i);
  for (const k of ["en1", "en2", "enlow", "wakewait"]) fieldOf(el, k).disabled = fieldOf(el, "enuse").value === "0";
}

// What to put on a board together with the firmware. st.plan is null to keep the board's own settings.
const DRIVER_FIELDS = GROUPS.find(([g]) => g === "Motor drivers")[1], PIN_KEYS = ["step1", "dir1", "en1", "step2", "dir2", "en2"], SENSOR_FIELDS = GROUPS.find(([g]) => g === "Tilt sensor and compass")[1];
// Starts from what the connected board has, or else from the first wiring.
const newPlan = (board) => {
  const p = { ...DRIVERS[0][1], ...Object.fromEntries(PIN_KEYS.map((k, i) => [k, firmware.pins[board].first[i]])), sda: firmware.pins[board].i2c[0], scl: firmware.pins[board].i2c[1] };
  if (link.kind && st.hello?.board === board) for (const k in p) p[k] = st.cfg?.[k] ?? p[k];
  return { board, ...p };
};
const pinField = (pins, board) => ([k, t, o]) => [k, t, o === PIN ? pinOptions(pins, board) : o && Object.entries(o)];
let firmware = null; // the manifest of the bundled firmware
async function drawPlan() {
  const el = $("#plan"); firmware ??= await api.firmwareInfo();
  if (!el.isConnected) return;
  const p = st.plan, boards = { esp32s3: "ESP32-S3-Nano", esp32: "ESP32-WROOM" };
  el.innerHTML = `<label class="field"><span>Motor drivers and pins</span><select id="planMode" style="max-width:420px"><option value="keep">Keep what is saved on the board</option><option value="new" ${p ? "selected" : ""}>Set them now, before flashing</option></select></label>${p ? `<div class="fields"><label><span>Board</span><select id="planBoard">${Object.entries(boards).map(([k, t]) => `<option value="${k}" ${k === p.board ? "selected" : ""}>${t}</option>`).join("")}</select></label></div><label class="field"><span>Driver and how it is wired</span><select id="planDriver" style="max-width:420px">${driverOptions()}</select></label><details ${st.planOpen ? "open" : ""}><summary>Pins and signals</summary><div class="fields">${[...DRIVER_FIELDS, ...SENSOR_FIELDS].map(pinField(firmware.pins[p.board].usable, p.board)).map((f) => fieldHtml(f, p[f[0]])).join("")}</div></details><p class="dim">A tilt sensor and compass need no choice here. The mount finds them on the SDA and SCL pins.</p><p class="dim">After flashing, these replace the driver and pin settings on the board. Its other settings stay as they are.</p>` : '<p class="dim">A new board starts with a TB6600 and the pins in the README.</p>'}`;
  $("#planMode").onchange = (e) => { st.plan = e.target.value === "new" ? newPlan(st.hello?.board || store.get("board", "esp32s3")) : null; drawPlan(); };
  if (!p) return;
  const read = () => { for (const [k] of [...DRIVER_FIELDS, ...SENSOR_FIELDS]) p[k] = Number(fieldOf(el, k).value.trim() || NaN); matchDriver(el, $("#planDriver")); };
  $("#planBoard").onchange = (e) => { const { step1, dir1, en1, step2, dir2, en2, sda, scl } = newPlan(e.target.value); Object.assign(p, { board: e.target.value, step1, dir1, en1, step2, dir2, en2, sda, scl }); drawPlan(); };
  $("#planDriver").onchange = (e) => { useDriver(el, e.target.value); if (e.target.value === "") { st.planOpen = true; $("details", el).open = true; } read(); };
  $("details", el).ontoggle = (e) => (st.planOpen = e.target.open);
  el.querySelectorAll("[data-f]").forEach((l) => l.addEventListener("input", read)); read();
}
function checkPlan(p) {
  const used = [...PIN_KEYS.filter((k) => p.enuse || !k.startsWith("en")), "sda", "scl"];
  for (const a of used) for (const b of used) if (a < b && p[a] === p[b] && !(a === "en1" && b === "en2")) throw new Error(`Two signals use ${pinName(p[a], p.board)}. Choose another pin for one of them.`);
  if (!(p.wakewait >= 0 && p.wakewait <= 2000)) throw new Error("The wait after switching on must be from 0 to 2000 ms");
}
// Puts the planned driver settings on a freshly flashed board, which then restarts to use them.
async function applyPlan() {
  const { board, ...want } = st.applying, c = st.cfg; st.applying = null;
  if (board !== st.hello.board) return;
  const ch = Object.fromEntries(Object.entries(want).filter(([k, v]) => Number(c[k]) !== v)), most = 18000 / (want.pulse / 25) / Math.max(c.steps1, c.steps2);
  if (c.maxrate > most) ch.maxrate = Math.floor(most * 100) / 100;
  if (Object.keys(ch).length) { await send("set", ch); await loadConfig(); await restart(); }
  st.plan = null; if ($("#plan")) drawPlan();
  toast("Your settings are on the board, which is restarting to use them. Connect again if it drops off.");
}

function drawSettings(edit = {}) {
  const el = $("#settingsMain"), c = st.cfg;
  if (!link.kind) { el.innerHTML = '<h2>Settings</h2><p>These are stored on the mount. Connect to it to see and change them.</p><button data-credits>About this app and credits</button>'; return; }
  const val = (k) => edit[k] ?? c[k];
  el.innerHTML = `<h2>Settings</h2><p>Stored on the mount. Nothing changes until you save.</p>${GROUPS.map(([g, f]) => [g, f.filter(([k]) => k === "code" || c[k] !== undefined).map(pinField(st.pins, st.hello.board))]).filter(([, f]) => f.length).map(([g, f]) => `<div class="card"><h3>${g}</h3>${f[0][0] === "hold" ? '<p class="dim">This is for when the laptop dies, sleeps or goes out of range, or the app is closed. Tracking stops after 30 seconds and a goto after 5, so a short dropout does no harm. Moving by hand always stops within a second. If it carries on, only the axis limits and the power switch stop it.</p>' : ""}${g === "Tilt sensor and compass" ? '<p class="dim">Optional, in the casing that turns with axis 1. The mount finds them by itself on these two pins, and the Position tab on the Align page shows what it found. They run on 3.3 V and GND. Keep the compass as far from the motors as the casing allows. Other pins take effect after a restart.</p>' : ""}${g === "Motor drivers" ? `<p class="dim">These take effect after a restart. Then test each motor on the Setup page, step 5. Turn motor power off before you move a wire. Microsteps and motor current are set by switches on the driver itself.</p>${c.enuse === undefined ? "<p>Update the mount below to see all driver options.</p>" : `<label class="field"><span>Driver and how it is wired</span><select id="drvSel" style="max-width:420px">${driverOptions()}</select></label>`}` : ""}<div class="fields">${f.map((x) => fieldHtml(x, val(x[0]), x[0] === "code" && c.code === undefined)).join("")}</div></div>`).join("")}
  <div class="row stick"><button class="primary" id="saveBtn">Save to the mount</button><button id="undoBtn">Undo changes</button><span class="grow"></span><button id="expBtn">Export to a file</button><button id="impBtn">Import</button></div>
  <div class="card" style="margin-top:20px"><h3>Firmware</h3><p id="fwText">The mount runs version ${esc(st.hello.fw)}.</p><div class="row"><button id="otaBtn">Update the mount</button><button id="otaOwn">Update from a file</button><button id="rebootBtn">Restart the mount</button><button id="offBtn">Release the motors</button>${link.kind === "usb" ? '<button id="factoryBtn">Erase all settings</button>' : ""}</div><div class="bar" id="otaBar" hidden><i></i></div></div>
  <button data-credits>About this app and credits</button>`;
  const drv = $("#drvSel"), drawDriver = () => drv && matchDriver(el, drv);
  if (drv) drv.onchange = () => { useDriver(el, drv.value); read(); };
  const read = () => { const ch = {}; el.querySelectorAll("[data-f]").forEach((l) => { const i = $("input,select", l), k = l.dataset.f; if (i.disabled && k === "code") return; const d = i.value.trim() !== String(c[k]); l.classList.toggle("changed", d); if (d) ch[k] = i.value.trim(); }); $("#saveBtn").disabled = !Object.keys(ch).length; drawDriver(); return ch; };
  el.querySelectorAll("[data-f]").forEach((l) => l.addEventListener("input", read)); read();
  $("#saveBtn").onclick = (e) => attempt(async () => { await saveConfig(read()); toast("Saved"); if (link.kind) drawSettings(); }, e.target);
  $("#undoBtn").onclick = () => drawSettings();
  $("#expBtn").onclick = () => attempt(async () => { const { code, ...rest } = c; if (await api.saveText("hadley-settings.json", JSON.stringify({ board: st.hello.board, ...rest }, null, 2))) toast("Settings exported, without the Bluetooth code"); });
  $("#impBtn").onclick = () => attempt(async () => { const t = await api.openText(); if (!t) return; let j; try { j = JSON.parse(t); } catch { throw new Error("That is not a settings file"); } const keys = GROUPS.flatMap(([, f]) => f.map(([k]) => k)), got = Object.fromEntries(Object.entries(j).filter(([k]) => keys.includes(k) && k in c && k !== "code" && !(/^((step|dir|en)[12]|sda|scl)$/.test(k) && (j.board || "esp32") !== st.hello.board))); if (!Object.keys(got).length) throw new Error("That is not a settings file"); drawSettings(got); toast("Loaded. Check the highlighted values, then save."); });
  const ota = (own) => async () => { if (own || (await confirmBox("Update the mount?", "The mount stops, takes the new firmware and restarts. Settings are kept. Leave the power on until it finishes, which takes about a minute.", "Update"))) await updateMount(own); };
  $("#otaBtn").onclick = (e) => attempt(ota(false), e.target); $("#otaOwn").onclick = (e) => attempt(ota(true), e.target);
  $("#rebootBtn").onclick = (e) => attempt(async () => { if (await confirmBox("Restart the mount?", "It will need its start position or one star afterwards.", "Restart")) await restart(); }, e.target);
  $("#offBtn").onclick = (e) => attempt(async () => { if (await confirmBox("Release the motors?", "The scope may swing if it is not balanced, so hold it. The mount loses track of where it is pointing.", "Release")) { await send("motors", { on: 0 }); toast("Motors released"); } }, e.target);
  if ($("#factoryBtn")) $("#factoryBtn").onclick = (e) => attempt(async () => { if (await confirmBox("Erase all settings?", "Gearing, limits, Bluetooth code and alignment go back to their first values.", "Erase")) await send("factory"); }, e.target);
  api.firmwareInfo().then((i) => { if ($("#fwText")) $("#fwText").textContent = `The mount runs version ${st.hello.fw}. This app carries version ${i.version}.`; }).catch(() => {});
}

async function updateMount(own) {
  const image = await api.updateImage(st.hello.board, own); if (!image) return;
  const device = link.kind === "bluetooth" && st.device, bar = (f) => { const b = $("#otaBar"); if (b) { b.hidden = false; $("i", b).style.width = `${(f * 100).toFixed(1)}%`; } $("#stateText").textContent = `Updating the mount, ${Math.round(f * 100)}%`; };
  st.busy = true; render.state(); bar(0);
  try {
    await link.update(image, bar);
    toast("Updated. The mount is restarting.");
    await link.close(); st.status = null;
    if (device) reconnect(device, 4000);
  } catch (e) { if (!link.kind && device) reconnect(device, 1000); throw e; } finally { st.busy = false; if ($("#otaBar")) $("#otaBar").hidden = true; render.state(); if (st.view === "settings") drawSettings(); }
}

function drawDiag() {
  $("#diagMain").innerHTML = `<h2>Diagnostics</h2><p>Live numbers from the mount, for when something does not move as it should.</p><div class="card"><table id="live"></table></div><div id="senseDiag"></div>
  <div class="card"><h3>What the numbers tell you</h3><p>The step count is what the ESP32 sent to the driver. If it changes but the motor stays still, look at driver power, the enable signal and the wiring. If the motor buzzes or lands short by a different amount each time, lower the top speed or acceleration, and check that the driver really sees the 3.3 V signal: TB6600 modules are made for 5 V. If it is always wrong by the same proportion, it is the microstep switches or the gearing. Both are on the Setup page.</p></div>
  <div class="card"><h3>Conversation with the mount</h3><div class="log" id="log" style="margin:8px 0"></div><form class="row" id="raw"><input class="grow" style="width:auto" placeholder="Type a command, such as: status" spellcheck="false" aria-label="Command"><button class="needlink">Send</button><button type="button" id="logSave">Save log</button></form></div>`;
  $("#raw").onsubmit = (e) => { e.preventDefault(); const i = $("input", e.target), [cmd, ...rest] = i.value.trim().split(/\s+/); if (!cmd) return; attempt(async () => { await send(cmd, Object.fromEntries(rest.map((r) => { const k = r.indexOf("="); return [r.slice(0, k), r.slice(k + 1)]; }))); i.value = ""; }); };
  $("#logSave").onclick = () => attempt(async () => { await api.saveText("hadley-log.txt", st.log.map((l) => `${l.t} ${l.dir === "out" ? ">" : "<"} ${l.text}`).join("\n")); });
  st.log.forEach(addLog); drawLive(); casing.drawDiag(); render.links();
}
function addLog(l) { const el = $("#log"); if (!el) return; const d = document.createElement("div"); d.className = l.dir; d.textContent = `${l.t} ${l.dir === "out" ? ">" : "<"} ${l.text}`; const end = el.scrollTop + el.clientHeight > el.scrollHeight - 30; el.append(d); while (el.childElementCount > 500) el.firstChild.remove(); if (end) el.scrollTop = el.scrollHeight; }
function drawLive() {
  const s = st.status, el = $("#live"); if (!el) return;
  if (!link.kind || !s) { el.innerHTML = '<tr><td class="dim">Not connected.</td></tr>'; return; }
  el.innerHTML = `<tr><th></th><th>Angle</th><th>Speed</th><th>Steps sent</th></tr>${[1, 2].map((i) => `<tr><td>Axis ${i}</td><td class="readout">${s[`a${i}`].toFixed(4)}°</td><td>${(s[`v${i}`] * 3600).toFixed(1)}″/s</td><td>${s[`steps${i}`]}</td></tr>`).join("")}
  <tr><td>State</td><td colspan="3">${esc(s.state)}${s.reason ? `, last stop: ${esc(s.reason)}` : ""}, motors ${s.motors ? "on" : "off"}, position ${s.posKnown ? "known" : "not confirmed"}, ${["no alignment", "estimated alignment", "star aligned"][s.model]}</td></tr>
  <tr><td>Clock</td><td colspan="3">${s.timeKnown ? `${new Date(s.time * 1000).toLocaleTimeString()}, ${Math.abs(s.time - st.statusAt / 1000).toFixed(2)} s from this computer` : "not set"}, running for ${Math.floor(s.uptime / 60)} min${s.timerFaults ? `, <span class="bad">step timer restarted ${s.timerFaults} times</span>` : ""}</td></tr>
  <tr><td>Link</td><td colspan="3">${{ bluetooth: `Bluetooth, ${link.mtu} byte packets`, usb: "USB", demo: "demo mount" }[link.kind]}, reply in ${st.latency} ms</td></tr>`;
}

// The demo mount can be moved as if by hand. It stands a little wrong at first, so that the guides have something to show.
const pretend = Object.assign(() => link.kind === "demo", {
  alt: 2.5, az: 5, fitted: "both",
  async fit(k) { pretend.fitted = k; await api.demoFit([k !== "none", k === "both"]); await casing.look(true); render.align(); },
  stand(alt, az, level = NaN) { const f = earthField(place(), now()); return [place().lat + alt, az, f.declination, f.dip, f.strength, level, 1, 25]; },
  set(k, v) { pretend[k] = v; api.demoStand(pretend.stand(pretend.alt, pretend.az)).catch(() => {}); },
  async wave() {
    const go = async (alt, az, ms) => { const a = pretend.alt, z = pretend.az, t = Date.now(); for (let f = 0; f < 1; ) { await sleep(40); f = Math.min(1, (Date.now() - t) / ms); pretend.set("alt", a + (alt - a) * f); pretend.az = z + (az - z) * f; } };
    const { alt, az } = pretend; await sleep(800); await go(alt, az + 360, 9000); pretend.az = az; for (const d of [16, 33, 0, -17, -34, 0]) { await go(alt + d, az, 900); await sleep(900); }
  },
});
const casing = makeCasing({ $, esc, st, store, link, send, attempt, toast, confirmBox, setModel: freshModel, render, place, eq, mountName, show, saveText: api.saveText, newEnough: () => !olderThan(st.hello.fw, "0.4.0"), findsAll: () => !olderThan(st.hello.fw, "0.5.0"), pretend, clearAxes });

const follow = makeFollow({ $, esc, st, link, send, attempt, toast, confirmBox, place, allow: () => reach.allow(Date.now()), guard, newEnough: () => !olderThan(st.hello.fw, "0.3.0") });

// ---------------------------------------------------------------- connecting
const final = (text) => Object.assign(new Error(text), { final: true }); // trying again will not help
async function unlock() {
  const id = st.hello.hwid;
  for (let code = knownMount(id).code, wrong = ""; ; ) {
    if (code) {
      try { await link.unlock(st.hello.nonce, code); rememberMount(id, { code }); return; }
      catch (e) { if (!/bluetooth code/i.test(e.message)) throw e; wrong = "That code was not right. "; st.hello = await send("hello"); }
    }
    let typed = "";
    const ok = await dialog(`<h3>Bluetooth code for Hadley-${esc(id)}</h3><p>${wrong}This computer has not met this mount before. ${api.phone ? "Type the code that the Windows app shows on its Setup page, step 2, while it is connected to the mount" : "Connect once over USB and the app learns the code by itself, or type the code shown on the Setup page of a computer that knows it"}.</p><input id="code" autocomplete="off" spellcheck="false" aria-label="Bluetooth code"><div class="foot"><button data-close="">Cancel</button><button class="primary" id="codeOk">Connect</button></div>`, (d) => {
      const i = $("#code", d), go = () => { typed = i.value.trim(); d.close("yes"); };
      $("#codeOk", d).onclick = go; i.onkeydown = (e) => { if (e.key === "Enter") go(); }; i.focus();
    });
    if (ok !== "yes") throw final("Not connected: the mount needs its Bluetooth code");
    code = typed;
  }
}
const olderThan = (a, b) => { const [x, y] = [a, b].map((v) => v.split(".").map(Number)); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };
async function afterConnect(resumed) {
  try {
    for (let i = 0; ; i++) { try { st.hello = await send("hello", {}, { timeout: 1500 }); break; } catch (e) { if (i > 2 || !link.kind) throw e; } }
    if (!["hadley-astra", "hadley-ecliptic"].includes(st.hello.device)) throw final("That is not a Hadley mount");
    if (st.hello.proto === 2 && !st.hello.open) await unlock();
    if (st.hello.proto !== 2) throw final(`The mount's firmware does not match this app. ${api.phone ? "Update the mount with the Windows app of the same version" : "Flash it over USB on the Setup page"}.`);
    rememberMount(st.hello.hwid, { name: st.hello.name }); if (link.kind !== "demo") store.set("board", st.hello.board);
    const keep = st.model;
    await loadConfig();
    await send("time", { ms: Date.now() });
    const s = await send("status");
    if (resumed && s.uptime >= st.up) st.model = { ...keep, ...st.model }; // it kept running meanwhile, so the alignment stars still count
    else {
      st.obs = []; st.alignTarget = st.alignSel = st.swap = null;
      restoreStars();
      if (st.place && flipped(st.place.lat)) await saveConfig(presets(st.cfg.mount, st.place.lat));
      else if (st.place && st.model.q !== 2) await sendModel(L.defaultModel(mountName(), st.place));
    }
    st.status = await send("status"); st.statusAt = Date.now(); st.up = st.status.uptime;
    casing.reset(); await casing.look();
  } catch (e) { await link.close(); st.status = null; render.state(); throw e; }
  st.retry = null;
  st.oldFirmware = link.kind !== "demo" && (await api.firmwareInfo().then((i) => olderThan(st.hello.fw, i.version) && i.version, () => false));
  toast(`${resumed ? "Reconnected" : "Connected"} to ${st.hello.name}`);
  render.pads(); render.state(); show(st.view || "sky"); if (st.sel) render.object();
}
async function connectBluetooth(device) {
  st.device = null;
  try { await link.bluetooth(device); } catch { await sleep(500); await link.bluetooth(device); } // the first try after a scan sometimes fails
  await afterConnect();
  st.device = device;
}
// The mount waits a while before it stops, and may be set to carry on, so keep trying until it is back.
async function reconnect(device, pause = 0) {
  const me = (st.retry = {});
  render.state();
  // Every try keeps the computer's radio busy, which a Bluetooth mouse can feel, so the pauses grow from 2 to 20 seconds.
  let gap = 2000;
  for (await sleep(pause); st.retry === me; await sleep(gap), gap = Math.min(gap * 1.5, 20000)) {
    try {
      await link.bluetooth(device);
      if (st.retry !== me) { if (link.kind === "bluetooth") await link.close(); return; }
      await afterConnect(true);
      return;
    } catch (e) { if (e.final && st.retry === me) { st.retry = null; render.state(); toast(e.message, true); } }
  }
}
async function pickPort() { return navigator.serial.requestPort(); }
async function connectUsb(port) {
  const p = port instanceof SerialPort ? port : await pickPort();
  st.device = null; await link.usb(p); st.usbPort = p;
  // Opening the port restarts many ESP32 boards, so allow time for it to boot.
  for (let i = 0; ; i++) { try { await send("hello", {}, { timeout: 1000, quiet: true }); break; } catch (e) { if (i > 7) { await link.close(); throw new Error("Nothing answered on that port. Flash the firmware first, on the Setup page."); } } }
  await afterConnect();
  if (st.applying) await attempt(applyPlan);
}
async function flash() {
  if (st.plan) checkPlan(st.plan);
  const port = link.kind === "usb" ? st.usbPort : await pickPort();
  await link.close(); render.state();
  const out = $("#flashOut"), text = $("#flashText"), bar = $(".bar i", out); out.hidden = false; bar.style.width = "0"; st.busy = true;
  try {
    await flashUsb(port, { erase: $("#erase").checked, expect: st.plan?.board, onStep: (t) => { text.textContent = t; }, onProgress: (f) => { bar.style.width = `${(f * 100).toFixed(1)}%`; }, onLog: (t) => t && log({ dir: "in", text: String(t).trim() }) });
    text.textContent = "Firmware written and checked. Connecting.";
    st.applying = st.plan;
    await new Promise((r) => setTimeout(r, 1500));
    try { await connectUsb(port); } catch { text.textContent = `Firmware written and checked. Press RST on the board, then press Connect over USB below${st.applying ? ", which also puts your settings on it" : ""}.`; }
  } catch (e) { text.textContent = e.message; throw e; } finally { st.busy = false; }
}
let showMounts = null;
api.onMounts((list) => (showMounts ? showMounts(list) : api.chooseMount("")));
function connectDialog() {
  refreshPlace();
  dialog(`<h3>Connect to the mount</h3><p>Turn the mount on and have it within a few metres.</p><div id="found"></div><button id="lookBtn" hidden>Look again</button><div class="foot"><button id="demoBtn">Try the demo mount</button>${api.phone ? "" : '<button id="usbDlg">Use USB</button>'}<button data-close="">Cancel</button></div>`, (d) => {
    const run = (fn) => { d.close(); attempt(fn, $("#linkBtn")); }, box = $("#found", d), again = $("#lookBtn", d);
    let turn = 0;
    const look = async () => {
      const mine = ++turn; let ended = false;
      again.hidden = true; box.innerHTML = '<p class="dim">Looking for mounts…</p>';
      const slow = setTimeout(() => { if (mine === turn) { again.hidden = false; const p = $("p", box); if (p) p.textContent = "None found yet. Is the mount powered, and running this app's firmware? Another computer that is connected to it also hides it."; } }, 25000);
      showMounts = (list) => {
        if (!list.length) return;
        box.innerHTML = list.map((m, i) => { const id = /^Hadley-(\w+)$/.exec(m.name)?.[1], name = id && knownMount(id).name; return `<button class="choice" data-i="${i}"><b>${esc(name || (id ? m.name : "Hadley mount"))}</b><small>${esc(id ? m.name : "")}</small></button>`; }).join("");
        box.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => { b.disabled = true; api.chooseMount(list[b.dataset.i].id); }));
      };
      try {
        if (!navigator.bluetooth) throw new Error("adapter not available");
        const stop = setTimeout(() => { if (mine === turn && d.open) { ended = true; api.chooseMount(""); } }, 40000), device = await scanForMounts().finally(() => clearTimeout(stop)); // searching keeps the radio busy
        if (d.open && mine === turn) run(() => connectBluetooth(device));
      } catch (e) {
        if (!d.open || mine !== turn) return;
        if (ended) { box.innerHTML = "<p>The search ended. Is the mount powered, and running this app's firmware? Another computer that is connected to it also hides it.</p>"; again.hidden = false; return; }
        const none = /not available|not supported/i.test(e.message);
        box.innerHTML = `<p class="bad">${api.phone ? esc(e.message) : none ? "This computer does not seem to have Bluetooth. A small USB Bluetooth adapter adds it." : "The search stopped. Bluetooth is probably turned off."}</p>${api.windows || api.phone ? '<button id="btSettings">Open Bluetooth settings</button>' : ""}`;
        if ($("#btSettings", d)) $("#btSettings", d).onclick = () => api.openSettings("bluetooth");
        again.hidden = false;
      } finally { clearTimeout(slow); }
    };
    again.onclick = look;
    $("#demoBtn", d).onclick = () => run(async () => { st.device = null; pretend.fitted = "both"; await link.demo(pretend.stand(pretend.alt, pretend.az, -91.5)); await afterConnect(); });
    if ($("#usbDlg", d)) $("#usbDlg", d).onclick = () => run(connectUsb);
    look();
  }).then(() => { showMounts = null; api.chooseMount(""); });
}
api.onPorts(async (ports) => {
  const r = await dialog(`<h3>Choose the USB port</h3>${ports.map((p) => `<button class="choice" data-close="${esc(p.id)}"><b>${esc(p.port)}</b><small>${esc(needsFlashMode(p.vid, p.pid) ? "ESP32-S3 running another program. To flash it: join B1 to GND, press RST, take the wire off" : p.vid === 0x303a ? "ESP32-S3" : p.name || "Serial port")}</small></button>`).join("") || '<p>No boards found. Plug in the ESP32 with a cable that carries data. Boards with a CP2102 or CH340 chip may need its driver.</p>'}<div class="foot"><button data-close="">Cancel</button></div>`);
  if (r !== "replaced") api.choosePort(r);
});
function log(l) { l.t = new Date().toLocaleTimeString([], { hour12: false }); st.log.push(l); if (st.log.length > 3000) st.log.shift(); addLog(l); }
link.addEventListener("log", (e) => log(e.detail));
link.addEventListener("closed", (e) => { jogTimer && clearInterval(jogTimer); jogTimer = null; letGo = false; st.status = null; casing.reset(); halt(); toldBlind = false; reach.reset(); toast(e.detail, true); api.alert?.("Mount", e.detail); render.state(); if (st.view !== "sky" && !st.busy) show(st.view); render.links(); if (st.device && !st.busy && !st.retry) reconnect(st.device); });

// ---------------------------------------------------------------- camera
// What the telescope is on, for the label of a picture. The object it was sent to comes first, then what is bright and close. Without a position there is no label.
function aim() {
  const s = st.status; if (!link.kind || !s?.posKnown || s.ra == null || s.state === "slewing" || follow.active()) return null;
  const at = S.vec(s.ra, s.dec), t = now(), gapTo = (o) => { const p = positionOf(o, t, place()); return S.separation(at, S.vec(p.ra, p.dec)); }, name = (o) => (o.key[0] === "d" && catalog.dso[+o.key.slice(1)][2] ? `${o.name} (${catalog.dso[+o.key.slice(1)][0]})` : o.name), said = (o, near) => ({ label: `${near ? "near " : ""}${name(o)}`, ra: +s.ra.toFixed(2), dec: +s.dec.toFixed(2) });
  if (st.went && gapTo(st.went) < 0.7) return said(st.went);
  let best = null; for (const o of all) { const gap = gapTo(o); if (gap > 3) continue; const on = gap < 0.7, score = (on ? 0 : 100) + gap * (on ? 8 : 3) + (o.body ? -20 : (o.mag ?? 9) - (o.kind ? 3 : 0)); if (!best || score < best.score) best = { o, on, score }; }
  return best && said(best.o, !best.on);
}
const gallery = makeGallery({ $, api, esc, attempt, toast, view: () => st.view });
const camera = makeCamera({ $, api, esc, store, attempt, toast, confirmBox, dialog, show, view: () => st.view, tabOpen: side, gallery, tab: () => st.side, target: () => st.sel, goTo: (b) => attempt(async () => { const o = st.sel; if (await goTo(o)) toast(`Slewing to ${o.name}`); }, b), aim });

// ---------------------------------------------------------------- start
$("nav").onclick = (e) => e.target.dataset.view && show(e.target.dataset.view);
$("#linkBtn").onclick = () => (st.retry ? ((st.retry = null), render.state()) : link.kind ? attempt(async () => { await link.close(); st.status = null; render.state(); show(st.view); }) : connectDialog());
$("#stopBtn").onclick = stopAll;
const showCredits = () => dialog(creditsPage(about.version, esc), (d) => d.classList.add("wide")).then(() => $("#dlg").classList.remove("wide"));
$("#aboutBtn").onclick = showCredits;
const night = (on) => { document.body.classList.toggle("night", on); store.set("night", on); api.night?.(on); };
$("#redBtn").onclick = () => night(!document.body.classList.contains("night"));
night(store.get("night", false));
$("#search").oninput = render.list;
$("#chips").innerHTML = Object.keys(FILTERS).map((f) => `<button data-f="${f}" class="${f === st.filter ? "on" : ""}">${f}</button>`).join("");
$("#chips").onclick = (e) => { if (!e.target.dataset.f) return; st.filter = e.target.dataset.f; $("#search").value = ""; document.querySelectorAll("#chips button").forEach((b) => b.classList.toggle("on", b === e.target)); render.list(); };
$("#list").onclick = (e) => { const b = e.target.closest("[data-k]"); if (b) select(byKey(b.dataset.k), true); };
const KEYS = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
addEventListener("keydown", (e) => { if (e.key === "Escape") stopAll(); if (KEYS[e.key] && !/INPUT|SELECT/.test(e.target.tagName) && ["sky", "align"].includes(st.view)) { e.preventDefault(); if (!e.repeat) jogStart(...KEYS[e.key]); } });
addEventListener("keyup", (e) => KEYS[e.key] && jogStop());
addEventListener("blur", jogStop);
document.addEventListener("click", (e) => { if (e.target.closest?.("[data-credits]")) showCredits(); });

let polling = false;
setInterval(async () => {
  if (!link.kind || polling || st.busy || !st.cfg) return;
  // Four times a second while something is going on, otherwise once, to leave the radio to others.
  const s = st.status, calm = s && ["idle", "tracking"].includes(s.state) && (s.state === "tracking" || !s.moving) && (casing.live() || Date.now() - askedAt > 3000);
  if (calm && Date.now() - st.statusAt < 950) return;
  polling = true; const t = performance.now(), seen = () => `${st.status?.posKnown}${st.status?.state === "slewing"}`, was = seen();
  try { st.status = await send("status", {}, { quiet: true, timeout: 3000 }); st.latency = Math.round(performance.now() - t); st.statusAt = Date.now(); st.up = st.status.uptime; if (s?.motors && !st.status.motors && st.status.state === "idle" && st.status.posKnown && !casing.justRead()) toast("The motors are resting to save battery. The alignment is kept."); watchReach(); watchSun(); render.state(); drawAngles(); if (st.view === "sky") map.draw(); if (st.view === "align") amap.draw(); if (st.view === "diag") drawLive(); if (st.view === "align" && was !== seen()) render.align(); } catch { /* the link reports its own closing */ }
  polling = false;
}, 250);
setInterval(drawClock, 1000);
setInterval(() => { if (link.kind && st.status && !st.busy) send("time", { ms: Date.now() }, { quiet: true }).catch(() => {}); }, 600000); // keeps the mount's clock from drifting
setInterval(() => { if (st.view === "sky" || (st.view === "align" && $("#orient").hidden)) refreshSky(); }, 2000);
setInterval(() => { if (st.view === "sky") { render.list(); if (st.sel && st.side === "info") render.object(); } }, 30000);
setInterval(() => { if (st.view !== "sky") return; if (sats.list.length && layers.sats !== false) { placeSats(); if (st.sel?.sat) map.selected = positionOf(st.sel, shown(), place()); map.draw(); } if (st.sel?.sat) drawSatNow(); }, 1000);
setInterval(() => { if (st.view === "sky" && st.side === "events") drawEvents(); }, 600000);
setInterval(() => loadSats().catch(() => {}), 3600000);
$("#sideTabs").onclick = (e) => { if (e.target.dataset.t) side(e.target.dataset.t); };
// ---------------------------------------------------------------- on a phone
const phone = api.phone ? makePhone({ $, show, dialog, view: () => st.view, tab: () => st.side, credits: showCredits }) : { side() {}, view() {}, shut: () => false };
if (api.phone) {
  let field = null; const declination = () => { const p = place(), key = `${p.lat.toFixed(1)},${p.lon.toFixed(1)}`; if (field?.key !== key) field = { key, d: earthField(p, now()).declination }; return field.d; };
  const gyro = makeGyro({ api, esc, maps: [map, amap], toast, declination, chosen: (m) => { const o = m === map ? st.sel : st.alignTarget?.o || st.alignSel; return o ? { name: o.name, ...where(o, m === map ? shown() : now()) } : null; } });
  // Out of sight nothing is drawn, and a held arrow is let go. Tracking, a goto, the Sun watch and the pictures go on.
  api.onAway((away) => { map.asleep = amap.asleep = away; if (away) { jogStop(); gyro.toggle(false); } else { refreshSky(); render.state(); } });
  api.onStop(stopAll); api.onClose(() => link.close());
  api.onBack(() => { if ($("#dlg").open) $("#dlg").close(""); else if (st.view !== "sky") show("sky"); else if (gyro.on) gyro.toggle(false); else return phone.shut(); return true; });
}
drawLayers(); loadSats().catch(() => {});
for (const m of [map, amap]) face(m, place().lat < 0 ? 0 : 180);
setMapMode(store.get("map", "real"));
render.pads(); render.links(); render.object(); render.state(); show("sky"); refreshPlace();
if (location.hash === "#demo") attempt(async () => { pretend.fitted = "both"; await link.demo(pretend.stand(pretend.alt, pretend.az, -91.5)); await afterConnect(); });
