// The Camera setup page and the Camera tab on the Sky page. Both show the state that the main process sends (camera/index.js).
import { STARTERS, wanted, fits, summary } from "./presets.js";
export function makeCamera({ $, api, esc, store, attempt, toast, confirmBox, dialog, show, view, tabOpen, gallery, tab, target, goTo, aim }) {
  let s = { phase: "off" }, ahead = 0, kinds = [], search = null; // ahead: how far the main process's clock is from this one, close to 0
  const mine = { hold: 60, count: 10, every: 60, save: true, swapped: false, cross: true, large: false, kind: "", host: "", presets: [], preset: "", ...store.get("camera", {}) }, keep = () => store.set("camera", mine);
  const time = (sec) => (sec < 60 ? `${Math.round(sec)} s` : sec < 3600 ? `${Math.floor(sec / 60)} min${Math.round(sec % 60) ? ` ${Math.round(sec % 60)} s` : ""}` : `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min`);
  const manual = () => s.dial === "M", working = () => !!(s.busy || s.run);

  // ---- parts that both places use
  const picker = (key, name) => { const o = s.options[key]; return o.list.length ? `<label><span>${name}</span><select data-set="${key}">${o.list.some((x) => x.value === o.value) ? "" : `<option value="${esc(o.value)}">${esc(o.label)}</option>`}${o.list.map((x) => `<option value="${esc(x.value)}">${esc(x.label)}</option>`).join("")}</select></label>` : ""; };
  const typed = (key, name, low, high) => `<label><span>${name}</span><input type="number" data-own="${key}" min="${low}" max="${high}" step="1" value="${esc(mine[key])}"></label>`;
  const exposure = () => `${manual() ? "" : `<p class="note small">The camera's dial is on ${esc(s.dial || "another mode")}. Turn it to M to choose the exposure here.</p>`}<div class="fields shots">${picker("shutter", "Shutter speed")}${s.bulb ? typed("hold", "Bulb exposure, seconds", 1, 3600) : ""}${picker("iso", "ISO")}${picker("aperture", "Aperture")}${picker("quality", "Saves")}</div>`;
  const presets = () => [...STARTERS, ...mine.presets], own = (p) => mine.presets.includes(p);
  // The preset that all settings agree with now. Several can, and then it is the one chosen last.
  const current = () => { const all = presets().filter((p) => fits(p, s.options, mine)); return all.find((p) => p.id === mine.preset) || all[0]; };
  const presetPicker = () => { const group = (name, list) => (list.length ? `<optgroup label="${name}">${list.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}</optgroup>` : ""); return `<div class="presets"><label><span>Preset</span><select data-preset><option value="" disabled>Your own settings</option>${group("To try, from the Capella pictures", STARTERS)}${group("Saved by you", mine.presets)}</select></label><button data-do="keep">Save as preset</button><button data-do="drop" hidden>Delete</button></div><p class="small dim" data-about></p>`; };
  async function usePreset(p) {
    if (!manual()) throw new Error("Turn the camera's dial to M first"); const w = wanted(p, s.options); if (!w) throw new Error("The camera does not offer these settings now");
    for (const k of ["shutter", "iso"]) if (s.options[k].value !== w[k]) await api.cameraSet(k, w[k]);
    Object.assign(mine, { preset: p.id, count: p.count, every: p.every }, p.shutter === "Bulb" ? { hold: p.hold } : {}); keep(); $("#cameraPane").dataset.key = ""; draw();
  }
  async function keepPreset() {
    const now = { shutter: s.bulb ? "Bulb" : s.options.shutter.label, iso: s.options.iso.label, count: Math.round(+mine.count) || 0, every: +mine.every || 0, ...(s.bulb ? { hold: +mine.hold } : {}) }; let name = "";
    const yes = await dialog(`<h3>Save as preset</h3><p>${esc(summary(now))}</p><div class="fields"><label><span>Name</span><input id="presetName" maxlength="40" spellcheck="false"></label></div><p class="small dim">A preset of yours with the same name is replaced.</p><div class="foot"><button data-close="">Cancel</button><button class="primary" id="presetSave">Save</button></div>`, (d) => {
      const i = $("#presetName", d), save = () => { name = i.value.trim(); if (name) d.close("yes"); else i.focus(); }; $("#presetSave", d).onclick = save; i.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }; i.focus();
    });
    if (yes !== "yes") return; const p = { id: `own-${Date.now()}`, name, ...now }; mine.presets = [...mine.presets.filter((x) => x.name !== name), p]; Object.assign(mine, { preset: p.id, count: p.count, every: p.every }); keep(); draw();
  }
  async function dropPreset() { const p = current(); if (!p || !own(p) || !(await confirmBox(`Delete ${p.name}?`, "The camera's settings stay as they are.", "Delete"))) return; mine.presets = mine.presets.filter((x) => x !== p); keep(); draw(); }
  const saving = () => `<label class="check"><input type="checkbox" data-own="save" ${mine.save ? "checked" : ""}> Save each picture on this computer</label>`;
  const lastPicture = () => `<div class="lastshot" hidden><img alt="The last picture"><div><b></b><small></small></div></div>`;
  const progress = () => `<div class="shotstate" hidden><span></span><div class="bar"><i></i></div></div>`;
  const facts = () => [s.model, s.demo && "demo", s.battery && `battery ${s.battery.toLowerCase()}`, s.shotsLeft != null && `room for ${s.shotsLeft} pictures`].filter(Boolean).join(", ");

  function wire(el) {
    el.querySelectorAll("[data-set]").forEach((b) => (b.onchange = async () => { const k = b.dataset.set, was = s.options[k].value; await attempt(() => api.cameraSet(k, b.value)); if (s.options?.[k].value === was) b.value = was; }));
    el.querySelectorAll("[data-own]").forEach((b) => (b.onchange = () => { mine[b.dataset.own] = b.type === "checkbox" ? b.checked : b.value; keep(); if (b.dataset.own === "save") { api.cameraCopy(mine.save); el.dataset.key = ""; } update(); }));
    el.querySelectorAll("[data-preset]").forEach((b) => (b.onchange = async () => { const p = presets().find((x) => x.id === b.value); b.disabled = true; if (p) await attempt(() => usePreset(p)); b.disabled = false; b.blur(); update(); }));
    const on = (name, fn) => el.querySelectorAll(`[data-do="${name}"]`).forEach((b) => (b.onclick = () => fn(b)));
    on("one", () => attempt(async () => { await aimed(); await api.cameraShoot({ hold: mine.hold }); }));
    on("series", () => attempt(async () => { await aimed(); const r = await api.cameraShoot({ hold: mine.hold, count: mine.count === "" ? 0 : mine.count, every: mine.every || 0 }); if (r) toast(`${r.stopped ? "Stopped. " : ""}${r.done} picture${r.done === 1 ? "" : "s"} taken`); }));
    on("stop", (b) => { b.disabled = true; attempt(() => api.cameraStop()); });
    on("keep", () => attempt(keepPreset)); on("drop", () => attempt(dropPreset)); on("live", (b) => attempt(() => api.cameraLive(!s.live), b)); on("setup", () => show("camera")); on("folder", () => attempt(() => api.cameraFolder())); on("choose", gallery.choose); on("goto", (b) => goTo(b));
  }
  // Fills in what changes all the time, without building the page again, so that an open list or a half typed number stays.
  function update() {
    const t = Date.now() - ahead, b = s.busy, r = s.run;
    let text = "", part = 0;
    if (b && !b.since) text = "Waiting for the camera"; else if (b) { const at = (t - b.since) / 1000, all = b.seconds; part = all ? Math.min(1, at / all) : 0; text = all && at < all ? (all >= 2 ? `Exposing, ${time(at)} of ${time(all)}` : "Exposing") : "Saving"; } else if (r?.next) { text = `Next picture in ${time(Math.max(0, (r.next - t) / 1000))}`; part = 1 - Math.max(0, r.next - t) / (r.every * 1000); } else if (s.copying) text = `Copying ${s.copying} file${s.copying > 1 ? "s" : ""} to this computer`;
    if (r) text = `${r.count ? `${r.done} of ${r.count}` : r.done} taken. ${text}`;
    document.querySelectorAll(".shotstate").forEach((el) => { el.hidden = !text; $("span", el).textContent = text; $(".bar", el).hidden = !b && !r; $("i", el).style.width = `${part * 100}%`; });
    document.querySelectorAll(".lastshot").forEach((el) => { const l = s.last; el.hidden = !l; if (!l) return; const i = $("img", el); i.hidden = !l.thumb; if (l.thumb && i.dataset.of !== l.name) { i.src = l.thumb; i.dataset.of = l.name; } $("b", el).textContent = l.name; $("small", el).textContent = new Date(l.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }); });
    document.querySelectorAll("[data-target]").forEach((el) => { const a = aim(); let o = target(); if (o && a && (a.label === o.name || a.label.startsWith(`${o.name} (`))) o = null; el.hidden = !o && !a; $("span", el).textContent = [a && `The telescope is on ${a.label.replace(/^near /, "a spot near ")}.`, o && `Chosen: ${o.name}`].filter(Boolean).join(" "); $("button", el).hidden = !o || !!o.sat || o.shower !== undefined; });
    document.querySelectorAll("[data-facts]").forEach((el) => (el.textContent = facts()));
    document.querySelectorAll("[data-plan]").forEach((el) => { const n = +mine.count || 0, each = Math.max(+mine.every || 0, (s.bulb ? +mine.hold : s.seconds) || 0); el.textContent = `${n ? `About ${time((n - 1) * each + ((s.bulb ? +mine.hold : s.seconds) || 0))} in all. ` : "Goes on until you stop it. "}${s.bulb || s.seconds ? (each > (+mine.every || 0) ? "The exposure is longer than the interval, so each picture follows as soon as the camera is ready." : "") : ""}`; });
    if (s.options) document.querySelectorAll("[data-set]").forEach((el) => { const v = s.options[el.dataset.set].value; if (document.activeElement !== el || el.dataset.seen !== v) el.value = v; el.dataset.seen = v; el.disabled = !!b; });
    if (s.options) document.querySelectorAll(".presets").forEach((el) => { const p = current(), i = $("select", el); if (document.activeElement !== i) i.value = p?.id || ""; i.disabled = !!b || !manual(); $('[data-do="drop"]', el).hidden = !p || !own(p); $('[data-do="keep"]', el).hidden = !!p; const about = el.nextElementSibling; about.textContent = p ? `${summary(p)}. ${p.note || ""}`.trim() : ""; about.hidden = !p; });
    const tab = $('#sideTabs [data-t="camera"]'), badge = r ? `Camera ${r.done}${r.count ? `/${r.count}` : ""}` : "Camera"; if (tab.textContent !== badge) tab.textContent = badge;
  }

  // ---- live view and the last pictures. On the Camera tab one of them is large and the other small, and a click on the small one swaps them.
  // Elsewhere on the Sky and Align pages live view lies over the map.
  const pane = $("#liveView"), aside = $("#sky aside"), stage = $("#cameraStage"), little = $("#cameraSmall"), photo = document.createElement("div"); let shown = null, turning = false, since = 0;
  const visible = () => s.phase === "ready" && s.live && ["sky", "align"].includes(view());
  const docked = () => s.phase === "ready" && view() === "sky" && tab() === "camera";
  photo.id = "photoView"; const pictures = gallery.viewer(photo, { name: "Open the gallery", go: () => show("gallery") });
  for (const slot of [stage, little]) slot.addEventListener("click", (e) => { if (!e.target.closest(".small")) return; e.stopPropagation(); e.preventDefault(); mine.swapped = !mine.swapped; keep(); drawLive(); }, true);
  const put = (el, slot) => { if (el.parentElement !== slot) slot.append(el); };
  function drawLive() {
    const on = visible(), dock = docked(); aside.classList.toggle("cam", dock); pane.hidden = !on && !dock; pane.classList.toggle("docked", dock); pane.classList.toggle("off", !on);
    if (dock) { little.title = "Click to swap it with the large picture"; put(pane, mine.swapped ? little : stage); put(photo, mine.swapped ? stage : little); pane.classList.toggle("small", mine.swapped); if (photo.classList.toggle("small", !mine.swapped) !== photo.wasSmall) { photo.wasSmall = !mine.swapped; pictures.draw(); } } else { pane.classList.remove("small"); if (on) put(pane, $(`#${view()} .mapwrap`)); }
    if (!on) { shown?.image?.close(); shown = null; }
    if (!on && !dock) return;
    if (!pane.firstChild) {
      pane.innerHTML = `<div class="livebar"><span>${[1, 5, 10].map((z) => `<button data-zoom="${z}">${z}×</button>`).join("")}</span><button data-l="cross" title="Marks the middle of the picture">Cross</button><button data-l="large">Larger</button><button data-l="off">Close</button></div><canvas width="960" height="640"></canvas><div class="liveoff"><button data-l="on">Start live view</button></div><div class="livetext"></div>`;
      $(".liveoff button", pane).onclick = (e) => attempt(() => api.cameraLive(true), e.target);
      pane.querySelector(".livebar").onclick = (e) => { const { zoom, l } = e.target.dataset; if (zoom) zoomTo(+zoom, shown?.x, shown?.y); else if (l === "off") attempt(() => api.cameraLive(false)); else if (l === "cross" || l === "large") { mine[l] = !mine[l]; keep(); drawLive(); paint(); } };
      $("canvas", pane).onclick = (e) => { if (!shown) return; const c = e.target, k = Math.min(c.clientWidth / c.width, c.clientHeight / c.height), fx = (e.offsetX - c.clientWidth / 2) / (c.width * k), fy = (e.offsetY - c.clientHeight / 2) / (c.height * k); if (Math.abs(fx) <= 0.5 && Math.abs(fy) <= 0.5) zoomTo(shown.zoom === 1 ? 5 : shown.zoom, shown.x + fx / shown.zoom, shown.y + fy / shown.zoom); };
    }
    pane.classList.toggle("large", mine.large && !dock); $(".liveoff button", pane).disabled = working(); $('[data-l="large"]', pane).textContent = mine.large ? "Smaller" : "Larger"; $('[data-l="cross"]', pane).classList.toggle("on", mine.cross);
    if (!on) $(".livetext", pane).textContent = s.run ? "Live view is off during a series" : "Live view is off"; else if (!turning) turn();
  }
  const zoomTo = (z, x = 0.5, y = 0.5) => attempt(() => api.cameraZoom(z, x, y));
  function paint() {
    if (!shown?.image) return; const c = $("canvas", pane), g = c.getContext("2d"), { width: w, height: h } = shown.image; if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } g.drawImage(shown.image, 0, 0);
    if (mine.cross) { g.strokeStyle = "rgba(255,90,60,.8)"; g.lineWidth = Math.max(1, w / 700); g.beginPath(); for (const [a, b] of [[0.03, 0.12], [-0.03, -0.12]]) { g.moveTo(w / 2 + a * w, h / 2); g.lineTo(w / 2 + b * w, h / 2); g.moveTo(w / 2, h / 2 + a * w); g.lineTo(w / 2, h / 2 + b * w); } g.stroke(); }
    pane.querySelectorAll("[data-zoom]").forEach((b) => b.classList.toggle("on", +b.dataset.zoom === shown.zoom));
  }
  // Asks for the next picture once the last one is on the screen, so it runs as fast as the Wi-Fi allows and no faster.
  async function turn() {
    turning = true; since = Date.now(); let fails = 0;
    while (visible()) {
      let f = null; try { f = await api.cameraFrame(); fails = 0; } catch (e) { if (++fails > 4) { if (visible()) { toast(e.message, true); api.cameraLive(false).catch(() => {}); } break; } }
      const image = f && (await createImageBitmap(new Blob([f.jpeg], { type: "image/jpeg" })).catch(() => null));
      if (image) { shown?.image?.close(); shown = { ...f, image }; since = Date.now(); paint(); }
      $(".livetext", pane).textContent = s.busy ? "Taking a picture. Live view waits." : Date.now() - since > 2500 ? "Waiting for the camera" : !shown ? "Starting" : pane.classList.contains("small") ? "Live view" : shown.zoom === 1 ? "Click a star to zoom in on it" : "Click to move there";
      if (!image) await new Promise((r) => setTimeout(r, 120));
    }
    turning = false; if (visible()) drawLive();
  }

  // ---- the tab on the Sky page
  function drawTab() {
    const el = $("#cameraPane"); if (el.dataset.key === key()) return; el.dataset.key = key();
    if (s.phase !== "ready") { el.innerHTML = `<p class="empty">${s.phase === "connecting" ? "Connecting to the camera…" : "Connect a camera to take pictures from here."}</p><div class="row"><button class="${s.phase === "off" ? "primary" : ""}" data-do="setup">Camera setup</button></div>`; return wire(el); }
    el.innerHTML = `${working() ? `${progress()}<button class="stop wide" data-do="stop">Stop taking pictures</button>` : `${progress()}<button class="primary wide" data-do="one">Take a picture</button>`}
      <p class="small" data-target hidden><span></span> <button class="link" data-do="goto">Go to it</button></p>
      ${working() ? "" : `${presetPicker()}${exposure()}<h3>At intervals</h3><div class="fields shots">${typed("count", "Pictures, 0: no end", 0, 9999)}${typed("every", "Every, seconds", 0, 86400)}</div><p class="small dim" data-plan></p><button class="wide" data-do="series">Start the series</button>`}
      ${saving()}<p class="small dim"><span data-facts></span>. <button class="link" data-do="setup">Camera setup</button></p>`;
    wire(el);
  }

  // ---- the page
  function drawPage() {
    const el = $("#cameraMain"); if (el.dataset.key === key()) return; el.dataset.key = key();
    const top = `<h2>Camera setup</h2><p>Take pictures from this computer, over the camera's own Wi-Fi.</p>`;
    if (s.phase === "ready") {
      el.innerHTML = `${top}<div class="card"><div class="row"><div class="grow"><h3>Connected</h3><div class="dim" data-facts></div></div><button id="camOff">Disconnect</button></div></div>
        <div class="card"><h3>Shooting</h3>${exposure()}${saving()}<p class="small dim">Pictures are always on the camera's card too. ${mine.save ? `This computer saves them in ${esc(s.folder)}, in a folder for each day, and shows them in the Gallery. When the telescope is on or near an object, its name becomes the label. RAW files take a while over Wi-Fi. ` : ""}${api.phone ? "Series go on while the phone is locked." : '<button class="link" data-do="folder">Open the folder</button> <button class="link" data-do="choose">Change the folder</button>'}</p></div>
        <div class="card"><h3>Try it</h3><div class="row">${working() ? '<button class="stop" data-do="stop">Stop taking pictures</button>' : '<button class="primary" data-do="one">Take a test picture</button>'}<button id="toSky">Go to the Sky page</button></div>${progress()}${lastPicture()}<p class="small dim">Single pictures and series are under Camera on the Sky page. The app never uses autofocus, so focus with the telescope's focuser.</p></div>`;
      wire(el); $("#camOff").onclick = async (e) => { if (working() && !(await confirmBox("Disconnect the camera?", "It is still taking pictures. The series ends.", "Disconnect"))) return; attempt(() => api.cameraDisconnect(), e.target); };
      $("#toSky").onclick = () => { tabOpen("camera"); show("sky"); }; return;
    }
    const step = (n, title, body) => `<div class="step"><div class="num">${n}</div><div><h3>${title}</h3>${body}</div></div>`, going = s.phase === "connecting";
    el.innerHTML = top + step(1, "Choose the camera", `<div class="fields"><label><span>Camera</span><select id="camKind">${kinds.map((k) => `<option value="${esc(k.id)}" ${k.id === mine.kind ? "selected" : ""}>${esc(k.name)}</option>`).join("")}</select></label></div><p class="small dim">More cameras can be added later. No camera at hand? <button class="link" id="camDemo">Try the demo camera</button></p>`)
      + step(2, "Prepare the camera", `<ol><li>Put a memory card in and turn the dial to <b>M</b>.</li><li>In the menu, turn Wi-Fi on. Set Auto power off to Disable, or it leaves the connection when it sleeps.</li><li>Open <b>Wi-Fi/Bluetooth connection</b>, then <b>Remote control (EOS Utility)</b>, then <b>Add a device to connect to</b>.</li><li>The camera shows the name and password of its own Wi-Fi. Leave it on that screen.</li></ol><p class="small dim">The names can differ a little on your camera. If its menu has "Release shutter w/o lens", turn that on, because a telescope does not count as a lens.</p>`)
      + step(3, "Join the camera's Wi-Fi", `<p>On this computer, choose the camera's network and type its password. Then press <b>OK</b> on the camera, so that it waits for the computer.</p>${api.phone ? "<p>Android may say that this network has no internet. Choose to stay connected to it.</p>" : ""}${api.windows || api.phone ? '<button id="camWifi">Open Wi-Fi settings</button>' : ""}<p class="small dim">That network has no internet. The mount is on Bluetooth and stays connected, and the map works without internet. The camera can also join your home Wi-Fi instead. Its own menu calls that switching the network.</p>`)
      + step(4, "Connect", `<div id="camFound"></div><div class="row"><button class="${going ? "" : "primary"}" id="camFind" ${going ? "disabled" : ""}>Look for the camera</button></div>
        <div class="fields"><label><span>Or type its address, often 192.168.1.2</span><input id="camHost" value="${esc(mine.host)}" placeholder="192.168.1.2" spellcheck="false" ${going ? "disabled" : ""}></label></div><div class="row"><button id="camGo" ${going ? "disabled" : ""}>Connect to this address</button>${going ? '<button id="camCancel">Cancel</button>' : ""}</div>
        ${going ? '<p class="note">Connecting. If the camera asks, choose OK there.</p>' : ""}${api.phone ? "" : '<p class="small dim">Windows may ask whether the app may use the network. Allow it, for private and public networks, or it cannot find the camera.</p>'}`);
    drawFound(); wire(el);
    const kind = () => $("#camKind").value, join = (host, btn) => attempt(async () => { mine.kind = kind(); try { await api.cameraConnect(kind(), host); } catch (e) { if (/was cancelled/.test(e.message)) return; throw e; } mine.host = host; keep(); toast("Camera connected"); }, btn);
    $("#camDemo").onclick = () => attempt(() => api.cameraDemo(kind())); if ($("#camWifi")) $("#camWifi").onclick = () => attempt(() => api.openSettings("network-wifi"));
    $("#camGo").onclick = () => join($("#camHost").value.trim() || "192.168.1.2"); if ($("#camCancel")) $("#camCancel").onclick = () => attempt(() => api.cameraDisconnect());
    $("#camFind").onclick = async () => {
      search = "busy"; drawFound(); const found = await attempt(() => api.cameraFind()); search = found || null;
      if (found?.length === 1 && s.phase === "off" && view() === "camera") return join(found[0]);
      drawFound();
    };
    el.querySelector("#camFound").onclick = (e) => { const h = e.target.closest("[data-host]")?.dataset.host; if (h) join(h); };
  }
  function drawFound() {
    const el = $("#camFound"); if (!el) return; const busy = search === "busy"; $("#camFind").disabled = busy || s.phase === "connecting";
    el.innerHTML = busy ? '<p class="dim">Looking for the camera…</p>' : !search ? "" : search.length ? search.map((h) => `<button class="choice" data-host="${esc(h)}"><b>Camera</b><small>${esc(h)}</small></button>`).join("") : "<p>No camera found. Is this computer on the camera's Wi-Fi, and does the camera say that it waits for the computer? You can also type the address that the camera shows.</p>";
  }

  // What the pages are built from. As long as it stays the same, only update() runs.
  const key = () => JSON.stringify([s.phase, s.demo, s.dial, s.bulb, working(), !!s.run, mine.save, mine.presets.map((p) => p.id), s.folder, s.phase === "ready" && Object.values(s.options).map((o) => [o.list.length, o.list.some((x) => x.value === o.value)]), kinds.length]);
  // The name of what the telescope is on goes along with each picture.
  let told = "null"; const aimed = () => { const a = s.phase === "ready" ? aim() : null, now = JSON.stringify(a); if (now === told) return; told = now; return api.cameraAim(a).catch(() => {}); };
  function draw() { if (view() === "camera") drawPage(); if (view() === "sky" && !$("#cameraPane").hidden) drawTab(); drawLive(); update(); }
  api.onCamera((n) => { ahead = Date.now() - n.now; const was = s.phase; s = n; if (was !== s.phase) search = null; gallery.newest(s.last && { ...s.last, copying: mine.save }); draw(); });
  api.onCameraLost((text) => toast(text, true));
  api.cameraKinds().then((k) => { kinds = k; draw(); }); api.cameraState().then((n) => { s = n; draw(); });
  api.cameraCopy(mine.save); setInterval(() => { if (working()) update(); }, 250); setInterval(() => { if (s.phase !== "ready") return; aimed(); update(); }, 2000);
  return { draw, update };
}
