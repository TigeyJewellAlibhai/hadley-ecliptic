// The map as a window on the sky: it shows what is behind the phone. Only on Android, where the bridge reads the phone's sensors.
import { D, dot, fromAltAz, toAltAz, mod360, wrap180 } from "./astro.js";

const unit = (v) => v.map((x) => x / Math.hypot(...v));
// a: which way the back and the top of the screen point, as east, north and up. east: how far magnetic north, and any correction, lies east of true north.
export function viewOf(a, east = 0) {
  const nwu = (e, n, u) => unit([n, -e, u]), f = nwu(a[0], a[1], a[2]), up = nwu(a[3], a[4], a[5]), { az, alt } = toAltAz(f);
  return { az: mod360(az + east), alt, roll: Math.atan2(dot(up, fromAltAz(az + 90, 0)), dot(up, fromAltAz(az, alt + 90))) / D };
}
// Steadies a shaking hand, yet follows a quick turn at once.
export function steady(old, a, dt) {
  if (!old) return a; const away = Math.acos(Math.min(1, dot(unit(old.slice(0, 3)), unit(a.slice(0, 3))))) / D + Math.acos(Math.min(1, dot(unit(old.slice(3, 6)), unit(a.slice(3, 6))))) / D;
  const k = 1 - Math.exp(-dt * (4 + 12 * Math.min(1, away / 4))); return a.map((x, i) => (i < 6 ? old[i] + (x - old[i]) * k : x));
}
const compass = (az) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(az / 45) % 8];

// maps: every map that can follow. declination: of the compass here. chosen: the object that is selected on that map, as { name, az }, or null.
export function makeGyro({ api, esc, maps, toast, declination, chosen }) {
  let on = false, held = null, last = 0, off = 0, live = null, text = "", poor = 0;
  const bars = maps.map((map) => {
    const el = document.createElement("div"); el.className = "gyro"; el.innerHTML = '<div class="aimed" hidden><b></b><button data-g="fix" hidden></button></div><button data-g="on" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="3" width="10" height="18" rx="2"/><path d="M2.5 8v8M21.5 8v8"/></svg><span>Follow phone</span></button>';
    el.onclick = (e) => { const g = e.target.closest("[data-g]")?.dataset.g; if (g === "on") toggle(); else if (g === "fix") fix(map); };
    map.c.parentElement.append(el); map.onFree = () => toggle(false); return { map, el };
  });
  // The motors and the steel of a mount pull at the compass. Something that is seen for sure puts it right.
  function fix(map) { const o = chosen(map); if (!o || !live) return; if (o.alt > 80) return toast("That is too high up to correct the compass. Choose something lower", true); off = wrap180(off + o.az - live.az); toast(`Compass corrected on ${o.name}`); }
  function toggle(yes = !on) {
    if (yes === on) return; if (yes && !api.sense(true)) return toast("This phone has no compass and tilt sensor that the app can use", true);
    if (!yes) api.sense(false); on = yes; held = null; poor = 0; api.awake(on);
    for (const { map, el } of bars) { map.following = on; map.view.roll = 0; if (on) map.view.fov = Math.min(map.view.fov, 70); else map.view.alt = Math.max(map.mode === "real" ? 0 : -15, map.view.alt); el.classList.toggle("on", on); el.querySelector("[data-g=on]").setAttribute("aria-pressed", on); el.querySelector(".aimed").hidden = !on; map.draw(); }
    if (on) { last = performance.now(); requestAnimationFrame(turn); }
  }
  function turn(t) {
    if (!on) return; requestAnimationFrame(turn);
    const a = api.attitude(); if (!a || a.length < 7) return; const dt = Math.min(0.2, Math.max(0.001, (t - last) / 1000)); last = t; held = steady(held, a, dt);
    const v = (live = viewOf(held, declination() + off)); poor = a[6] < 2 ? poor + dt : 0;
    for (const { map, el } of bars) {
      if (!map.c.clientWidth) continue; const m = map.view; if (Math.abs(wrap180(m.az - v.az)) * Math.cos(v.alt * D) + Math.abs(m.alt - v.alt) + Math.abs(wrap180((m.roll || 0) - v.roll)) * 0.3 > 0.03) { Object.assign(m, v); map.draw(); }
      const now = `${compass(v.az)} ${Math.round(v.az) % 360}°, ${Math.round(v.alt)}° up${poor > 2 ? ". The compass is unsure: move the phone in a figure of eight" : ""}`; if (now !== text) { text = now; el.querySelector("b").textContent = now; }
      const o = chosen(map), b = el.querySelector("[data-g=fix]"), label = o && o.alt > 0 && Math.hypot(wrap180(o.az - v.az) * Math.cos(v.alt * D), o.alt - v.alt) < 25 ? `${o.name} is really in the middle` : ""; b.hidden = !label; if (b.textContent !== label) b.textContent = label;
    }
  }
  return { toggle, get on() { return on; } };
}
