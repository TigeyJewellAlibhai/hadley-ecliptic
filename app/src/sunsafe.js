// Keeps the telescope away from the Sun while it is up. The app only knows where the tube points once home is set.
import { separation, sun } from "./astro.js";
import { axesToVec } from "./align.js";

export const KEEP = 25; // degrees to stay away from the Sun
const UP = -1; // the Sun counts as up from a degree below the horizon

// How far the tube would be from the Sun with the axes at these angles.
export const gap = (model, p, sunVec) => separation(axesToVec(model, p.a1, p.a2), sunVec);

// Both axes run at the same speed until each has arrived. True when that crosses the sky close to the Sun. A move that
// starts close to it is fine as long as it only leads away.
export function crosses(model, from, to, sunVec) {
  const d1 = to.a1 - from.a1, d2 = to.a2 - from.a2, far = Math.max(Math.abs(d1), Math.abs(d2)), n = Math.ceil(far);
  let last = gap(model, from, sunVec);
  for (let i = 1; i <= n; i++) {
    const x = (far * i) / n, d = gap(model, { a1: from.a1 + Math.sign(d1) * Math.min(x, Math.abs(d1)), a2: from.a2 + Math.sign(d2) * Math.min(x, Math.abs(d2)) }, sunVec);
    if (d < KEEP && d < last - 1e-6) return true;
    last = d;
  }
  return false;
}

// Places to pass through on the way, so that no part of it comes close to the Sun: none when the direct way is clear,
// null when there is no such way. home2 is the angle of axis 2 with the tube along axis 1, which is always far from the Sun
// on an equatorial mount.
export function detour(model, from, to, sunVec, home2) {
  const ways = [[], [{ a1: to.a1, a2: from.a2 }], [{ a1: from.a1, a2: to.a2 }], [{ a1: from.a1, a2: home2 }, { a1: to.a1, a2: home2 }]];
  return ways.find((way) => { const all = [from, ...way, to]; return all.slice(1).every((p, i) => !crosses(model, all[i], p, sunVec)); }) || null;
}

export function makeSunGuard({ st }) {
  let filter = false, near = false; // near: already said that the tube is close to the Sun
  const danger = () => { if (filter || !st.place) return null; const s = sun(new Date(), st.place); return s.alt > UP ? s.vec : null; };
  const knows = (s) => !!(s?.posKnown && st.model);
  return {
    get filter() { return filter; },
    set filter(on) { filter = on; near = false; },
    danger,
    // True when the Sun is up and the app cannot tell where the tube points, so that it cannot watch over a move.
    blind: () => !filter && (!st.place || !!danger()) && !knows(st.status),
    tooClose: (vec) => { const s = danger(); return !!s && separation(vec, s) < KEEP; },
    // Whether going straight from one pair of axis angles to another is safe. "s" is a status of the mount.
    blocks: (s, to) => { const v = danger(); return !!v && knows(s) && (crosses(st.model, s, to, v) || gap(st.model, to, v) < Math.min(KEEP, gap(st.model, s, v))); },
    route: (s, to) => { const v = danger(); return v && knows(s) ? detour(st.model, s, to, v, st.cfg.home2) : []; },
    // Whether moving by hand at these speeds leads toward a Sun that is close.
    toward: (s, v1, v2) => { const v = danger(), k = Math.max(1, 1 / Math.max(Math.abs(v1), Math.abs(v2), 1e-9)); // at least a degree and a second ahead
      if (!v || !knows(s)) return false; const now = gap(st.model, s, v), next = gap(st.model, { a1: s.a1 + v1 * k, a2: s.a2 + v2 * k }, v); return next < KEEP && next < now; },
    // For every new status: the distance to the Sun when the tube has just come too close, otherwise 0. "again" also reports it when it had been said before.
    check(s, again = false) {
      const v = danger(), d = v && knows(s) ? gap(st.model, s, v) : 180;
      if (d > KEEP + 1) near = false;
      if (d >= KEEP || (near && !again)) return 0;
      near = true; return d;
    },
  };
}
