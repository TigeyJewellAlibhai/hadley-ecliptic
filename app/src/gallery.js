// The pictures on this computer: the Gallery page, and the viewer that the Sky page uses too. camera/gallery.js keeps the files.
export function makeGallery({ $, api, esc, attempt, toast, view }) {
  let folder = "", list = [], ready = false, fresh = null; // fresh: the picture that the camera just took, from before it is on this computer
  const smalls = new Map(), viewers = [], waiting = []; let making = 0;
  const jpegUrl = (data) => URL.createObjectURL(new Blob([data], { type: "image/jpeg" }));
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }), date = (t) => new Date(t).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const entries = () => (fresh && !list.some((e) => e.id === fresh.id) ? [{ ...fresh, id: "", files: [] }, ...list] : list);
  const title = (e) => e.label || e.name, facts = (e) => [e.label && !e.name.includes(e.label) ? e.name : e.label ? e.name.replace(` ${e.label}`, "") : "", clock(e.at), e.shutter, e.iso && `ISO ${String(e.iso).replace(/^ISO /, "")}`, e.files.join(" and ")].filter(Boolean).join(", ");

  // Small versions are made once, from the large picture, and kept. Two at a time, so that the page stays quick.
  function small(e) {
    if (!e.id) return Promise.resolve(e.thumb || ""); const key = `${folder}|${e.id}|${e.at}`;
    if (!smalls.has(key)) { const p = new Promise((done) => waiting.push(() => makeSmall(e.id).catch(() => "").then((url) => { if (!url) smalls.delete(key); done(url); }))); smalls.set(key, p); next(); }
    return smalls.get(key);
  }
  function next() { while (making < 2 && waiting.length) { making++; waiting.shift()().finally(() => { making--; next(); }); } }
  async function makeSmall(id) {
    const r = await api.galleryImage(id, true); if (r.small) return jpegUrl(r.jpeg);
    const image = await createImageBitmap(new Blob([r.jpeg], { type: "image/jpeg" }), { resizeWidth: 400, resizeQuality: "medium" }), c = new OffscreenCanvas(image.width, image.height); c.getContext("2d").drawImage(image, 0, 0); image.close();
    const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.82 }); api.galleryKeep(id, new Uint8Array(await blob.arrayBuffer())).catch(() => {}); return URL.createObjectURL(blob);
  }

  // One picture with its bar. It shows the newest one until the user goes back to an older one. back: what the button at the end does, and its name.
  function viewer(host, back) {
    host.classList.add("viewer");
    host.innerHTML = `<div class="livebar"><span><button data-p="1" title="Older picture" aria-label="Older picture">‹</button><button data-p="-1" title="Newer picture" aria-label="Newer picture">›</button></span><input placeholder="Label" aria-label="Label" maxlength="60" spellcheck="false"><button data-p="folder">Show in folder</button>${back ? `<button data-p="back">${back.name}</button>` : ""}</div><div class="photo"><img alt="" draggable="false"></div><div class="livetext"></div>`;
    const img = $("img", host), box = $(".photo", host), input = $("input", host), text = $(".livetext", host); let at = null, now = null, loaded = "", url = "";
    const v = {
      open(id) { at = id; v.draw(); }, step(n) { const all = entries(), i = all.indexOf(now) + n; if (all[i]) { at = i === 0 ? null : all[i].id; v.draw(); } },
      async draw() {
        const all = entries(); now = (at !== null && all.find((e) => e.id === at)) || all[0] || null; host.classList.toggle("none", !now); const i = all.indexOf(now), wide = host.classList.contains("small");
        $('[data-p="1"]', host).disabled = !all[i + 1]; $('[data-p="-1"]', host).disabled = i <= 0; $('[data-p="folder"]', host).disabled = input.disabled = !now?.id;
        if (document.activeElement !== input) input.value = now?.label || ""; if (!now) { img.removeAttribute("src"); loaded = ""; text.textContent = "Pictures you take show up here"; return; }
        text.textContent = wide ? `${title(now)}, ${clock(now.at)}` : `${facts(now)}${now.id ? "" : now.copying ? ". Copying it to this computer" : ". Only on the camera's card"}`;
        const what = `${folder}|${now.id || now.name}|${now.at}|${now.files.length}|${wide || !now.id ? "small" : "large"}|${now.id ? "" : !!now.thumb}`; if (what === loaded) return; loaded = what; const e = now, still = () => loaded === what;
        box.classList.remove("full"); const first = await small(e); if (!still()) return; if (first) img.src = first; else img.removeAttribute("src"); img.alt = title(e);
        if (wide || !e.id) return;
        try { const r = await api.galleryImage(e.id, false); if (!still()) return; const old = url; img.src = url = jpegUrl(r.jpeg); if (old) URL.revokeObjectURL(old); } catch (x) { if (still()) { text.textContent = x.message; loaded = first ? what : ""; } }
      },
    };
    host.querySelector(".livebar").onclick = (e) => { const p = e.target.dataset.p; if (p === "back") back.go(); else if (p === "folder") attempt(() => api.galleryShow(now.id)); else if (p) v.step(+p); };
    input.onkeydown = (e) => { if (e.key === "Enter") input.blur(); }; input.onchange = () => { const e = now; if (e?.id) attempt(() => api.galleryLabel(e.id, input.value)); };
    // A click shows the picture at full size, at the place of the click, to check the focus.
    img.onclick = (e) => {
      if (host.classList.contains("small")) return; if (box.classList.contains("full")) return box.classList.remove("full");
      const k = Math.min(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight), x = (e.offsetX - img.clientWidth / 2) / k + img.naturalWidth / 2, y = (e.offsetY - img.clientHeight / 2) / k + img.naturalHeight / 2;
      box.classList.add("full"); box.scrollLeft = x - box.clientWidth / 2; box.scrollTop = y - box.clientHeight / 2;
    };
    viewers.push(v); v.draw(); return v;
  }

  // ---- the page
  const page = $("#galleryMain"); let large = null, open = false;
  const seen = new IntersectionObserver((all) => { for (const x of all) if (x.isIntersecting) { seen.unobserve(x.target); const e = list.find((y) => y.id === x.target.dataset.id); if (e) small(e).then((url) => { if (url) x.target.querySelector("img").src = url; else x.target.classList.add("bare"); }); } }, { root: page, rootMargin: "400px" });
  function drawPage() {
    if (!large) {
      page.innerHTML = `<div id="galHead"><h2>Gallery</h2><p></p></div><div id="galGrid"></div><div id="galLarge" hidden></div>`; large = viewer($("#galLarge"), { name: "All pictures", go: () => { open = false; drawPage(); } });
      $("#galGrid").onclick = (e) => { const id = e.target.closest("[data-id]")?.dataset.id; if (id) { open = true; large.open(id); drawPage(); } };
    }
    if (open && !list.length) open = false; page.classList.toggle("one", open); $("#galLarge").hidden = !open; $("#galHead").hidden = $("#galGrid").hidden = open; if (open) return large.draw();
    $("#galHead p").innerHTML = `${list.length ? `${list.length} picture${list.length === 1 ? "" : "s"} in` : "Pictures from the camera are saved in"} ${api.phone ? "the album “Hadley Ecliptic” in the phone's gallery" : esc(folder)}. ${api.phone ? "They are deleted when the app is uninstalled, so share the ones you want to keep." : '<button class="link" id="galOpen">Open the folder</button> <button class="link" id="galPick">Change the folder</button>'}`;
    if (!api.phone) { $("#galOpen").onclick = () => attempt(() => api.cameraFolder()); $("#galPick").onclick = choose; }
    const key = JSON.stringify([folder, list.map((e) => [e.id, e.label, e.files.length])]), grid = $("#galGrid"); if (grid.dataset.key === key) return; grid.dataset.key = key; let day = ""; seen.disconnect();
    grid.innerHTML = list.length ? list.map((e) => { const d = date(e.at), head = d !== day ? `${day ? "</div>" : ""}<h3>${esc(d)}</h3><div class="shotgrid">` : ""; day = d; return `${head}<button data-id="${esc(e.id)}"><img alt=""><b>${esc(title(e))}</b><small>${esc([clock(e.at), e.shutter].filter(Boolean).join(", "))}</small></button>`; }).join("") + "</div>" : ready ? '<p class="empty">No pictures yet. Take one under Camera on the Sky page.</p>' : "";
    grid.querySelectorAll("[data-id]").forEach((b) => seen.observe(b));
  }
  const choose = () => attempt(async () => { if (await api.galleryChoose()) toast("New pictures go to this folder. The ones you have stay where they are."); });
  let reading = false, again = false;
  async function read() {
    if (reading) { again = true; return; } reading = true;
    try { const r = await api.galleryList(); if (r.folder !== folder) { for (const p of smalls.values()) p.then((url) => url.startsWith("blob:") && URL.revokeObjectURL(url)); smalls.clear(); $("#galGrid")?.removeAttribute("data-key"); } folder = r.folder; list = r.list; ready = true; } catch (e) { toast(e.message, true); }
    reading = false; if (again) { again = false; return read(); } viewers.forEach((v) => v.draw()); if (view() === "gallery") drawPage();
  }
  api.onGallery(read); read();
  addEventListener("keydown", (e) => { if (view() !== "gallery" || !open || e.target.tagName === "INPUT") return; if (e.key === "ArrowLeft") large.step(1); else if (e.key === "ArrowRight") large.step(-1); });
  return { draw() { drawPage(); read(); }, viewer, choose, newest(shot) { const key = JSON.stringify(shot); if (key === JSON.stringify(fresh)) return; fresh = shot; viewers.forEach((v) => v.draw()); } };
}
