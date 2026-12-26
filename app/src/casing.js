// The Position tab when a tilt sensor, and perhaps a compass, sits in the casing: four steps from the box to a home position.
// 1 calibrate the sensors, 2 turn axis 1 upright, 3 point the mount with live pictures, 4 set home.
import * as T from "./tilt.js";
import * as P from "./pose.js";
import { D, separation, wrap180 } from "./astro.js";
import { pointingPicture, movingPicture } from "./live.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const deg = (x, d = 1) => `${Math.abs(x).toFixed(d)}°`, len = (v) => Math.hypot(...v), mean = (l) => l[0].map((_, i) => l.reduce((s, v) => s + v[i], 0) / l.length), unit = (v) => v.map((x) => x / len(v));
const TURN = 30; // degrees that axis 1 turns to show how the sensors sit

// How far the compass can be believed, from how well its readings fitted.
export function gradeCompass(cal) {
  const c = cal?.compass; if (!c) return null;
  if (c.scatter > 0.12 || c.drift > 12 || c.sure > 20) return { grade: "bad", text: "The compass is disturbed too much to trust. Move it further from the motors, or use Polaris for the direction. If the mount was not turned all the way round, calibrate again first." };
  if (c.scatter > 0.05 || c.drift > 5 || c.sure > 7) return { grade: "rough", text: "The compass is somewhat disturbed. Take the direction as a rough guide, good to perhaps 10°." };
  return { grade: "good", text: "The compass fits the Earth's field well, with the motors' own magnetism taken out." };
}

// The next shown angle on the way from the old one to a new reading. Small changes are mostly noise, large ones are real.
// It goes the short way round and stays within half a turn, however often the mount is turned.
export function smoothed(old, to) {
  if (to == null || old == null) return to ?? null;
  const d = wrap180(to - old); return wrap180(old + d * Math.max(0.2, Math.min(1, Math.abs(d) / 1.5)));
}

// Collects readings while the mount is moved by hand, and says what is still missing.
export function makeHand(field) {
  const stills = [], moves = [], recent = []; let base = null, axis = null, held = 0;
  const signed = (a) => { if (!axis) return 0; const x = P.cross(base, a); return Math.atan2(x[0] * axis[0] + x[1] * axis[1] + x[2] * axis[2], base[0] * a[0] + base[1] * a[1] + base[2] * a[2]) / D; };
  return {
    stills, moves,
    add(r, now) {
      recent.push({ t: now, a: r.a }); while (recent[0].t < now - 650) recent.shift();
      const last = moves.at(-1), far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      // Shaking adds to gravity, so readings of the wrong strength are left out.
      if (r.m && Math.abs(len(r.a) - (stills[0] ? len(stills[0]) : 1)) < 0.08 && (!last || far(last.m, r.m) > 2.5 || far(last.a, r.a) > 0.05) && moves.length < 400) moves.push({ a: r.a, m: r.m });
      if (recent.length < 5 || now - recent[0].t < 450) return;
      const m = mean(recent.map((x) => x.a)); if (recent.some((x) => far(x.a, m) > 0.012)) return;
      if (stills.length < 60 && stills.every((s) => separation(unit(s), unit(m)) > 6)) {
        stills.push(m); held = now; base ??= unit(m);
        const w = stills.map((s) => ({ s, d: separation(unit(s), base) })).sort((a, b) => b.d - a.d)[0]; if (w.d > 8) { const old = axis, x = unit(P.cross(base, unit(w.s))); axis = old && x[0] * old[0] + x[1] * old[1] + x[2] * old[2] < 0 ? x.map((v) => -v) : x; }
      }
    },
    progress(now, a) {
      const tips = stills.map((s) => signed(unit(s))), forth = Math.max(0, ...tips), back = Math.max(0, ...tips.map((x) => -x));
      return { sectors: roundabout(moves, base, field), forth, back, tilt: a && base ? signed(unit(a)) : 0, still: now - held < 1200 };
    },
  };
}
// The twelfths of a full turn that the field has been seen from, going by the readings with the mount upright.
function roundabout(moves, base, field) {
  const out = new Set(); if (!base) return out;
  const flat = moves.filter((s) => separation(unit(s.a), base) < 12), e = unit(P.cross(base, Math.abs(base[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0])), n = P.cross(base, e), xy = flat.map(({ m }) => [m[0] * e[0] + m[1] * e[1] + m[2] * e[2], m[0] * n[0] + m[1] * n[1] + m[2] * n[2]]);
  if (xy.length < 4) return out;
  // Circle through the points: x² + y² = 2ax + 2by + c. The size of the circle is known roughly from where we are.
  const c0 = mean(xy), q = xy.map(([x, y]) => [x - c0[0], y - c0[1]]); let sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0; for (const [x, y] of q) { const z = x * x + y * y; sxx += x * x; sxy += x * y; syy += y * y; sxz += x * z; syz += y * z; }
  const d = sxx * syy - sxy * sxy, want = field ? field.strength * Math.cos(field.dip * D) : 25; if (d < 1e-6) return out;
  const c = [(sxz * syy - syz * sxy) / d / 2, (syz * sxx - sxz * sxy) / d / 2], r = q.reduce((s, [x, y]) => s + Math.hypot(x - c[0], y - c[1]), 0) / q.length; if (r > want * 2 || r < want * 0.4) { out.add(0); return out; }
  for (const [x, y] of q) out.add(Math.floor((Math.atan2(y - c[1], x - c[0]) / D + 360) / 30) % 12);
  return out;
}
export const enough = (p, compass) => (!compass || p.sectors.size >= 11) && p.forth >= 25 && p.back >= 25;

export function makeCasing({ $, esc, st, store, link, send, attempt, toast, confirmBox, setModel, render, place, eq, mountName, show, saveText, newEnough, findsAll, pretend, clearAxes }) {
  let chips = null, run = null, text = "", raw = null, compare = null, readAt = 0, step = 0, hand = null, rate = 0, late = 0, lookedAt = 0, looping = false, move = null, smooth = null, upright = false, seenAt = 0;
  const mine = () => store.get("casing", {})[st.hello?.hwid] || {};
  const keep = (facts) => store.set("casing", { ...store.get("casing", {}), [st.hello.hwid]: { ...mine(), ...facts } });
  const field = () => T.earthField(place(), new Date());
  const ready = () => !!link.kind && !!st.status && !!chips?.accel && eq() && newEnough(), aligned = () => st.model?.q === 2 && !!st.status?.posKnown;
  const side = () => (place().lat < 0 ? -1 : 1), stand = (r) => P.stance(mine().cal, r, st.place && field(), mine().taught), trustAz = () => { const g = gradeCompass(mine().cal); return !!g && g.grade !== "bad"; };
  // With the height coming out below the horizon, axis 1 must be turning the other way round.
  const backwards = (s) => Math.abs(place().lat) > 10 && s.alt * side() < -8;
  const say = (t) => { text = t; const el = $("#senseText"); if (el) el.textContent = t; };
  const visible = () => st.view === "align" && !$("#orient").hidden && !document.hidden;

  // What the mount has found. It looks when it starts, and again on request.
  async function look(scan) { lookedAt = Date.now(); chips = st.cfg?.sda === undefined ? null : await send("sense", scan ? { scan: 1 } : {}, { quiet: true }).catch(() => null); }
  // A sensor that is plugged in while the Position tab shows, or that lost its power for a moment, is found without asking.
  async function watch() {
    if (!link.kind || st.busy || run || looping || chips?.accel || !visible() || !eq() || !st.cfg || !findsAll() || st.status?.state !== "idle" || st.status.moving || Date.now() - lookedAt < 5000) return;
    const was = `${chips?.accel}${chips?.mag}`; await look(true); if (`${chips?.accel}${chips?.mag}` !== was && !run) redraw();
  }
  // One job that moves axis 1 at a time. STOP, a lost link or leaving the page ends it.
  async function job(fn) {
    if (run) throw new Error("Axis 1 is still busy. Stop that first");
    const me = (run = {}), alive = () => { if (run !== me) throw Object.assign(new Error("Stopped"), { ended: true }); };
    redraw();
    try { return await fn(alive); } catch (e) { if (!e.ended) throw e; } finally { if (run === me) run = null; say(""); redraw(); }
  }
  const redraw = () => { if (st.view === "align") render.align(); if (st.view === "diag") drawDiag(); };
  const cancel = () => { run = null; };

  async function read(n, alive, hold = 0) {
    readAt = Date.now();
    await send("sense", { start: n, hold }, { quiet: true });
    for (let i = 0; i < 40; i++) {
      await sleep(i ? 60 : 380 + n * 20); alive?.();
      const r = await send("sense", {}, { quiet: true });
      if (r.busy) continue;
      if (r.moved) throw new Error("The mount moved during a reading. Try again");
      if (r.failed > n / 3 || (chips?.accel && !r.a) || (chips?.mag && !r.m)) throw new Error("The sensors stopped answering. Check their wires");
      return (raw = r);
    }
    throw new Error("The sensors did not finish a reading");
  }
  async function turnTo(a1, a2, alive) {
    clearAxes(st.status, { a1, a2 });
    await send("axis", { a1, a2 });
    for (;;) {
      await sleep(100); alive();
      const s = await send("status", {}, { quiet: true }); st.status = s; st.statusAt = Date.now();
      if (s.state !== "idle" || s.moving) continue;
      if (Math.abs(s.a1 - a1) > 0.05) throw new Error(s.reason === "limit" ? "Axis 1 stopped at its travel limit" : "Axis 1 was stopped before it got there");
      return s;
    }
  }

  // ---------------------------------------------------------------- live readings
  // One question at a time, about ten a second. Only while the Position tab shows.
  async function follow() {
    if (looping || run || st.busy || !ready() || !visible()) return;
    looping = true; let failed = 0;
    while (ready() && visible() && !run && !st.busy) {
      const t = performance.now(); let r;
      try { r = await send("sense", { live: 1 }, { quiet: true, timeout: 1500 }); readAt = Date.now(); } catch { if (++failed > 2) break; await sleep(300); continue; }
      const took = performance.now() - t; late = late ? late + (took - late) * 0.1 : took;
      if (r.a) { failed = 0; const now = performance.now(); if (seenAt) rate = rate ? rate + (1000 / (now - seenAt) - rate) * 0.1 : 1000 / (now - seenAt); seenAt = now; raw = r; onReading(r, now); }
      else if (++failed > 10) { failed = 0; await look(true); if (!chips?.accel) toast("The tilt sensor stopped answering. Check its wires"); redraw(); }
      await sleep(Math.max(10, 90 - took));
    }
    looping = false; seenAt = rate = 0;
  }
  setInterval(() => { follow(); watch(); }, 250);
  function onReading(r, now) {
    if (hand) { hand.add(r, now); const p = hand.progress(now, r.a); move?.(p); const ok = enough(p, chips.mag); if (ok !== hand.ok) { hand.ok = ok; render.align(); } }
    else if (mine().cal) {
      const s = stand(r), old = smooth, ease = (k) => smoothed(old?.[k], s[k]);
      // While a motor has current the compass is off, so its last good value stays.
      smooth = { ...s, alt: ease("alt"), level: ease("level"), az: r.motors ? old?.az ?? null : ease("az"), held: r.motors };
      if (move && st.place) { const [w, v] = words(smooth); move(v, w); }
    }
    drawValues(r);
  }
  // What to say about each angle: [value, what to do, good enough].
  function words(s) {
    const high = (s.alt - place().lat) * side(), az = s.az, okAlt = Math.abs(high) < 0.5, okAz = az != null && Math.abs(az) < 1, okRoll = Math.abs(s.level) < 0.5, usable = trustAz() && az != null;
    return [{ alt: [deg(s.alt), okAlt ? "Good" : `${high > 0 ? "Lower" : "Raise"} it ${deg(high)}`, okAlt], ...(chips.mag && { az: usable ? [Math.abs(az) < 0.05 ? "0.0°" : `${deg(az)} ${(az > 0) !== (side() < 0) ? "E" : "W"}`, okAz ? "Good" : `Turn it ${az > 0 ? "left" : "right"} ${deg(az)}`, okAz] : ["Not usable", "Use Polaris", false] }), roll: [deg(s.level), okRoll ? "Good" : st.status?.posKnown && Math.abs(st.status.a1 - st.cfg.home1) > 1 ? "Away from home" : "Set home fixes it", okRoll] },
      { alt: s.alt * side(), az: usable ? az : null, roll: s.level * side() }];
  }
  function drawValues(r) {
    const put = (k, t) => { const e = $(`[data-v="${k}"]`); if (e && e.textContent !== t) e.textContent = t; }, xyz = (v, d) => v.map((x) => x.toFixed(d)).join("  ");
    if (r.a) put("a", `${xyz(r.a, 3)} g`); if (r.m) put("m", `${xyz(r.m, 0)} µT`);
    put("rate", rate ? `Live, ${rate.toFixed(0)} readings a second` : "Live"); if (smooth && !hand) for (const [k, [v, w, ok]] of Object.entries(words(smooth)[0])) { put(k, v); put(`${k}Do`, w); $(`[data-v="${k}"]`)?.classList.toggle("good", ok); }
    const warn = $("#fieldNote"); if (warn && smooth?.force && !smooth.held) { const f = field(), odd = Math.abs(smooth.force - 1) > 0.15 || Math.abs(smooth.dip - f.dip) > 7; warn.hidden = !odd || !trustAz(); }
  }

  // ---------------------------------------------------------------- the steps
  function begin() {
    if (!st.place) throw new Error("Set your location on the Setup page first");
    hand = makeHand(field()); hand.ok = false; smooth = null; step = 1; upright = false; render.align();
  }
  async function finish() {
    const h = hand, s = await send("status"); if (s.state !== "idle" || s.moving) throw new Error("Stop the mount first");
    if (h.stills.length < 3) throw new Error("Tip it a bit more first, and hold it still each time");
    // Toward the middle of the travel, so that a limit is not in the way.
    const way = s.a1 > (st.cfg.min1 + st.cfg.max1) / 2 ? -1 : 1, stops = [];
    // If the turn is stopped or goes wrong, what was done by hand is kept, so that only the turn has to be repeated.
    const redo = (e) => { if (link.kind && step === 1) hand = h; throw e; };
    await job((alive) => (async () => {
      hand = null; move = null; let end = null;
      for (const d of [0, 0.5, 1]) {
        say(d ? "Turning axis 1, to see how the sensors sit" : "Keep it still");
        if (d) await turnTo(s.a1 + way * TURN * d, s.a2, alive);
        const r = await read(15, alive); stops.push({ a1: r.a1, a: r.a, ...(r.m && { m: r.m }) });
      }
      try { const cal = P.calibrate(h.stills, h.moves, stops, field()); keep({ cal, at: Date.now(), taught: mine().taught?.level != null ? { side: mine().taught.side, level: mine().taught.level } : undefined, data: { stills: h.stills, moves: h.moves, stops } }); } catch (e) { end = e; }
      say("Turning axis 1 back"); await turnTo(s.a1, s.a2, alive);
      if (end) throw end;
      if (backwards(stand(raw))) { keep({ cal: undefined }); throw new Error("Going by the tilt sensor, axis 1 turns the wrong way round. Switch its direction on the Setup page, step 5, then turn it again"); }
      step = 2; const c = mine().cal, g = gradeCompass(c); toast(c.sure.alt > 2.2 || c.sure.level > 1.5 ? "Calibrated, but not surely. Tipping it further each way would help" : g?.grade === "bad" ? "The tilt sensor is calibrated. The compass is too disturbed to use" : "Sensors calibrated");
    })().catch(redo));
  }
  // Turns axis 1 until the tube side is straight on top.
  async function standUp(alive, close = 0.1) {
    for (let i = 0; i < 3; i++) {
      say("Reading the sensors"); const r = await read(i ? 15 : 10, alive), s = stand(r);
      if (backwards(s)) throw new Error("Axis 1 points down at its far end. Stand the mount on its legs first, or switch the direction of axis 1 on the Setup page, step 5");
      if (Math.abs(s.alt) > 82) throw new Error("Axis 1 points almost straight up, so the sensor cannot tell which way is upright");
      if (Math.abs(s.level) < close) return r;
      if (i === 0 && Math.abs(s.level) > 20 && !(await confirmBox("Turn axis 1?", `It turns ${deg(s.level, 0)}. Make sure that the tube has room. STOP ends it.`, "Turn it"))) throw Object.assign(new Error("Stopped"), { ended: true });
      say(`Turning axis 1 by ${deg(s.level)}`); await turnTo(r.a1 + s.level, r.a2, alive);
    }
    return read(10, alive);
  }
  const fresh = async () => { if (aligned() && !(await confirmBox("Start the alignment again?", "Moving the mount or setting a new home makes the star alignment wrong, so it has to be done again.", "Go on"))) return false; return true; };
  async function level() { if (!(await fresh())) return; await job(async (alive) => { await standUp(alive); upright = true; step = 3; }); }
  async function setHome() {
    if (!(await fresh())) return;
    await job(async (alive) => {
      const r = await standUp(alive), s = stand(r), c = mine().cal, t = mine().taught || {};
      await send("setpos", { home: 1 });
      // The first gotos already allow for how the mount really stands, as far as the sensors can be trusted.
      await setModel(T.modelFor({ alt: c.sure.alt < 2.5 || t.alt != null ? s.alt : place().lat, az: s.az != null && (trustAz() || t.az != null) && Math.abs(s.az) < 45 ? s.az : 0 }, mountName(), place()));
      st.status = await send("status"); st.alignTab = "align"; toast("Home is set. Now centre two or three stars"); render.state();
    });
  }
  async function learn(truth, words) {
    await job(async (alive) => { say("Reading the sensors"); const r = await read(30, alive); keep({ taught: P.teach(mine().cal, r, field(), truth(r), mine().taught) }); smooth = null; toast(words); });
  }
  async function learnFromStars() {
    const s = await send("status"), on = s.state === "tracking";
    if (!s.posKnown) throw new Error("The mount does not know where it is pointing");
    if (on) { await send("track", { on: 0 }); await sleep(700); }
    try { await learn((r) => T.truthFromStars(st.model, mountName(), place(), st.cfg, r.a1), "The sensors now agree with the stars"); } finally { if (on && st.status) await send("track", { on: 1 }); }
  }
  const canLearn = () => ready() && !!mine().cal && aligned() && st.obs.length > 1 && st.model.rms < 0.2;

  // ---------------------------------------------------------------- the Position tab
  function sensorCard() {
    if (st.cfg?.sda === undefined) return '<div class="sensors"><h3>Sensors</h3><p class="dim">Update the mount to use a tilt sensor and compass.</p></div>';
    const row = (name, chip, k) => `<div class="sensor"><i class="${chip ? "on" : ""}"></i><b>${name}</b><span>${chip || "not found"}</span>${chip ? `<output data-v="${k}"></output>` : ""}</div>`;
    return `<div class="sensors"><h3>Sensors</h3>${row("Tilt sensor", chips?.accel, "a")}${row("Compass", chips?.mag, "m")}<div class="row small dim">${ready() ? '<span data-v="rate"></span>' : ""}${chips?.accel && chips.mag ? "" : '<button class="link" id="lookBtn">Look again</button>'}</div></div>`;
  }
  // The demo mount can be moved as if by hand, and its sensors taken out.
  const demoBox = (inner) => (pretend() ? `<div class="pretend"><b>Demo mount</b>${inner}<label>Sensors<select id="demoFit">${[["both", "Tilt sensor and compass"], ["tilt", "Tilt sensor only"], ["none", "None"]].map(([k, t]) => `<option value="${k}" ${k === pretend.fitted ? "selected" : ""}>${t}</option>`).join("")}</select></label></div>` : "");
  function wire() {
    if ($("#lookBtn")) $("#lookBtn").onclick = (e) => attempt(async () => { await look(true); redraw(); }, e.target);
    if ($("#demoFit")) $("#demoFit").onchange = (e) => attempt(() => pretend.fit(e.target.value), e.target);
  }
  // Draws the tab and the large pictures. False when there are no sensors to work with, and the plain guide should show.
  function position(el, screen, { on }) {
    move = null;
    if (!on || !eq()) return false;
    if (!ready()) {
      const why = st.cfg.sda === undefined ? "" : !findsAll() ? "Update the mount, and it finds a tilt sensor and compass by itself." : chips?.nopins ? 'A motor uses the pins for the sensors, so the mount does not look for any. <button class="link" id="toPins">Choose other pins in Settings</button>'
        : chips?.mag ? "The compass works only together with a tilt sensor." : 'With a tilt sensor in the casing, and a compass if you like, this page guides you live. The mount finds them by itself. <button class="link" id="toDiag">Fitted but not found?</button>';
      el.innerHTML = `${sensorCard()}<p class="dim small">${why}</p>${demoBox("")}`; wire();
      if ($("#toPins")) $("#toPins").onclick = () => show("settings"); if ($("#toDiag")) $("#toDiag").onclick = () => show("diag");
      return false;
    }
    const m = mine(), c = m.cal, g = gradeCompass(c), busy = run || st.status.state !== "idle" ? "disabled" : ""; if (!c) step = 1; else if (!step) step = 2; if (hand) step = 1;
    const cur = (n, title, body, note = "") => `<div class="pstep ${step === n ? "now" : ""} ${(n === 1 && c && !hand) || (n === 2 && (upright || st.status.posKnown)) || (n > 2 && st.status.posKnown) ? "done" : ""}"><button class="phead" data-step="${n}" ${(n > 1 && !c) || run ? "disabled" : ""}><i>${n}</i><b>${title}</b><span class="dim small">${note}</span></button>${step === n ? `<div class="pbody">${body}</div>` : ""}</div>`;
    const when = m.at ? new Date(m.at).toLocaleDateString([], { month: "short", day: "numeric" }) : "", live = `<div class="lives">${[["alt", "Height"], ...(chips.mag ? [["az", "Direction"]] : []), ["roll", "Roll"]].map(([k, t]) => `<div><span class="dim small">${t}</span><b data-v="${k}"></b><small data-v="${k}Do"></small></div>`).join("")}</div>`;
    const near45 = `<p class="note"><b>First bring everything within 45° of its final position.</b> The tube must be less than 45° from straight on top of axis 1, and axis 1 roughly tilted and pointed. If the tube hangs further over, the sensors take the wrong side for the top and axis 1 turns the wrong way. Use the − and + buttons for axis 1 below.</p>`;
    const one = hand ? `<p>${hand.ok ? "That is enough. Stand the mount firmly on its legs, with the tube within 45° of straight on top and room for axis 1 to turn." : `${chips.mag ? "Turn the whole mount once round, slowly. Then tip" : "Tip"} it 30° or more forward and 30° back, and hold it still for a second each time.`}</p><p class="dim small">${hand.ok ? `Axis 1 then turns ${TURN}° and back, in about ${Math.round((2 * TURN) / st.cfg.maxrate + 8)} s.` : "Stay away from cars and steel furniture. The picture shows what is still missing."}</p><div class="row"><button id="finishBtn" class="${hand.ok ? "primary" : ""}" ${busy}>${hand.ok ? "Turn axis 1" : "Go on anyway"}</button><button id="dropBtn">Cancel</button></div>`
      : `<p>${c ? `Done on ${when}. This only needs doing again if the sensors or motors are moved, or the direction looks wrong.` : "You move the mount by hand, then axis 1 makes one short turn. It takes about a minute, and only once."}</p>${c && g ? `<p class="${g.grade === "bad" ? "bad" : "dim"} small">${g.text}</p>` : ""}<button id="beginBtn" class="${c ? "" : "primary"}" ${busy}>${c ? "Calibrate again" : "Start calibrating"}</button>`;
    el.innerHTML = `${sensorCard()}${st.place ? "" : '<p class="bad">Set your location first, on the Setup page.</p>'}<p id="senseText">${esc(text)}</p>
      ${cur(1, "Calibrate the sensors", one, c && !hand ? when : "")}
      ${cur(2, "Turn axis 1 upright", `<p>Set up the tripod with axis 1 pointing roughly ${side() < 0 ? "south" : "north"}. The motor then turns axis 1 until the tube is straight on top of it.</p>${near45}<div class="row"><button id="levelBtn" class="primary" ${busy}>Turn axis 1 upright</button><button data-go="3">Skip</button></div><details><summary>It stops a little crooked</summary><p class="dim small">The sensor may sit slightly turned in the casing. Correct axis 1 with its − and + buttons below, by eye or with a level laid across the part that holds the tube, then tell the app once.</p><button id="flatBtn" ${busy}>It is upright now</button></details>`)}
      ${cur(3, "Point the mount", `<p>Tilt and turn the tripod until height and direction are good. The motors stay off meanwhile.</p>${live}<p class="bad small" id="fieldNote" hidden>Something magnetic is close by, so the direction may be wrong. If this stays, calibrate again.</p>${g?.grade === "rough" ? `<p class="dim small">${g.text}</p>` : ""}<button data-go="4" class="primary">Next</button><details><summary>The height is not right</summary><label class="field"><span>Height of axis 1 by a level (degrees)</span><input id="trueAlt" style="max-width:120px" placeholder="${Math.abs(place().lat).toFixed(0)}"></label><div class="row"><button id="altBtn" ${busy}>Correct it</button>${m.taught ? "<button id=\"forgetBtn\">Forget corrections</button>" : ""}</div></details>`)}
      ${cur(4, "Set home", `<p>Move axis 2 with its − and + buttons below until the tube runs along axis 1, pointing at the pole. The sensors cannot see axis 2, so do this by eye or with a mark.</p>${live}<button id="homeBtn" class="primary" ${busy}>Set home here</button><p class="dim small" style="margin-top:8px">Axis 1 first turns upright again if you moved the tripod. For that too, the tube has to be within 45° of straight on top.</p>`, st.status.posKnown ? "set" : "")}
      ${st.model?.q === 2 && !st.status.posKnown && !hand ? '<p class="dim">The mount restarted but still has its star alignment. If its feet have not moved, skip all this and centre one star on the Align tab.</p>' : ""}${demoBox(`<span class="dim small">Move it as you would by hand.</span>${hand ? '<button id="handBtn">Turn and tip it for me</button>' : `<label>Height<input type="range" id="demoAlt" min="-15" max="15" step="0.1" value="${pretend.alt}"></label><label>Direction<input type="range" id="demoAz" min="-40" max="40" step="0.1" value="${pretend.az}"></label>`}`)}`; wire();
    const on1 = (id, fn) => { const b = $(id); if (b) b.onclick = () => attempt(fn, b); };
    el.querySelectorAll("[data-step],[data-go]").forEach((b) => (b.onclick = () => { step = +(b.dataset.step || b.dataset.go); if (step !== 1) hand = null; render.align(); $(".pstep.now")?.scrollIntoView({ block: "nearest" }); }));
    on1("#beginBtn", begin); on1("#finishBtn", finish); on1("#levelBtn", level); on1("#homeBtn", setHome);
    if ($("#dropBtn")) $("#dropBtn").onclick = () => { hand = null; render.align(); };
    on1("#flatBtn", async () => { await learn(() => ({ level: 0 }), "Remembered"); upright = true; step = 3; render.align(); });
    on1("#altBtn", async () => { const v = Number($("#trueAlt").value.trim() || NaN); if (!(Math.abs(v) <= 90)) throw new Error("Enter the height in degrees"); await learn(() => ({ alt: Math.abs(v) * side() }), "Height corrected"); });
    on1("#forgetBtn", async () => { keep({ taught: undefined }); smooth = null; render.align(); });
    if ($("#handBtn")) $("#handBtn").onclick = (e) => attempt(pretend.wave, e.target);
    for (const [id, k] of [["#demoAlt", "alt"], ["#demoAz", "az"]]) if ($(id)) $(id).oninput = (e) => pretend.set(k, +e.target.value);
    if (hand) { move = movingPicture(screen, chips.mag); move(hand.progress(performance.now())); } else if (c && st.place) { move = pointingPicture(screen, { lat: place().lat, mount: mountName(), compass: chips.mag }); if (smooth) { const [w, v] = words(smooth); move(v, w); } } else return "plain";
    follow(); return true;
  }

  // ---------------------------------------------------------------- the card on the Diagnostics page
  function drawDiag() {
    const el = $("#senseDiag"); if (!el) return;
    if (!st.status || st.cfg?.sda === undefined) { el.innerHTML = ""; return; }
    const m = mine(), c = m.cal, busy = run ? "disabled" : "", xyz = (v, d, unitName) => `${v.map((x) => x.toFixed(d)).join(", ")} ${unitName}`, g = gradeCompass(c);
    el.innerHTML = `<div class="card"><h3>Tilt sensor and compass</h3><p>Tilt sensor: <b>${chips?.accel || "not found"}</b>. Compass: <b>${chips?.mag || "not found"}</b>.${chips?.bus?.length ? ` Addresses that answer: ${chips.bus.map((a) => `0x${a.toString(16).padStart(2, "0")}`).join(", ")}.` : ""}${chips?.nopins ? " A motor uses the pins for the sensors, so the mount does not look for any. Choose other pins on the Settings page." : !chips?.bus?.length ? " Nothing answers on the two wires. If sensors are fitted, check power, ground, and that SDA and SCL are not swapped." : chips.accel || chips.mag ? "" : " Something answers, but it is none of the chips that the firmware knows."}</p>
    ${raw ? `<table>${raw.a ? `<tr><td>Tilt x, y, z</td><td>${xyz(raw.a, 3, "g")}</td><td>total ${len(raw.a).toFixed(3)}, should be near 1</td></tr>` : ""}${raw.m ? `<tr><td>Compass x, y, z</td><td>${xyz(raw.m, 1, "µT")}</td><td>total ${len(raw.m).toFixed(0)}${st.place ? `, the Earth alone gives ${field().strength.toFixed(0)}` : ""}</td></tr>` : ""}</table>${raw.clipped ? '<p class="bad">A sensor is at the end of its range, so a magnet is too close.</p>' : ""}` : ""}
    ${compare ? `<p>Switching the motors on moved the compass reading by ${compare.toFixed(1)} µT. The app reads it with the motors off, so this only shows how strong the motors are.</p>` : ""}
    ${c ? `<table><tr><td>Tilt sensor error</td><td>${xyz(c.bias.map((x) => x * 1000), 0, "mg")}</td><td>height good to about ${c.sure.alt.toFixed(1)}°, roll ${c.sure.level.toFixed(1)}°</td></tr>${c.compass ? `<tr><td>Magnetism of the mount</td><td>${xyz(c.compass.off, 0, "µT")}</td><td>direction good to about ${c.sure.az.toFixed(0)}°</td></tr><tr><td>Misfit of the compass</td><td>${(c.compass.scatter * 100).toFixed(1)}%</td><td>direction changed ${c.compass.drift.toFixed(1)}° while axis 1 turned</td></tr>` : ""}</table><p class="${g?.grade === "bad" ? "bad" : ""}">${g ? g.text : ""} From the calibration of ${new Date(m.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.</p>` : ready() ? '<p class="dim">Calibrate on the Align page, under Position, to see how good the readings are.</p>' : ""}
    <div class="row"><button id="rawBtn" ${chips?.accel || chips?.mag ? busy : "disabled"}>Read now</button>${chips?.mag ? `<button id="cmpBtn" ${busy}>Compare with motors on</button>` : ""}<button id="scanBtn" ${busy}>Look for sensors again</button>${m.data ? '<button id="csvBtn">Save the calibration readings</button>' : ""}</div></div>`;
    const on1 = (id, fn) => { const b = $(id); if (b) b.onclick = () => attempt(fn, b); };
    on1("#rawBtn", () => job((alive) => read(25, alive)));
    on1("#cmpBtn", () => job(async (alive) => { const on = await read(25, alive, 1), off = await read(25, alive); compare = len(on.m.map((x, i) => x - off.m[i])); }));
    on1("#scanBtn", async () => { await look(true); drawDiag(); });
    on1("#csvBtn", () => saveText("hadley-sensors.csv", ["kind,axis1_deg,ax_g,ay_g,az_g,mx_uT,my_uT,mz_uT", ...m.data.stills.map((a) => ["still", "", ...a].join(",")), ...m.data.moves.map((s) => ["move", "", ...s.a, ...s.m].join(",")), ...m.data.stops.map((s) => ["axis", s.a1, ...s.a, ...(s.m || [])].join(","))].join("\n")));
  }
  return { look, cancel, position, drawDiag, canLearn, learnFromStars, reset() { run = hand = move = smooth = null; chips = raw = compare = null; step = 0; upright = false; }, busy: () => !!run, live: () => looping, guides: () => ready() && !!st.place, justRead: () => Date.now() - readAt < 5000, sensorCard };
}
