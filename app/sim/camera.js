// Demo camera: answers over PTP/IP on this computer like a Canon EOS, so the app talks to it exactly as to a real one.
// The picture that it takes is a drawing.
let nativeImage; try { ({ nativeImage } = require("electron")); } catch { /* in the tests: live view then shows the whole picture at every zoom */ }
const net = require("net"), fs = require("fs"), path = require("path"), { T, u32, packet, onPackets } = require("../camera/ptpip.js"), { OP, PROP } = require("../camera/canon-eos.js");
const RAW = [16, 6, 0, 4], C_RAW = [16, 6, 0, 3], JPEG = [16, 1, 0, 3], u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
const string = (s) => Buffer.concat([Buffer.from([s.length + 1]), Buffer.from(`${s}\0`, "utf16le")]), list = (a) => Buffer.concat([u32(a.length), ...a.map(u16)]), entry = (code, ...parts) => { const b = Buffer.concat(parts); return Buffer.concat([u32(b.length + 8, code), b]); };
const FORMATS = [u32(1, ...RAW), u32(1, ...C_RAW), u32(2, ...RAW, ...JPEG), u32(1, ...JPEG)];

class DemoCamera {
  // ask: milliseconds until "OK" is pressed on the camera. busy: how often it first says "busy" to a release. refuse: it does not know this computer.
  constructor({ ask = 1200, busy = 0, refuse = false, model = "Canon EOS 250D" } = {}) {
    Object.assign(this, { ask, busy, refuse, model, photo: fs.readFileSync(path.join(__dirname, "photo.jpg")), news: [], files: new Map(), log: [], handle: 0x91900000, taken: 0, sockets: new Set() });
    this.values = { iso: u32(0x68), shutter: u32(0x10), aperture: u32(0), dial: u32(3), battery: u32(2), shotsLeft: u32(812), target: u32(2), quality: FORMATS[2], liveTo: u32(0), live: u32(1) }; this.zoom = 1; this.at = [0, 0];
    this.choices = { iso: [0, 0x48, 0x50, 0x58, 0x60, 0x68, 0x70, 0x78, 0x80, 0x88], shutter: [0x0c, ...[0x10, 0x18, 0x20, 0x28, 0x30, 0x38, 0x40, 0x48, 0x50, 0x58, 0x60, 0x68, 0x70, 0x78, 0x80, 0x88, 0x90, 0x98].flatMap((v) => (v === 0x10 ? [v, 0x13, 0x15] : [v, v + 3, v + 5])).slice(0, -2)], target: [2, 4] };
  }
  start() { return new Promise((res) => { this.server = net.createServer((s) => this.meet(s)).listen(0, "127.0.0.1", () => res(this.server.address().port)); }); }
  stop() { clearTimeout(this.timer); for (const s of this.sockets) s.destroy(); this.server?.close(); }
  meet(s) {
    this.sockets.add(s); s.on("error", () => {}); s.on("close", () => this.sockets.delete(s)); let send = null;
    onPackets(s, (type, b) => {
      if (type === T.initCommand) { this.guest = { guid: b.toString("hex", 0, 16), name: b.toString("utf16le", 16, b.length - 4).split("\0")[0] }; const t = setTimeout(() => s.writable && s.write(this.refuse ? packet(T.initFail, u32(1)) : packet(T.initCommandAck, u32(7), Buffer.alloc(16, 5), Buffer.from("250D\0", "utf16le"), u32(0x10000))), this.ask); s.on("close", () => clearTimeout(t)); }
      else if (type === T.initEvent) { s.write(packet(T.initEventAck)); s.write(packet(T.ping)); }
      else if (type === T.pong) this.ponged = true;
      else if (type === T.request) { const r = { data: b.readUInt32LE(0), op: b.readUInt16LE(4), id: b.readUInt32LE(6), args: Array.from({ length: (b.length - 10) >> 2 }, (_, i) => b.readUInt32LE(10 + i * 4)) }; if (r.data === 2) send = { ...r, body: [] }; else this.reply(s, r); }
      else if (type === T.data || type === T.endData) { send.body.push(Buffer.from(b.subarray(4))); if (type === T.endData) this.reply(s, send, Buffer.concat(send.body)); }
    }, () => s.destroy());
  }
  reply(s, r, body) {
    const [code, data] = this.act(r, body);
    if (data) { s.write(packet(T.startData, u32(r.id, data.length, 0))); for (let at = 0; at < data.length; at += 60000) s.write(packet(at + 60000 < data.length ? T.data : T.endData, u32(r.id), data.subarray(at, at + 60000))); if (!data.length) s.write(packet(T.endData, u32(r.id))); }
    s.write(packet(T.response, u16(code), u32(r.id)));
  }
  act({ op, args: [a, b, c] }, body) {
    if (op !== OP.events) this.log.push([op, a, b]);
    const value = (k) => entry(0xc189, u32(PROP[k]), this.values[k]), bulb = this.values.shutter[0] === 0x0c;
    if (op === OP.deviceInfo) return [0x2001, Buffer.concat([u16(100), u32(11), u16(100), string("canon.com: 1.0;"), u16(0), list(Object.values(OP)), list([]), list([]), list([]), list([]), string("Canon Inc."), string(this.model), string("3-1.0.3"), string("0")])];
    if (op === OP.eventMode && a) { this.news.push(...Object.keys(this.values).map(value), ...["iso", "shutter", "target"].map((k) => entry(0xc18a, u32(PROP[k], 3, this.choices[k].length, ...this.choices[k]))), entry(0xc18a, u32(PROP.aperture, 3, 0)), entry(0xc18a, u32(PROP.quality, 3, FORMATS.length), ...FORMATS)); return [0x2001]; }
    if (op === OP.events) return [0x2001, Buffer.concat([...this.news.splice(0), u32(8, 0)])];
    if (op === OP.set) { const k = Object.keys(PROP).find((x) => PROP[x] === body.readUInt32LE(4)); if (body.readUInt32LE(0) !== body.length || !k) return [0x2019]; this.values[k] = Buffer.from(body.subarray(8)); this.news.push(value(k)); return [0x2001]; }
    if (op === OP.press) { if (this.exposing || this.busy-- > 0) return [0x2019]; if (a & 2) { this.exposing = true; if (!bulb) this.timer = setTimeout(() => this.save(), 1000 * 2 ** ((0x38 - this.values.shutter[0]) / 8)); } return [0x2001]; }
    if (op === OP.release) { if (bulb && a & 2 && this.exposing) this.timer = setTimeout(() => this.save(), 100); return [0x2001]; }
    if (op === OP.frame) { if (!(this.values.liveTo[0] & 2)) return [0x2019]; if (this.exposing || (this.warm = (this.warm || 0) + 1) < 3) return [0xa102]; return [0x2001, Buffer.concat([entry(3, u32(0)), entry(1, this.view()), entry(5, u32(...this.at)), u32(8, 0)])]; }
    if (op === OP.zoom) { this.zoom = a; if (a !== 1) this.at = [3000 - 3000 / a, 2000 - 2000 / a]; return [0x2001]; }
    if (op === OP.zoomAt) { this.at = [a, b]; return [0x2001]; }
    if (op === OP.thumb) return this.files.has(a) ? [0x2001, this.files.get(a)] : [0x2009];
    if (op === OP.part) return this.files.has(a) ? [0x2001, this.files.get(a).subarray(b, b + c)] : [0x2009];
    return Object.values(OP).includes(op) ? [0x2001] : [0x2005];
  }
  view() {
    if (!nativeImage) return this.photo; this.whole ??= nativeImage.createFromBuffer(this.photo); const { width, height } = this.whole.getSize();
    const part = this.zoom === 1 ? this.whole : this.whole.crop({ x: Math.round((this.at[0] / 6000) * width), y: Math.round((this.at[1] / 4000) * height), width: Math.round(width / this.zoom), height: Math.round(height / this.zoom) });
    return part.resize({ width: 960, height: 640 }).toJPEG(80);
  }
  save() {
    this.exposing = false; const n = String(++this.taken).padStart(4, "0"), kinds = this.values.quality.readUInt32LE(0) === 2 ? ["CR3", "JPG"] : [this.values.quality.readUInt32LE(8) === 6 ? "CR3" : "JPG"];
    for (const kind of kinds) { const h = ++this.handle; this.files.set(h, this.photo); this.news.push(entry(0xc1a7, u32(h, 0x20001), u16(kind === "JPG" ? 0x3801 : 0xb108), Buffer.alloc(10), u32(this.photo.length, 0, 0x90000000, h), Buffer.from(`DEMO${n}.${kind}\0\0\0`))); }
    this.values.shotsLeft.writeUInt32LE(this.values.shotsLeft.readUInt32LE(0) - 1); this.news.push(entry(0xc189, u32(PROP.shotsLeft), this.values.shotsLeft));
  }
}
module.exports = { DemoCamera };
