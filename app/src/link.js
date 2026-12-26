// One request/reply link to the mount, over Bluetooth, USB or the demo mount.
import { ESPLoader, Transport } from "esptool-js";
const api = window.ecliptic;
const uuid = (n) => `6e40000${n}-b5a3-f393-e0a9-e50e24dcca9e`, SERVICE = uuid(1), RX = uuid(2), TX = uuid(3); // same as firmware/src/main.cpp
const within = (promise, ms, why) => { let t; return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(new Error(why)), ms); })]).finally(() => clearTimeout(t)); };

// Must be called from a click. The devices found arrive through api.onMounts.
export const scanForMounts = () => navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] });

export class Link extends EventTarget {
  kind = null; // "bluetooth", "usb" or "demo"
  mtu = 23; // Bluetooth packet size, raised once the mount has said what it accepts
  #id = 0; #waiting = new Map(); #port = null; #writer = null; #reader = null; #device = null; #rx = null; #queue = Promise.resolve(); #update = null;

  constructor() {
    super();
    api.onLine((l) => this.#line(l));
  }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  async bluetooth(device) {
    await this.close();
    const dec = new TextDecoder();
    let buf = "", left = false;
    const gone = () => { left = true; if (this.#device === device) { this.#device = this.#rx = null; this.#drop("The Bluetooth connection dropped"); } };
    device.addEventListener("gattserverdisconnected", gone, { once: true });
    try {
      await within((async () => {
        const service = await (await device.gatt.connect()).getPrimaryService(SERVICE), tx = await service.getCharacteristic(TX);
        this.#rx = await service.getCharacteristic(RX);
        tx.addEventListener("characteristicvaluechanged", (e) => {
          if (left) return;
          buf += dec.decode(e.target.value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop();
          lines.forEach((l) => this.#line(l.trim()));
        });
        await tx.startNotifications();
      })(), 20000, "The mount did not answer over Bluetooth");
      if (left) throw new Error("The mount closed the Bluetooth connection");
    } catch (e) {
      left = true;
      device.removeEventListener("gattserverdisconnected", gone);
      device.gatt.disconnect();
      this.#rx = null;
      throw e;
    }
    this.mtu = 23;
    this.#device = device;
    this.kind = "bluetooth";
  }
  async demo(stand) { await this.close(); await api.connectDemo(stand); this.kind = "demo"; }
  async usb(port) {
    await this.close();
    await port.open({ baudRate: 115200 });
    this.#port = port;
    this.kind = "usb";
    this.#writer = port.writable.getWriter();
    this.#reader = port.readable.getReader();
    this.#pump(this.#reader);
  }
  async #pump(reader) {
    const dec = new TextDecoder();
    let buf = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop();
        lines.forEach((l) => this.#line(l.trim()));
      }
    } catch { /* unplugged */ }
    if (this.#reader === reader) { await this.#release(); this.#drop("The USB cable was disconnected"); }
  }
  async #release() {
    const r = this.#reader, w = this.#writer, p = this.#port;
    this.#reader = this.#writer = this.#port = null;
    try { await r?.cancel(); } catch { /* gone */ }
    try { r?.releaseLock(); w?.releaseLock(); await p?.close(); } catch { /* gone */ }
  }
  #drop(why) { this.kind = null; this.#failAll(why); this.emit("closed", why); }
  // Writes go out one after another: Bluetooth refuses a second write while one is under way.
  #write(bytes) {
    const job = this.#queue.then(async () => {
      if (this.kind === "usb") return this.#writer.write(bytes);
      const n = Math.min(512, this.mtu - 3);
      for (let at = 0; at < bytes.length; at += n) { if (!this.#rx) throw new Error("Not connected"); await this.#rx.writeValueWithoutResponse(bytes.slice(at, at + n)); }
    });
    this.#queue = job.catch(() => {});
    return job;
  }
  #failAll(why) { this.#update?.fail(new Error(why)); for (const w of this.#waiting.values()) { clearTimeout(w.timer); w.reject(new Error(why)); } this.#waiting.clear(); }
  async close() {
    const k = this.kind;
    this.kind = null;
    this.#failAll("Disconnected");
    if (k === "usb") await this.#release();
    else if (k === "bluetooth") { const d = this.#device; this.#device = this.#rx = null; d.gatt.disconnect(); }
    else if (k) await api.disconnectDemo();
  }
  #line(l) {
    if (!l.startsWith("{")) { if (l) this.emit("log", { dir: "in", text: l }); return; }
    let m; try { m = JSON.parse(l); } catch { return; }
    if (m.mtu) this.mtu = m.mtu; // part of the hello reply
    if (this.#update && (m.otaBytes || m.id === this.#update.id)) return this.#update.answer(m);
    const w = this.#waiting.get(m.id);
    if (!w) return;
    this.#waiting.delete(m.id);
    clearTimeout(w.timer);
    if (!w.quiet) this.emit("log", { dir: m.ok ? "in" : "bad", text: l.replace(/("code":)"[^"]*"/, '$1"••••"') });
    m.ok ? w.resolve(m) : w.reject(new Error(m.error[0].toUpperCase() + m.error.slice(1)));
  }
  // args values are percent-encoded so that names and passwords may contain spaces.
  async ask(cmd, args = {}, { quiet = false, timeout = 4000 } = {}) {
    if (!this.kind) throw new Error("Not connected");
    const id = ++this.#id, tail = Object.entries(args).map(([k, v]) => ` ${k}=${encodeURIComponent(typeof v === "number" ? +v.toFixed(12) : v)}`).join("");
    const line = `${id} ${cmd}${tail}`;
    if (!quiet) this.emit("log", { dir: "out", text: line.replace(/((?:code|proof)=)\S+/g, "$1••••") });
    const reply = new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject, quiet, timer: setTimeout(() => { this.#waiting.delete(id); reject(new Error("The mount did not answer")); }, timeout) });
    });
    reply.catch(() => {});
    if (this.kind === "demo") await api.sendDemo(line); else await this.#write(new TextEncoder().encode(line + "\n"));
    return reply;
  }

  // Opens a locked Bluetooth link. The mount sees only a hash, so the code never goes over the air.
  async unlock(nonce, code) {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${nonce}:${code}`)));
    await this.ask("auth", { proof: [...hash].map((b) => b.toString(16).padStart(2, "0")).join("") });
  }

  // Sends new firmware over the current link. The mount confirms what it has written, and the app
  // never has more than the mount's window on the way.
  async update({ data, md5 }, onProgress) {
    if (!this.kind || this.kind === "demo") throw new Error("Connect to a real mount first");
    if (this.kind === "bluetooth") await this.ask("hello"); // the packet size may have grown since connecting
    const { window: size, id } = await this.ask("ota", { size: data.length, md5 }, { timeout: 20000 });
    let done = 0, error = null, finished = false, timer, wake = () => {};
    const u = (this.#update = {
      id,
      fail(e) { error ??= e; wake(); },
      answer(m) { alive(); if (m.otaBytes) { done = m.otaBytes; onProgress(done / data.length); } else if (m.ok) finished = true; else error ??= new Error(`Update failed: ${m.error}`); wake(); },
    });
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => u.fail(new Error("The mount stopped answering during the update")), 20000); };
    const news = () => new Promise((r) => { wake = r; });
    alive();
    try {
      for (let at = 0; !finished; ) {
        if (error) throw error;
        const n = Math.min(this.kind === "usb" ? 1024 : Math.min(512, this.mtu - 3), data.length - at, size - (at - done));
        if (n > 0) { await this.#write(data.slice(at, at + n)); at += n; } else await news();
      }
    } finally { clearTimeout(timer); this.#update = null; }
  }
}

const ESPRESSIF = 0x303a, ARDUINO = 0x2341;
const FLASH_MODE = "Join B1 to GND, press RST, take the wire off, then press Flash again and choose the ESP32-S3 port.";
// An S3 whose USB is run by an Arduino program. Its port vanishes as soon as flashing starts. 1001 and 0009 are the chip's own.
export const needsFlashMode = (vid, pid) => vid === ARDUINO || (vid === ESPRESSIF && ![0x1001, 0x0009].includes(pid));

// Writes the bundled firmware over USB. Saved settings on the board are kept unless erase is set.
export async function flashUsb(port, { erase, expect, onStep, onProgress, onLog }) {
  const { usbVendorId: vid, usbProductId: pid } = port.getInfo(), native = vid === ESPRESSIF; // the chip's own USB, no serial converter in between
  onLog(`USB device ${[vid, pid].map((x) => (x ?? 0).toString(16).padStart(4, "0")).join(":")}`);
  if (needsFlashMode(vid, pid)) throw new Error(`The board is still running its old program. ${FLASH_MODE}`);
  if (port.readable) try { await port.close(); } catch { /* it was not really open */ }
  const transport = new Transport(port, false), open = transport.connect.bind(transport);
  // Right after a reset Windows can refuse a port for a moment.
  transport.connect = async (...a) => { for (let i = 1; ; i++) try { return await open(...a); } catch (e) { onLog(`Opening the port, try ${i}: ${e.message}`); if (i === 6) throw Object.assign(e, { opening: true }); await new Promise((r) => setTimeout(r, 500)); } };
  const terminal = { clean() {}, writeLine: onLog, write: onLog };
  let found = false;
  try {
    onStep("Connecting to the board");
    // Changing speed closes and reopens the port. Over the chip's own USB that gains nothing and can lose the board.
    const loader = new ESPLoader({ transport, baudrate: native ? 115200 : 460800, romBaudrate: 115200, terminal });
    const chip = await loader.main();
    found = true;
    const board = /^ESP32-?S3/i.test(chip) ? "esp32s3" : /^ESP32(?!-?[A-Z]\d)/i.test(chip) ? "esp32" : null;
    if (!board) throw new Error(`This is an ${chip}. The mount firmware is for the ESP32 and the ESP32-S3.`);
    if (expect && expect !== board) throw new Error(`This is an ${chip}, but you chose the ${expect === "esp32" ? "ESP32-WROOM" : "ESP32-S3-Nano"}. Nothing was written. Change the board above and flash again.`);
    const images = await api.firmwareImages(board);
    onStep(erase ? "Erasing, then writing firmware" : "Writing firmware");
    const total = images.reduce((s, i) => s + i.data.length, 0);
    await loader.writeFlash({
      fileArray: images.map((i) => ({ address: i.address, data: new Uint8Array(i.data) })), flashMode: "keep", flashFreq: "keep", flashSize: "keep", eraseAll: !!erase, compress: true,
      calculateMD5Hash: (image) => images.find((i) => i.data.length === image.length).md5, // read back and compared after writing
      reportProgress: (n, done, size) => onProgress((images.slice(0, n).reduce((s, i) => s + i.data.length, 0) + (done / size) * images[n].data.length) / total),
    });
    onStep("Restarting the board");
    await loader.after("hard_reset");
  } catch (e) {
    onLog(`Flashing stopped: ${e.message}`);
    if (e.opening) {
      const why = await api.portProblem().catch(() => "");
      onLog(`Windows says the port is: ${why || "unknown"}`);
      if (why === "busy") throw new Error("Another program has that port open. Close serial monitors, Arduino IDE, VS Code and slicers, or unplug the board and plug it in again.");
      if (why === "gone") throw new Error(`That port has disappeared, which happens when the board restarts. ${FLASH_MODE}`);
      throw new Error("Windows would not open that port. Unplug the board, plug it in again, and press Flash again.");
    }
    if (!found) throw new Error(`The board did not answer. ESP32-WROOM: hold its BOOT button, press Flash again, and let go when writing starts. ESP32-S3-Nano: ${FLASH_MODE.replace("Join", "join")}`);
    throw e;
  } finally {
    await within(transport.disconnect(), 3000, "").catch(() => {}); // already closed, or gone
  }
}
