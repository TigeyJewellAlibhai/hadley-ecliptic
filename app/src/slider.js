// A switch that has to be slid over. A tap on it does nothing, so that it cannot be turned on by accident.
export function makeSlider(el, change) {
  const knob = el.querySelector("i"); let on = false, grab = null, at = 0;
  const room = () => el.clientWidth - knob.offsetWidth - 4, put = (x) => { at = Math.min(1, Math.max(0, x)); knob.style.transform = `translateX(${at * room()}px)`; el.style.setProperty("--at", at); };
  const set = (v) => { const was = on; on = v; el.classList.toggle("on", on); el.setAttribute("aria-checked", on); put(on ? 1 : 0); if (was !== on) change(on); };
  el.onpointerdown = (e) => { if (e.button) return; grab = { x: e.clientX, at }; el.setPointerCapture(e.pointerId); el.classList.add("held"); };
  el.onpointermove = (e) => { if (grab) put(grab.at + (e.clientX - grab.x) / room()); };
  const drop = (keep) => { if (!grab) return; grab = null; el.classList.remove("held"); set(keep ? (on ? at > 0.1 : at > 0.9) : on); };
  el.onpointerup = () => drop(true); el.onpointercancel = () => drop(false);
  el.onkeydown = (e) => { const d = { ArrowRight: 0.25, ArrowLeft: -0.25 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); put(at + d); if (at === 1) set(true); else if (at === 0) set(false); };
  el.onblur = () => put(on ? 1 : 0);
  return { set, get on() { return on; } };
}
