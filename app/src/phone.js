// What a small screen needs: the pages at the bottom, and a panel that opens from there. The looks are in android/phone.css.
export function makePhone({ $, show, dialog, view, tab, credits }) {
  const small = Math.min(screen.width, screen.height) < 600; document.documentElement.classList.toggle("phone", small); if (!small) return { small, side() {}, view() {}, open() {}, shut: () => false };
  const aside = $("#sky aside"), nav = $("nav"), more = document.createElement("button"), MORE = [["camera", "Camera setup"], ["settings", "Settings"], ["diag", "Diagnostics"]];
  document.body.append(nav); more.textContent = "More"; nav.append(more);
  more.onclick = async (e) => { e.stopPropagation(); const v = await dialog(`<h3>More</h3>${MORE.map(([k, t]) => `<button class="choice" data-close="${k}"><b>${t}</b></button>`).join("")}<button class="choice" data-close="about"><b>About this app and credits</b></button><div class="foot"><button data-close="">Close</button></div>`); if (v === "about") credits(); else if (v) show(v); };
  const move = document.createElement("button"); move.dataset.t = "move"; move.textContent = "Move"; $("#sideTabs").append(move); aside.classList.add("shut");
  const open = (yes) => { aside.classList.toggle("shut", !yes); $("#padSky").hidden = tab() !== "move"; document.querySelectorAll("#sideTabs button").forEach((b) => b.classList.toggle("on", yes && b.dataset.t === tab())); };
  // A second tap on the open tab closes the panel, so that the map has the whole screen.
  $("#sideTabs").addEventListener("click", (e) => { const t = e.target.dataset.t; if (t && t === tab() && !aside.classList.contains("shut")) { e.stopPropagation(); open(false); } }, true);
  return { small, side: () => open(true), view: () => { more.classList.toggle("on", MORE.some(([k]) => k === view())); if (view() === "sky") open(!aside.classList.contains("shut")); }, open, shut: () => { const was = !aside.classList.contains("shut"); if (was) open(false); return was; } };
}
