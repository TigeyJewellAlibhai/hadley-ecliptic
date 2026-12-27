// The camera as the window sees it: connecting, settings, single pictures, series and copies on this computer.
// To add a camera, give it a line in CAMERAS. A driver offers connect, state, set, shoot, thumb, read and close, as canon-eos.js does.
const fs = require("fs"), path = require("path"), crypto = require("crypto"), { EventEmitter } = require("events");
const { CanonEos } = require("./canon-eos.js"), { Gallery } = require("./gallery.js");
const CAMERAS = { "eos-250d": { name: "Canon EOS 250D (Rebel SL3, 200D II)", driver: CanonEos } };
const day = (t) => `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
const number = (v, low, high, what) => { const n = Number(v); if (!Number.isFinite(n) || n < low || n > high) throw new Error(`${what} has to be between ${low} and ${high}`); return n; };

class Camera extends EventEmitter { // "state" with all that there is to show
  // file: where the pairing and the chosen folder are kept. folder: where pictures go when none is chosen. thumbs: where small versions are kept.
  constructor({ file, folder, thumbs = path.join(path.dirname(file), "thumbs") }) { super(); this.file = file; this.gallery = new Gallery({ folder: this.kept().folder || folder, thumbs }); this.reset(); this.last = null; this.aim = null; this.copy = true; }
  kept() { try { return JSON.parse(fs.readFileSync(this.file, "utf8")) || {}; } catch { return {}; } }
  keepAlso(facts) { fs.writeFileSync(this.file, JSON.stringify({ ...this.kept(), ...facts })); }
  setFolder(folder) { if (this.copying) throw new Error("Wait until the pictures are copied"); fs.mkdirSync(folder, { recursive: true }); fs.accessSync(folder, fs.constants.W_OK); this.gallery.folder = folder; this.keepAlso({ folder }); this.tell(); this.gallery.emit("change"); }
  reset() { this.cam = null; this.phase = "off"; this.busy = null; this.run = null; this.copying = 0; this.copies = Promise.resolve(); this.live = false; clearTimeout(this.unwatched); }
  state() { return { phase: this.phase, demo: !!this.demo, ...(this.phase === "ready" ? this.cam.state() : {}), busy: this.busy, run: this.run && { ...this.run }, live: this.live, copying: this.copying, last: this.last, folder: this.gallery.folder, now: Date.now() }; }
  tell() { this.emit("state", this.state()); }

  // What was said since the last time of connecting, in camera.log next to the pairing. It is there to find out why something does not work.
  log(text) { try { fs.appendFileSync(this.file.replace(/\.json$/, ".log"), `${new Date().toISOString()} ${text}\n`); } catch { /* the log is not worth an error */ } }

  // The camera remembers this computer by a number and a name, so both stay the same.
  identity() {
    try { const g = Buffer.from(this.kept().guid, "hex"); if (g.length === 16) return g; } catch { /* the first time */ }
    const guid = crypto.randomBytes(16); this.keepAlso({ guid: guid.toString("hex") }); return guid;
  }
  async connect({ kind, host, port, demo }) {
    if (this.phase !== "off") throw new Error("Disconnect the camera first");
    if (!CAMERAS[kind]) throw new Error("This app does not know that camera");
    if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(host || "")) throw new Error("Type the camera's address as four numbers, such as 192.168.1.2");
    this.demo = demo; this.last = null; this.phase = "connecting"; this.tell();
    fs.rmSync(this.file.replace(/\.json$/, ".log"), { force: true }); this.log(`${kind} at ${host}`);
    const guid = this.identity(), end = Date.now() + 8000;
    for (;;) {
      const cam = (this.cam = new CAMERAS[kind].driver()), mine = () => this.cam === cam;
      cam.on("trace", (x) => this.log(x)); cam.on("closed", (e) => this.log(`closed: ${e.message}`)); cam.on("change", () => mine() && this.phase === "ready" && this.tell()); cam.on("photo", (f) => this.log(`file ${f.name}, ${f.size} bytes`)); cam.on("photo", (f) => mine() && this.keep(cam, f));
      cam.on("closed", (e) => { if (!mine() || this.phase !== "ready") return; this.quit?.(); this.reset(); this.tell(); this.emit("lost", `The camera is gone: ${/closed the connection|ECONNRESET/.test(e.message) ? "it closed the connection" : "it stopped answering"}. Check it before you go on`); });
      try { await cam.connect({ host, port, guid, name: "Hadley Ecliptic" }); if (!mine()) throw new Error("Cancelled"); break; } catch (e) {
        cam.close(); if (!mine()) throw new Error("Connecting was cancelled");
        // Just after a connection has ended, a camera needs a few seconds before it takes a new one.
        if (["ECONNREFUSED", "ECONNRESET"].includes(e.code) && Date.now() < end) { await new Promise((r) => setTimeout(r, 1000)); if (mine()) continue; throw new Error("Connecting was cancelled"); }
        this.reset(); this.tell();
        if (["ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "EHOSTDOWN"].includes(e.code)) throw new Error(`No camera answers at ${host}. Is this computer on the camera's Wi-Fi, and does the camera wait for EOS Utility?`);
        if (e.refused) throw new Error("The camera refused. Choose \"Add a device to connect to\" on the camera, then connect again");
        throw e;
      }
    }
    this.phase = "ready"; this.tell();
  }
  async disconnect() { const cam = this.cam; if (!cam) return; this.quit?.(); if (this.busy?.hold) await Promise.race([this.shot?.catch(() => {}), new Promise((r) => setTimeout(r, 3000))]); this.reset(); this.tell(); await cam.close(); }
  ready() { if (this.phase !== "ready") throw new Error("Connect the camera first"); return this.cam; }
  async set(key, value) { if (this.busy) throw new Error("Wait for the picture to finish"); await this.ready().set(key, value); }

  // Live view. The window asks for one picture after the other, and when it stops asking, live view ends to spare the battery.
  async liveOn() { const cam = this.ready(); if (this.busy) throw new Error("Wait for the picture to finish"); await cam.startLive(); if (this.cam !== cam) return; this.live = true; this.watched(cam); this.tell(); }
  async liveOff() { const cam = this.cam; clearTimeout(this.unwatched); if (!this.live) return; this.live = false; this.tell(); await cam.stopLive(); }
  watched(cam) { clearTimeout(this.unwatched); this.unwatched = setTimeout(() => { if (this.cam !== cam || !this.live) return; if (this.busy) this.watched(cam); else this.liveOff(); }, 120000); this.unwatched.unref?.(); }
  async frame() { const cam = this.cam; if (!this.live || this.busy) return null; this.watched(cam); return cam.frame(); }
  async zoom(z, x, y) { const cam = this.ready(); if (this.busy) throw new Error("Wait for the picture to finish"); await cam.zoomLive(z, x, y); }

  // A new file on the card, whoever pressed the button: show it, and copy it if asked to.
  async keep(cam, f) {
    const mine = () => this.cam === cam, show = !this.last || this.last.name.replace(/\.\w+$/, "") !== f.name.replace(/\.\w+$/, "");
    if (show) {
      const v = cam.state(), from = this.busy?.since || Date.now(); // the label is what the telescope pointed at when the picture began
      this.facts = { at: from, ...(this.busy ? this.busy.aim : this.aim), shutter: v.bulb ? (this.busy?.hold ? `${this.busy.hold} s` : "Bulb") : v.options.shutter.label, iso: v.options.iso.label };
      this.last = { name: f.name, at: from, label: this.facts.label || "", thumb: "", id: null }; this.tell();
    }
    const facts = this.facts, last = this.last;
    if (show) cam.thumb(f).then((b) => { if (mine() && this.last.name === f.name && b[0] === 0xff) { this.last.thumb = `data:image/jpeg;base64,${b.toString("base64")}`; this.tell(); } }).catch(() => {});
    if (!this.copy) return;
    this.copying++; this.tell();
    const job = this.copies.then(async () => { last.id = await this.gallery.save(f.name, cam.read(f), facts, this.demo ? "Demo" : day(new Date(facts.at))); });
    this.copies = job.catch(() => {}); job.catch((e) => this.emit("lost", `${f.name} was not copied: ${e.message}. It is still on the camera's card`)).finally(() => { if (mine()) { this.copying--; this.tell(); } });
  }
  // count: 0 goes on until stopped. every: seconds from one start to the next. If a picture takes longer, the next one follows at once.
  async shoot({ hold, count = 1, every = 0 }) {
    const cam = this.ready(); if (this.busy || this.run) throw new Error("The camera is already taking pictures");
    if (cam.state().bulb) hold = number(hold, 1, 3600, "The exposure in seconds");
    count = Math.round(number(count, 0, 9999, "The number of pictures")); every = number(every, 0, 86400, "The time between pictures, in seconds,");
    const series = count !== 1; let ended = false; const stop = new Promise((r) => (this.quit = () => { ended = true; r(); }));
    const live = series && this.live; // a long series with live view on would heat the sensor and drain the battery
    const run = series ? (this.run = { done: 0, count, every, next: 0 }) : null, mine = () => this.cam === cam;
    try {
      if (live) await this.liveOff();
      for (let i = 0; !ended && (!count || i < count); i++) {
        const from = Date.now(); this.busy = { hold: cam.state().bulb ? hold : null, seconds: cam.state().bulb ? hold : cam.state().seconds, since: 0 }; if (run) run.next = 0; this.tell();
        this.shot = cam.shoot({ hold, stop, started: () => { if (this.busy) { this.busy.since = Date.now(); this.busy.aim = this.aim; this.tell(); } } });
        await this.shot; if (!mine()) return null;
        this.busy = null; if (run) run.done++;
        const rest = from + every * 1000 - Date.now();
        if (run && !ended && rest > 0 && i + 1 !== count) { run.next = Date.now() + rest; this.tell(); let t; await Promise.race([stop, new Promise((r) => (t = setTimeout(r, rest)))]); clearTimeout(t); }
      }
      return run ? { done: run.done, stopped: ended } : { done: 1 };
    } catch (e) { if (!mine()) return null; throw run && run.done ? new Error(`Stopped after ${run.done} picture${run.done > 1 ? "s" : ""}. ${e.message}`) : e; }
    finally { if (mine()) { this.busy = this.run = null; this.quit = null; this.tell(); if (live) this.liveOn().catch(() => {}); } }
  }
  // Ends a series, and a Bulb exposure that is under way.
  stop() { this.quit?.(); this.quit = null; }
}
module.exports = { Camera, CAMERAS };
