// The time slider on the Sky page: looks up to 12 hours ahead. It only changes what the page shows. The mount always works with the real time.
export const AHEAD = 720; // minutes
export const STEPS = [[1, "1 min"], [10, "10 min"], [60, "1 h"]];
export const snap = (min, step) => Math.max(0, Math.min(AHEAD, Math.round(min / step) * step));
export const nudge = (min, step, way) => Math.max(0, Math.min(AHEAD, min + step * way));
export const aheadText = (min) => [Math.floor(min / 60) && `${Math.floor(min / 60)} h`, min % 60 && `${min % 60} min`].filter(Boolean).join(" ") || "0 min";

const clock = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const clockText = (d, today = new Date()) => (d.toDateString() === today.toDateString() ? clock(d) : `${d.toLocaleDateString([], { weekday: "short" })} ${clock(d)}`);

// "change" is called whenever the time shown jumps.
export function makeTimebar(el, change) {
  let min = 0, step = 10, held = false;
  // The details open above the slider, so that it stays under the pointer while it is dragged.
  el.innerHTML = `<div class="more"><div class="when"><b></b><span></span></div><div class="stepper"><button data-way="-1" aria-label="One step back">−</button><span role="group" aria-label="Step">${STEPS.map(([v, t]) => `<button data-step="${v}">${t}</button>`).join("")}</span><button data-way="1" aria-label="One step ahead">+</button></div><button class="real">Back to real time</button><div class="hours" aria-hidden="true">${[0, 3, 6, 9, 12].map((h) => `<span>${h ? `+${h} h` : "Now"}</span>`).join("")}</div></div><div class="slim"><input type="range" min="0" max="${AHEAD}" step="1" value="0" aria-label="Look ahead in time" title="Drag to see the sky up to 12 hours ahead"><span></span></div>`;
  const q = (s) => el.querySelector(s), range = q("input"), date = () => new Date(Date.now() + min * 60000);
  const draw = () => {
    const open = min > 0 || held, t = clockText(date()); el.classList.toggle("open", open);
    q(".when b").textContent = t; q(".when span").textContent = min ? `${aheadText(min)} ahead` : "Real time"; q(".slim span").textContent = open ? "" : `Now, ${t}`;
    range.value = min; range.style.setProperty("--at", `${(min / AHEAD) * 100}%`); range.setAttribute("aria-valuetext", min ? `${aheadText(min)} ahead, ${t}` : "Real time");
    el.querySelectorAll("[data-step]").forEach((b) => { b.classList.toggle("on", +b.dataset.step === step); b.setAttribute("aria-pressed", +b.dataset.step === step); });
    q("[data-way='-1']").disabled = min <= 0; q("[data-way='1']").disabled = min >= AHEAD;
  };
  const set = (v) => { const was = min; min = v; draw(); if (was !== v) change(); };
  range.onpointerdown = () => (held = true);
  range.oninput = () => set(snap(+range.value, step));
  // Back at the start, it closes only once it is let go.
  range.onpointerup = range.onpointercancel = range.onblur = () => { held = false; draw(); };
  range.onkeydown = (e) => { const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (way) { e.preventDefault(); set(nudge(min, step, way)); } };
  el.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.step) { step = +b.dataset.step; draw(); } else if (b.dataset.way) set(nudge(min, step, +b.dataset.way)); else set(0); };
  draw();
  return { draw, date, reset: () => set(0), get ahead() { return min; } };
}
