// Following a satellite, an experiment. The mount gets a new place and speed two or three times a second, and stops
// by itself when they no longer come. Nothing here goes near the Sun, unless the sun filter is on.
import { KEEP } from "./sunsafe.js";
import { D, separation, sun, hourVecToSky, wrap180 } from "./astro.js";
import { axesToVec } from "./align.js";
import { REACH, fromHome, isBeyond } from "./reach.js";
import { look, passes, planPass } from "./satellites.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), DARK = -6;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (v) => v.map((x) => x / Math.hypot(...v));

export function makeFollow({ $, esc, st, link, send, attempt, toast, confirmBox, place, allow, newEnough, guard }) {
  let run = null;
  const clock = (d) => new Date(d).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
  // Where to point at a moment, with the corrections made by hand: "late" seconds along the path, "side" degrees across it.
  function aim(s, t, late, side) {
    const v = look(s, new Date(t + late * 1000), place())?.vec; if (!v || !side) return v;
    const w = look(s, new Date(t + late * 1000 + 1000), place())?.vec, right = unit(cross(v, w));
    return unit(v.map((x, i) => x + right[i] * Math.tan(side * D)));
  }
  const slewTime = (from, to) => Math.max(Math.abs(to.a1 - from.a1), Math.abs(to.a2 - from.a2)) / st.cfg.maxrate + st.cfg.maxrate / st.cfg.accel + 3;
  async function start(s) {
    if (!link.kind) throw new Error("Connect to the mount first");
    if (!st.place) throw new Error("Set your location on the Setup page first");
    if (!newEnough()) throw new Error("Update the mount first. Following needs its newest firmware");
    const now = await send("status");
    if (!now.posKnown) throw new Error("Confirm the start position first, on the Align page");
    if (now.moving && now.state !== "tracking") throw new Error("Wait for the mount to stop");
    const pass = passes(s, new Date(), 24, place())[0];
    if (!pass) throw new Error(`${s.name} does not come above 10° here in the next 24 hours`);
    if (pass.start - Date.now() > 1800000) throw new Error(`${s.name} next rises at ${clock(pass.start)}. Come back within half an hour of that`);
    let from = Math.max(+pass.start, Date.now() + 8000), plan;
    for (let i = 0; i < 4; i++) { plan = planPass(st.model, st.cfg, s, from, +pass.end, place()); if (!plan) break; from = Math.max(+pass.start, Date.now() + 8000 + slewTime(now, plan.pts[0]) * 1000); }
    if (!plan || plan.seconds < 15) throw new Error("This pass is over too soon, or lies outside the mount's travel limits");
    from = plan.pts[0].t;
    if (!guard.filter && plan.sun < KEEP && sun(new Date(from), place()).alt > -1) throw new Error("This pass comes too close to the Sun, so the app will not follow it");
    if (guard.blocks(now, plan.pts[0])) throw new Error("The way to the start of this pass goes too close to the Sun, so the app will not follow it");
    const up = sun(new Date(from), place()).alt, days = (Date.now() - s.epoch) / 86400000, far = plan.pts.some((p) => isBeyond(st.cfg, p.a1)), notes = [
      `The mount turns up to ${plan.fast.toFixed(1)}° a second, about ${Math.round(plan.fast / 0.00418)} times faster than for a star. Make sure that nothing and nobody is in the way.`,
      plan.behind ? `That is about its top speed of ${st.cfg.maxrate}°/s, so it falls behind for around ${plan.behind} s of the pass.` : "", plan.whole ? "" : `After ${plan.seconds} s an axis reaches its travel limit, and the mount stops there.`,
      far ? `Axis 1 turns up to ${Math.max(...plan.pts.map((p) => fromHome(st.cfg, p.a1))).toFixed(0)}° from home. Past ${REACH}° the telescope could hit the mount, so make sure that it has room.` : "",
      st.model.q === 2 ? "" : "The mount is not aligned on stars yet, so it may miss by degrees.", days > 3 ? `The orbit is ${days.toFixed(0)} days old, so it can be early or late by seconds.` : "",
      up > DARK ? (up > -1 && !guard.filter ? "The Sun is up. Keep the tube covered, or be sure of where it points at all times." : "The sky is still bright.") : ""].filter(Boolean);
    if (!(await confirmBox(`Follow ${s.name}?`, `This is an experiment. ${notes.join(" ")} It begins at ${clock(from)} and lasts ${Math.round(plan.seconds / 60) || 1} min. STOP ends it at any time.`, "Follow it"))) return;
    if (Date.now() > from - slewTime(now, plan.pts[0]) * 1000 + 4000) throw new Error("That took a while, so the plan is out of date. Press Follow again");
    const me = (run = { s, late: 0, side: 0, from, end: plan.pts.at(-1).t, text: "Going to the start of the pass", rate: 0 }), alive = () => run === me;
    draw(); if (far) allow();
    try {
      if (now.state === "tracking") { await send("track", { on: 0 }); await sleep(800); if (!alive()) return; }
      await send("axis", { a1: plan.pts[0].a1, a2: plan.pts[0].a2 });
      let started = false;
      while (alive() && Date.now() + me.late * 1000 < me.end) {
        const t = Date.now(), wait = (from - t) / 1000 - me.late;
        if (wait > 0.2) { me.text = `In place. It starts in ${Math.ceil(wait)} s`; if (st.status?.state === "slewing") me.text = `Going to the start of the pass. It starts in ${Math.ceil(wait)} s`; draw(); await sleep(Math.min(300, wait * 1000)); continue; }
        if (started && st.status?.state === "idle" && st.statusAt > started + 1500) throw new Error(st.status.reason === "limit" ? "An axis reached its travel limit" : "The mount stopped");
        // The mount takes a right ascension for "now", and how fast it changes.
        const [a, b, c] = [-500, 0, 500].map((d) => hourVecToSky(aim(s, t + d, me.late, me.side), new Date(t)));
        await send("goto", { ra: b.ra, dec: b.dec, dra: wrap180(c.ra - a.ra) * 3600, ddec: (c.dec - a.dec) * 3600, ttl: 3, ...(started && { go: 1 }) }, { quiet: true, timeout: 1500 });
        started ||= Date.now();
        const l = look(s, new Date(t), place()), q = st.status, off = q?.time && q.ra != null ? separation(axesToVec(st.model, q.a1, q.a2), aim(s, q.time * 1000, me.late, me.side)) : null;
        me.text = `${l.alt.toFixed(0)}° up, ${Math.round(l.range)} km away${l.lit ? "" : ", in the Earth's shadow"}${off == null ? "" : off > 0.5 ? `. Catching up, ${off.toFixed(1)}° behind` : ". On it"}`; draw();
        await sleep(Math.max(50, 400 - (Date.now() - t)));
      }
      if (alive()) toast("The pass is over");
    } finally { if (alive()) { run = null; if (link.kind) await send("stop").catch(() => {}); } draw(); }
  }
  // Ends it without a stop command, because whoever calls this sends the mount something else.
  const cancel = () => { if (run) { run = null; draw(); } };
  function draw() {
    const el = $("#follow"); el.hidden = !run; if (!run) { el.innerHTML = ""; return; }
    if (!el.firstChild) {
      el.innerHTML = `<div><b>Following ${esc(run.s.name)}</b><span id="followText"></span></div><div class="row"><span class="dim">Timing</span><button data-late="-0.5" title="It is behind the middle of the view">Earlier</button><button data-late="0.5" title="It is ahead of the middle of the view">Later</button><span class="dim">Sideways</span><button data-side="-0.1">Left</button><button data-side="0.1">Right</button><span id="followFix" class="dim"></span><button class="stop" id="followStop">Stop following</button></div>`;
      el.onclick = (e) => { const { late, side } = e.target.dataset; if (!run) return; if (late) run.late = +(run.late + +late).toFixed(1); if (side) run.side = +(run.side + +side).toFixed(1); draw(); };
      $("#followStop").onclick = () => { cancel(); attempt(() => send("stop")); };
    }
    $("#followText").textContent = run.text; $("#followFix").textContent = run.late || run.side ? `${run.late > 0 ? "+" : ""}${run.late} s, ${run.side > 0 ? "+" : ""}${run.side}°` : "";
  }
  return { start: (s) => { if (run) throw new Error("Already following"); return start(s); }, cancel, active: () => !!run };
}
