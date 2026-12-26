// The large pictures on the Position screen while sensors are fitted: how the mount stands now against how it should.
import { D, wrap180 } from "./astro.js";

const f = (x) => x.toFixed(1), at = (c, a, r) => [c[0] + r * Math.cos(a * D), c[1] - r * Math.sin(a * D)];
const line = (a, b, cls, w) => `<path class="${cls}" ${w ? `stroke-width="${w}"` : ""} d="M${f(a[0])} ${f(a[1])}L${f(b[0])} ${f(b[1])}"/>`;
const text = (x, y, s, cls = "", anchor = "middle", id = "") => `<text ${id ? `data-t="${id}"` : ""} class="${cls}" x="${x}" y="${y}" text-anchor="${anchor}">${s}</text>`;
const arcPath = (c, r, a, b) => { const p = at(c, a, r), q = at(c, b, r); return `M${f(p[0])} ${f(p[1])}A${r} ${r} 0 0 ${b > a ? 0 : 1} ${f(q[0])} ${f(q[1])}`; };

const A = [235, 335], B = [705, 178], C = [705, 455]; // where the mount turns in each picture

// Pictures for pointing the mount. Returns a function that moves them.
export function pointingPicture(el, { lat, mount, compass }) {
  const south = lat < 0, up = Math.abs(lat), gem = mount === "gem", tip = at(A, up, 285);
  const body = `${line(A, [A[0] + 78, A[1]], "body", 46)}${gem ? line([A[0] + 84, A[1] - 62], [A[0] + 84, A[1] + 23], "body", 40) : ""}${line([A[0] - 20, A[1] - (gem ? 82 : 0)], [A[0] + 195, A[1] - (gem ? 82 : 0)], "tube", 42)}${line(A, [A[0] + 270, A[1]], "axis")}`;
  el.innerHTML = `<svg viewBox="10 10 970 600" role="img" aria-label="Live height, direction and roll of the mount">
    ${text(40, 40, "Height", "h", "start")}${text(40, 62, south ? "from the west, south is on the right" : "from the east, north is on the right", "d", "start")}
    ${line([30, 560], [520, 560], "ground")}${[150, 235, 320].map((x) => line([A[0], A[1] + 30], [x, 560], "leg", 7)).join("")}
    ${line(A, [A[0] + 255, A[1]], "guide")}${line(A, tip, "goal")}${text(Math.min(tip[0], 470), tip[1] - 10, `${up.toFixed(1)}°, your latitude`, "g")}
    <path class="angle" data-g="arc"/><g data-g="tilt">${body}</g>
    ${text(40, 118, "", "live", "start", "alt")}${text(40, 146, "", "do", "start", "altDo")}
    ${text(560, 40, "Direction", "h", "start")}${text(560, 62, "from above", "d", "start")}
    <circle class="ring" cx="${B[0]}" cy="${B[1]}" r="92"/>${(south ? ["S", "W", "N", "E"] : ["N", "E", "S", "W"]).map((s, i) => text(B[0] + [0, 76, 0, -76][i], B[1] + [-114, 5, 84, 5][i], s, i ? "d" : "a")).join("")}
    ${line([B[0], B[1] - 92], [B[0], B[1] - 108], "goal")}
    <g data-g="az">${line([B[0], B[1] + 44], [B[0], B[1] - 40], "tube", 26)}${line([B[0], B[1] - 44], [B[0], B[1] - 88], "axis")}</g>
    ${text(820, 160, compass ? "" : "No compass", "live", "start", "az")}${text(820, 186, compass ? "" : "Use Polaris or a map", "do", "start", "azDo")}
    ${text(560, 330, "Roll of axis 1", "h", "start")}${text(560, 352, `from behind, looking ${south ? "south" : "north"}`, "d", "start")}
    ${line([C[0], C[1] - 88], [C[0], C[1] + 104], "goal")}
    <g data-g="roll">${gem ? `${line(C, [C[0], C[1] - 34], "body", 34)}<circle class="body" cx="${C[0]}" cy="${C[1]}" r="24"/><circle class="tubeend" cx="${C[0]}" cy="${C[1] - 58}" r="25"/>` : `<circle class="body" cx="${C[0]}" cy="${C[1]}" r="42"/><circle class="tubeend" cx="${C[0]}" cy="${C[1]}" r="27"/>${line([C[0], C[1] - 42], [C[0], C[1] - 70], "axis")}`}</g>
    ${text(820, 440, "", "live", "start", "roll")}${text(820, 466, "", "do", "start", "rollDo")}
  </svg>`;
  const g = (k) => el.querySelector(`[data-g="${k}"]`), t = (k, s, ok) => { const x = el.querySelector(`[data-t="${k}"]`); if (x.textContent !== s) x.textContent = s; x.classList.toggle("ok", !!ok); };
  let goal = null, now = null, last = 0, running = false;
  const glide = (time) => {
    if (!el.isConnected || !el.querySelector("svg")) { running = false; return; }
    const k = Math.min(1, (time - last) / 90); last = time; let far = 0;
    for (const i of ["alt", "az", "roll"]) if (goal[i] != null) { const d = wrap180(goal[i] - (now[i] ?? goal[i])); now[i] = (now[i] ?? goal[i]) + d * k; far = Math.max(far, Math.abs(d)); }
    g("tilt").setAttribute("transform", `rotate(${(-now.alt).toFixed(2)} ${A.join(" ")})`); g("arc").setAttribute("d", arcPath(A, 225, 0, now.alt));
    g("az").setAttribute("transform", `rotate(${(now.az ?? 0).toFixed(2)} ${B.join(" ")})`); g("roll").setAttribute("transform", `rotate(${now.roll.toFixed(2)} ${C.join(" ")})`);
    if (far > 0.02) requestAnimationFrame(glide); else running = false;
  };
  // s: { alt, az, roll } in degrees. alt: height of the end at the pole. az: null hides it. roll: clockwise from behind.
  return (s, words) => {
    goal = s; now ??= { ...s };
    g("az").style.opacity = s.az == null ? 0.25 : 1; for (const [k, [value, what, ok]] of Object.entries(words)) { t(k, value, ok); t(`${k}Do`, what, ok); }
    if (!running) { running = true; last = performance.now(); requestAnimationFrame(glide); }
  };
}

// Pictures for the calibration by hand: which directions it has been turned to, and how far it was tipped.
export function movingPicture(el, compass) {
  const wedge = (i) => { const c = [270, 300], a = 90 - i * 30, p = at(c, a - 1.5, 150), q = at(c, a - 28.5, 150), r = at(c, a - 28.5, 105), s = at(c, a - 1.5, 105); return `<path class="wedge" data-w="${i}" d="M${f(p[0])} ${f(p[1])}A150 150 0 0 1 ${f(q[0])} ${f(q[1])}L${f(r[0])} ${f(r[1])}A105 105 0 0 0 ${f(s[0])} ${f(s[1])}Z"/>`; };
  const tip = [690, 380], mark = (a) => line(at(tip, 90 + a, 170), at(tip, 90 + a, 190), "goal");
  el.innerHTML = `<svg viewBox="10 10 970 600" role="img" aria-label="Progress of the calibration by hand">
    ${compass ? `${text(270, 90, "Turn it all the way round", "h")}${text(270, 112, "slowly, standing on level ground", "d")}${[...Array(12)].map((_, i) => wedge(i)).join("")}${text(270, 308, "", "live", "middle", "yaw")}` : ""}
    ${text(690, 90, "Tip it forward and back", "h")}${text(690, 112, "30° or more each way, and hold it still for a second", "d")}
    <path class="ring" d="${arcPath(tip, 180, 150, 30)}"/>${mark(30)}${mark(-30)}<path class="angle wide" data-g="lo"/><path class="angle wide" data-g="hi"/>
    <g data-g="needle">${line(tip, [tip[0], tip[1] - 160], "tube", 14)}</g>${line([570, 392], [810, 392], "ground")}
    ${text(690, 432, "", "live", "middle", "tip")}${text(690, 460, "", "do", "middle", "tipDo")}
  </svg>`;
  const q = (s) => el.querySelector(s), set = (k, s) => { const x = q(`[data-t="${k}"]`); if (x && x.textContent !== s) x.textContent = s; };
  return ({ sectors, back, forth, tilt, still }) => {
    el.querySelectorAll(".wedge").forEach((w) => w.classList.toggle("ok", sectors.has(+w.dataset.w))); set("yaw", `${Math.round((sectors.size / 12) * 100)}%`);
    q('[data-g="needle"]').setAttribute("transform", `rotate(${tilt.toFixed(1)} ${tip.join(" ")})`);
    q('[data-g="hi"]').setAttribute("d", arcPath(tip, 180, 90, 90 - Math.max(0.1, forth))); q('[data-g="lo"]').setAttribute("d", arcPath(tip, 180, 90, 90 + Math.max(0.1, back)));
    set("tip", `${back.toFixed(0)}° and ${forth.toFixed(0)}°`); set("tipDo", still ? "Got it, move on" : "");
  };
}
