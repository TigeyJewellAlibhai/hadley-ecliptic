// Canon EOS cameras in their "Remote control (EOS Utility)" Wi-Fi mode.
// Canon does not document this. The numbers are those that the open source projects gphoto2 and others found out.
const { EventEmitter } = require("events"), { PtpIp, BUSY, u32 } = require("./ptpip.js");
const OP = { deviceInfo: 0x1001, openSession: 0x1002, closeSession: 0x1003, thumb: 0x100a, part: 0x101b, set: 0x9110, remoteMode: 0x9114, eventMode: 0x9115, events: 0x9116, keepOn: 0x911d, press: 0x9128, release: 0x9129, frame: 0x9153, zoom: 0x9158, zoomAt: 0x9159 };
const PROP = { aperture: 0xd101, shutter: 0xd102, iso: 0xd103, dial: 0xd105, battery: 0xd111, shotsLeft: 0xd11b, target: 0xd11c, quality: 0xd120, liveTo: 0xd1b0, live: 0xd1b1 };
const EV = { added: [0xc181, 0xc1a7, 0xc1b6], value: 0xc189, choices: 0xc18a, off: 0xc18d };
const BULB = [0x04, 0x0c], COMPUTER = 4, HALF = 1, FULL = 2, BOTH = 3, NO_AF = 1, NOT_YET = 0xa102, TO_COMPUTER = 2, SENSOR = [6000, 4000]; // the zoomed part of live view is placed in pixels of the sensor
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Canon counts exposure in eighths of a stop. The camera's own display rounds to these usual values.
const near = (list, v) => list.reduce((a, b) => (Math.abs(Math.log(b / v)) < Math.abs(Math.log(a / v)) ? b : a));
const ISOS = [50, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800, 16000, 20000, 25600, 32000, 40000, 51200, 64000, 80000, 102400, 204800];
const STOPS = [1, 1.1, 1.2, 1.4, 1.6, 1.8, 2, 2.2, 2.5, 2.8, 3.2, 3.5, 4, 4.5, 5, 5.6, 6.3, 6.7, 7.1, 8, 9, 9.5, 10, 11, 13, 14, 16, 18, 19, 20, 22, 25, 27, 29, 32, 36, 38, 40, 45];
const LONG = [30, 25, 20, 15, 13, 10, 8, 6, 5, 4, 3.2, 3, 2.5, 2, 1.6, 1.5, 1.3, 1, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3], PARTS = [4, 5, 6, 8, 10, 13, 15, 20, 25, 30, 40, 45, 50, 60, 80, 90, 100, 125, 160, 180, 200, 250, 320, 350, 400, 500, 640, 750, 800, 1000, 1250, 1500, 1600, 2000, 2500, 3000, 3200, 4000, 5000, 6000, 6400, 8000, 16000];
const seconds = (v) => (BULB.includes(v) || !v ? null : 2 ** ((0x38 - v) / 8));
const label = {
  iso: (v) => (v <= 1 ? "Auto" : String(near(ISOS, 100 * 2 ** ((v - 0x48) / 8)))),
  aperture: (v) => (!v || v === 0xffff || v === 0xb0 ? "None" : `f/${near(STOPS, 2 ** ((v - 8) / 16))}`),
  shutter: (v) => { if (BULB.includes(v)) return "Bulb"; const s = seconds(v); return !s ? "Auto" : s > 0.28 ? `${near(LONG, s)} s` : `1/${near(PARTS, 1 / s)} s`; },
  // One or two files for each picture, each as [16, type, size, compression].
  quality: (hex) => { const b = Buffer.from(hex, "hex"), one = (i) => { const [type, size, squeeze] = [4, 8, 12].map((o) => b.readUInt32LE(i + o)); return type === 6 ? (squeeze === 3 ? "C-RAW" : "RAW") : `JPEG ${{ 0: "L", 1: "M", 2: "S", 5: "M1", 6: "M2", 14: "S1", 15: "S2", 16: "S3" }[size] || size}${squeeze === 2 ? " normal" : ""}`; }; return Array.from({ length: b.readUInt32LE(0) }, (_, i) => one(4 + 16 * i)).join(" + "); },
};
const DIALS = { 0: "P", 1: "Tv", 2: "Av", 3: "M", 4: "B", 5: "A-DEP", 0x14: "Movie", 0x16: "Auto", 9: "Auto" }, BATTERY = { 0: "Low", 1: "50%", 2: "Full", 4: "75%", 5: "25%" };

// The list of changes since the last question: [length, code, ...], up to an empty one.
function* changes(b) {
  for (let at = 0; at + 8 <= b.length; ) {
    const size = b.readUInt32LE(at), code = b.readUInt32LE(at + 4); if (size < 8 || at + size > b.length || (size === 8 && !code)) return;
    yield { code, b: b.subarray(at, at + size) }; at += size;
  }
}
// A picture quality takes 20 or 36 bytes. They are kept as they came.
function* qualities(b, count) { for (let at = 0; count-- && at + 20 <= b.length; ) { const size = 4 + 16 * b.readUInt32LE(at); if (![20, 36].includes(size) || at + size > b.length) return; yield b.toString("hex", at, at + size); at += size; } }
function addedFile({ code, b }) {
  if (b.length < 0x2a) return null;
  const long = code !== 0xc181, wide = code === 0xc1b6, at = wide ? 0x31 : long ? 0x2c : 0x28;
  return { handle: b.readUInt32LE(8), folder: b.readUInt16LE(0x10) === 0x3001, size: b.readUInt32LE(0x1c), name: b.toString(wide ? "utf16le" : "latin1", at).split("\0")[0] };
}
function deviceInfo(b) {
  let at = 0; const n16 = () => b.readUInt16LE((at += 2) - 2), n32 = () => b.readUInt32LE((at += 4) - 4), str = () => { const n = b[at++], s = b.toString("utf16le", at, at + n * 2); at += n * 2; return s.replace(/\0.*$/s, ""); }, list = () => Array.from({ length: n32() }, n16);
  n16(); n32(); n16(); str(); n16(); const ops = list(); for (let i = 0; i < 4; i++) list(); const maker = str(), model = str(); return { ops, maker, model };
}
const REFUSED = { [BUSY]: "The camera is busy. Try again in a moment", 0x200c: "The memory card is full", 0x2013: "The camera has no memory card", 0xa101: "The camera's battery is too low", 0x200e: "The memory card is locked" };

class CanonEos extends EventEmitter { // "change", "photo" ({ handle, name, size }), "closed" (error)
  constructor() { super(); this.link = new PtpIp(); this.values = {}; this.choices = {}; this.model = ""; this.link.on("trace", (op, args, code) => { if (![OP.events, OP.frame].includes(op) || (code !== 0x2001 && code !== NOT_YET && code !== BUSY)) this.emit("trace", `${op.toString(16)} ${args.join(" ")} -> ${code.toString(16)}`); }); this.link.on("closed", (e) => { clearTimeout(this.timer); this.closed = e; this.emit("closed", e); }); }

  async connect(to) {
    await this.link.connect(to);
    await this.patient(() => this.link.ask(OP.openSession, [1])).catch((e) => { if (e.code !== 0x201e) throw e; }); // 201e: still open from before
    const info = deviceInfo(await this.link.ask(OP.deviceInfo)); this.model = info.model; this.ops = info.ops; this.emit("trace", `${info.maker} ${info.model}, operations ${info.ops.map((x) => x.toString(16)).join(" ")}`);
    await this.patient(() => this.link.ask(OP.remoteMode, [1])); await this.patient(() => this.link.ask(OP.eventMode, [1]));
    for (let i = 0; i < 20 && !(this.values.iso !== undefined && this.values.dial !== undefined); i++) { if (i) await sleep(150); await this.look(); }
    // Pictures always go to the card. A camera left by Canon's own program may still want to hand them to the computer only.
    if (this.values.target === COMPUTER) await this.set("target", this.choices.target?.find((v) => v !== COMPUTER) ?? 2).catch(() => {});
    this.emit("trace", `settings ${JSON.stringify(this.values)} choices ${JSON.stringify(this.choices)}`);
    this.woken = Date.now(); this.watch();
  }
  // The camera says "busy" for a moment after many things.
  async patient(fn, ms = 6000) { for (const end = Date.now() + ms; ; ) try { return await fn(); } catch (e) { if (e.code !== BUSY || Date.now() > end) throw e; await sleep(250); } }
  watch() {
    this.timer = setTimeout(async () => {
      try {
        await this.look();
        if (Date.now() - this.woken > 20000) { this.woken = Date.now(); await this.link.ask(OP.keepOn); }
      } catch { /* busy, or closed, which the link reports itself */ }
      if (!this.closed) this.watch();
    }, this.shooting ? 250 : 700);
  }
  async look() {
    let changed = false; const photos = [];
    for (const c of changes(await this.link.ask(OP.events))) {
      if (EV.added.includes(c.code)) { const f = addedFile(c); if (f && !f.folder) photos.push(f); }
      else if (c.code === EV.off) this.link.ask(OP.keepOn).catch(() => {});
      else if ((c.code === EV.value || c.code === EV.choices) && c.b.length >= 16) {
        const id = c.b.readUInt32LE(8), key = Object.keys(PROP).find((k) => PROP[k] === id); if (!key) continue;
        if (c.code === EV.value) { const v = key === "quality" ? [...qualities(c.b.subarray(12), 1)][0] : key === "shotsLeft" || key === "target" ? c.b.readUInt32LE(12) : c.b.readUInt16LE(12); if (v !== undefined) this.values[key] = v; }
        else if (c.b.length >= 20 && c.b.readUInt32LE(12) === 3) { const count = c.b.readUInt32LE(16), body = c.b.subarray(20); this.choices[key] = key === "quality" ? [...qualities(body, count)] : Array.from({ length: Math.min(count, body.length >> 2) }, (_, i) => body.readUInt32LE(i * 4) & 0xffff); }
        else continue;
        changed = true;
      }
    }
    if (changed) this.emit("change");
    for (const f of photos) this.emit("photo", f);
  }
  state() {
    const v = this.values, option = (k) => { const list = this.choices[k] || []; return { value: v[k] === undefined ? null : String(v[k]), label: v[k] === undefined ? "" : label[k](v[k]), list: list.map((x) => ({ value: String(x), label: label[k](x) })) }; };
    return { model: this.model, dial: DIALS[v.dial] ?? (v.dial === undefined ? "" : "Other"), battery: BATTERY[v.battery] ?? "", shotsLeft: v.shotsLeft ?? null, bulb: BULB.includes(v.shutter) || v.dial === 4, seconds: seconds(v.shutter), options: { iso: option("iso"), shutter: option("shutter"), aperture: option("aperture"), quality: option("quality") } };
  }
  async set(key, value) {
    if (!(key in PROP)) throw new Error("Unknown setting");
    if (key !== "target" && !this.choices[key]?.some((x) => String(x) === String(value))) throw new Error("The camera does not offer that now");
    const data = key === "quality" ? Buffer.from(value, "hex") : u32(Number(value));
    try { await this.put(key, data); } catch (e) { throw this.explain(e, "The camera did not take that setting"); }
    this.values[key] = key === "quality" ? value : Number(value); this.emit("change");
  }
  put(key, data) { return this.patient(() => this.link.ask(OP.set, [], Buffer.concat([u32(8 + data.length, PROP[key]), data]))); }

  // Live view: the camera lifts its mirror and sends small pictures, one for each question.
  async startLive() {
    if (this.live) return;
    if (this.ops.length && !this.ops.includes(OP.frame)) throw new Error("This camera does not offer live view over Wi-Fi");
    if (this.values.live === 0) await this.put("live", u32(1)).catch(() => {}); // some cameras refuse this and go on all the same
    this.liveBefore = this.values.liveTo ?? 0;
    try { await this.put("liveTo", u32(TO_COMPUTER)); } catch (e) { throw this.explain(e, "The camera did not start live view. Is Live View shooting turned off in its menu?"); }
    this.live = { zoom: 1, x: 0, y: 0, told: false };
  }
  async stopLive() {
    if (!this.live) return; const zoomed = this.live.zoom !== 1; this.live = null;
    if (zoomed) await this.link.ask(OP.zoom, [1]).catch(() => {});
    await this.put("liveTo", u32(this.liveBefore & ~TO_COMPUTER)).catch(() => {});
  }
  // Answers with { jpeg, zoom, x, y }: x and y are the middle of what is shown, from 0 to 1. Null when there is no picture yet.
  async frame() {
    if (!this.live) return null; let b;
    try { b = await this.link.ask(OP.frame, [0x200000, 0, 0]); } catch (e) { if (e.code === BUSY || e.code === NOT_YET) return null; throw this.explain(e, "Live view stopped"); }
    let jpeg = null; const live = this.live, seen = []; if (!live) return null;
    for (const { code, b: part } of changes(b)) { // parts look like the list of changes: [length, kind, ...]
      seen.push(`${code}:${part.length}`); if ([1, 9, 11].includes(code) && !jpeg) jpeg = part.subarray(8); else if (code === 5 && part.length >= 16) { live.x = part.readUInt32LE(8); live.y = part.readUInt32LE(12); }
    }
    if (live.told !== live.zoom) { live.told = live.zoom; this.emit("trace", `live view, zoom ${live.zoom} at ${live.x},${live.y}, parts ${seen.join(" ")}`); }
    if (!jpeg || jpeg[0] !== 0xff) return null;
    const at = (v, i) => (live.zoom === 1 ? 0.5 : v / SENSOR[i] + 0.5 / live.zoom); return { jpeg, zoom: live.zoom, x: at(live.x, 0), y: at(live.y, 1) };
  }
  async zoomLive(zoom, x = 0.5, y = 0.5) {
    if (!this.live) throw new Error("Start live view first");
    if (![1, 5, 10].includes(zoom) || ![x, y].every(Number.isFinite)) throw new Error("Unknown zoom");
    try { await this.patient(() => this.link.ask(OP.zoom, [zoom])); } catch (e) { throw this.explain(e, "The camera did not zoom"); }
    if (!this.live) return; this.live.zoom = zoom; if (zoom === 1) return;
    const [px, py] = [x, y].map((v, i) => Math.round(Math.max(0, Math.min(1 - 1 / zoom, v - 0.5 / zoom)) * SENSOR[i]));
    await this.patient(() => this.link.ask(OP.zoomAt, [px, py])).then(() => { if (this.live) Object.assign(this.live, { x: px, y: py }); }).catch(() => {}); // then it shows the middle
  }
  explain(e, plain) { return e.code === undefined || typeof e.code === "string" ? e : new Error(REFUSED[e.code] || `${plain} (code ${e.code.toString(16)})`); }

  // Takes one picture and answers when the camera has saved it. hold: seconds to keep the shutter open, for Bulb.
  // stop: a promise. When it is fulfilled, a held shutter closes early. started: called when the exposure begins.
  async shoot({ hold, stop, started }) {
    const bulb = this.state().bulb, exposure = bulb ? hold : seconds(this.values.shutter) || 1; if (bulb && !(hold > 0)) throw new Error("Set how long the shutter stays open");
    this.shooting = true; let saved, lost, timer; const stem = (f) => f.name.replace(/\.\w+$/, "");
    // RAW + JPEG makes two files, and the second one of the picture before can still come in now.
    const photo = new Promise((res, rej) => { saved = (f) => { if (!f.name || stem(f) !== this.lastStem) { this.lastStem = stem(f); res(f); } }; lost = rej; }); photo.catch(() => {});
    this.on("photo", saved); this.once("closed", lost);
    const no = "The camera did not take the picture. Is the dial on M, with a card in the camera?";
    try {
      await this.look().catch((e) => { if (this.closed) throw e; });
      // Never with autofocus: a telescope has none, and a camera that cannot focus does not release.
      if (bulb) {
        await this.patient(() => this.link.ask(OP.press, [BOTH, NO_AF]), 30000); started?.();
        const from = Date.now(); let wait;
        try { await Promise.race([new Promise((r) => (wait = setTimeout(r, hold * 1000))), stop, new Promise((_, rej) => photo.catch(rej))].filter(Boolean)); } finally { clearTimeout(wait); await this.patient(() => this.link.ask(OP.release, [BOTH])); }
        hold = (Date.now() - from) / 1000;
      } else {
        await this.patient(() => this.link.ask(OP.press, [HALF, NO_AF]), 30000);
        try { await this.look().catch(() => {}); await sleep(100); await this.patient(() => this.link.ask(OP.press, [FULL, NO_AF])); started?.(); await this.link.ask(OP.release, [FULL]); }
        finally { await this.patient(() => this.link.ask(OP.release, [HALF])).catch(() => {}); }
      }
      // With noise reduction on, the camera takes a dark picture of the same length before it saves.
      const most = (bulb ? hold : exposure * 2) + 30;
      return await Promise.race([photo, new Promise((_, rej) => (timer = setTimeout(() => rej(new Error(no)), most * 1000)))]);
    } catch (e) { throw this.explain(e, no); } finally { clearTimeout(timer); this.shooting = false; this.off("photo", saved); this.off("closed", lost); }
  }
  thumb(f) { return this.patient(() => this.link.ask(OP.thumb, [f.handle])); }
  // Hands the file over in pieces, so that pictures can be taken in between.
  async *read(f) { for (let at = 0; at < f.size; ) { const part = await this.patient(() => this.link.ask(OP.part, [f.handle, at, Math.min(1 << 20, f.size - at)], null, 30000), 60000); if (!part.length) throw new Error("The camera sent an empty piece"); at += part.length; yield part; } }
  async close() {
    clearTimeout(this.timer); if (this.closed) return;
    const bye = (async () => { await this.stopLive(); await this.link.ask(OP.eventMode, [0]).catch(() => {}); await this.link.ask(OP.remoteMode, [0]).catch(() => {}); await this.link.ask(OP.closeSession).catch(() => {}); })();
    await Promise.race([bye, sleep(2000)]); this.link.end(new Error("Disconnected"));
  }
}
module.exports = { CanonEos, label, changes, OP, PROP };
