// The camera code against the demo camera, over a real network connection on this computer.
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import net from "node:net"; import { createRequire } from "node:module";
const require = createRequire(import.meta.url), { DemoCamera } = require("../sim/camera.js"), { Camera } = require("../camera/index.js"), { label, OP } = require("../camera/canon-eos.js"), { isCamera, QUESTION } = require("../camera/find.js");
const until = async (f, ms = 5000) => { for (const end = Date.now() + ms; !f(); ) { if (Date.now() > end) throw new Error("waited too long"); await new Promise((r) => setTimeout(r, 10)); } };
async function setUp(t, opts, connect = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cam-")), demo = new DemoCamera({ ask: 5, ...opts }), port = await demo.start(), cam = new Camera({ file: path.join(dir, "camera.json"), folder: path.join(dir, "pictures") });
  t.after(async () => { await cam.disconnect(); demo.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const join = () => cam.connect({ kind: "eos-250d", host: "127.0.0.1", port }); if (connect) await join(); return { cam, demo, dir, join, port };
}
const releases = (d) => d.log.filter(([op, a]) => op === OP.press && a & 2).length;

test("names of camera settings", () => {
  for (const [v, s] of [[0x0c, "Bulb"], [0x10, "30 s"], [0x13, "25 s"], [0x15, "20 s"], [0x1b, "13 s"], [0x38, "1 s"], [0x45, "0.3 s"], [0x48, "1/4 s"], [0x5d, "1/25 s"], [0x6d, "1/100 s"], [0x70, "1/125 s"], [0x98, "1/4000 s"]]) assert.equal(label.shutter(v), s);
  for (const [v, s] of [[0, "Auto"], [0x48, "100"], [0x4d, "160"], [0x60, "800"], [0x65, "1250"], [0x68, "1600"], [0x80, "12800"], [0x88, "25600"]]) assert.equal(label.iso(v), s);
  for (const [v, s] of [[0, "None"], [0x20, "f/2.8"], [0x2d, "f/5"], [0x30, "f/5.6"], [0x40, "f/11"], [0x50, "f/22"]]) assert.equal(label.aperture(v), s);
});
test("connects, reads the settings and answers a ping", async (t) => {
  const { cam, demo, join } = await setUp(t), s = cam.state();
  assert.equal(s.phase, "ready"); assert.equal(s.model, "Canon EOS 250D"); assert.equal(s.dial, "M"); assert.equal(s.battery, "Full"); assert.equal(s.shotsLeft, 812);
  assert.equal(s.options.iso.label, "1600"); assert.equal(s.options.shutter.label, "30 s"); assert.equal(s.options.quality.label, "RAW + JPEG L"); assert.deepEqual(s.options.quality.list.map((x) => x.label), ["RAW", "C-RAW", "RAW + JPEG L", "JPEG L"]); assert.equal(s.options.aperture.list.length, 0);
  assert.equal(demo.guest.name, "Hadley Ecliptic"); await until(() => demo.ponged);
  const first = demo.guest.guid; await cam.disconnect(); assert.equal(cam.state().phase, "off"); await join(); assert.equal(demo.guest.guid, first, "the camera has to know this computer again");
});
test("changes settings, and only to what the camera offers", async (t) => {
  const { cam, demo } = await setUp(t), q = cam.state().options.quality.list[3].value;
  await cam.set("iso", String(0x70)); await cam.set("quality", q); assert.equal(demo.values.iso.readUInt32LE(0), 0x70); assert.equal(demo.values.quality.toString("hex"), q); assert.equal(cam.state().options.quality.label, "JPEG L");
  await assert.rejects(cam.set("iso", "7"), /does not offer/); await assert.rejects(cam.set("nonsense", "1"), /Unknown/);
});
test("takes a picture without autofocus, shows it and copies both files", async (t) => {
  const { cam, demo, dir } = await setUp(t, { busy: 2 }); await cam.set("shutter", String(0x78));
  assert.deepEqual(await cam.shoot({}), { done: 1 }); await until(() => cam.last.thumb && !cam.copying && demo.news.length === 0);
  const night = path.join(dir, "pictures", fs.readdirSync(path.join(dir, "pictures"))[0]); await until(() => fs.readdirSync(night).length === 2 && !cam.copying);
  assert.deepEqual(fs.readdirSync(night).sort(), ["DEMO0001.CR3", "DEMO0001.JPG"]); assert.deepEqual(fs.readFileSync(path.join(night, "DEMO0001.CR3")), demo.photo);
  assert.ok(demo.log.filter(([op]) => op === OP.press).every(([, , af]) => af === 1)); assert.equal(demo.exposing, false);
  const log = fs.readFileSync(path.join(dir, "camera.log"), "utf8"); assert.match(log, /Canon EOS 250D, operations/); assert.match(log, /9128 1 1 -> 2019/); assert.match(log, /file DEMO0001\.JPG/);
  // A second picture with the same name, as after a new card, does not replace the first.
  demo.taken = 0; cam.last = null; cam.cam.lastStem = ""; await cam.shoot({}); await until(() => fs.readdirSync(night).length === 4 && !cam.copying); assert.ok(fs.existsSync(path.join(night, "DEMO0001-2.JPG")));
});
test("Bulb keeps the shutter open as long as asked, and stop closes it", async (t) => {
  const { cam, demo } = await setUp(t); await cam.set("shutter", String(0x0c)); assert.equal(cam.state().bulb, true);
  await assert.rejects(cam.shoot({}), /exposure in seconds/);
  let from = Date.now(); await cam.shoot({ hold: 1 }); assert.ok(Date.now() - from >= 1000 && Date.now() - from < 2500);
  from = Date.now(); const p = cam.shoot({ hold: 600, count: 0, every: 0 }); await until(() => cam.busy?.since); await assert.rejects(cam.shoot({ hold: 1 }), /already/); cam.stop();
  assert.deepEqual(await p, { done: 1, stopped: true }); assert.ok(Date.now() - from < 3000); assert.equal(demo.exposing, false); assert.equal(cam.state().run, null);
});
test("a series keeps its rhythm and its number, also with two files each", async (t) => {
  const { cam, demo } = await setUp(t); await cam.set("shutter", String(0x78)); const starts = []; let was = 0;
  cam.on("state", (s) => { if (s.busy?.since && s.busy.since !== was) starts.push((was = s.busy.since)); });
  assert.deepEqual(await cam.shoot({ count: 3, every: 1 }), { done: 3, stopped: false }); assert.equal(releases(demo), 3);
  for (const i of [1, 2]) assert.ok(Math.abs(starts[i] - starts[i - 1] - 1000) < 350, String(starts[i] - starts[i - 1]));
  const p = cam.shoot({ count: 50, every: 60 }); await until(() => cam.run?.next); cam.stop(); assert.deepEqual(await p, { done: 1, stopped: true });
});
test("says so when the camera goes away, and ends the series", async (t) => {
  const { cam, demo } = await setUp(t); await cam.set("shutter", String(0x78)); let lost; cam.on("lost", (m) => (lost = m));
  const p = cam.shoot({ count: 0, every: 30 }); await until(() => cam.run?.done === 1); for (const s of demo.sockets) s.destroy(); await p; assert.match(lost, /camera is gone/); assert.equal(cam.state().phase, "off");
});
test("closing the app during a Bulb exposure closes the shutter", async (t) => {
  const { cam, demo } = await setUp(t); await cam.set("shutter", String(0x0c)); const p = cam.shoot({ hold: 600 }); await until(() => cam.busy?.since); await cam.disconnect(); await p; assert.equal(demo.exposing, false);
});
test("connecting can be refused, cancelled or go to the wrong device", async (t) => {
  const a = await setUp(t, { refuse: true }, false); await assert.rejects(a.join(), /refused/); assert.equal(a.cam.state().phase, "off");
  const b = await setUp(t, { ask: 60000 }, false), p = b.join(); await new Promise((r) => setTimeout(r, 100)); assert.equal(b.cam.state().phase, "connecting"); b.cam.disconnect(); await assert.rejects(p, /cancelled/);
  const web = net.createServer((s) => { s.on("error", () => {}); s.on("data", () => s.write("HTTP/1.1 400 Bad Request\r\n\r\n")); }); await new Promise((r) => web.listen(0, "127.0.0.1", r)); t.after(() => web.close());
  await assert.rejects(b.cam.connect({ kind: "eos-250d", host: "127.0.0.1", port: web.address().port }), /like a camera/); await assert.rejects(b.cam.connect({ kind: "eos-250d", host: "camera" }), /four numbers/);
});
test("tells cameras from other devices", () => {
  assert.equal(isCamera(Buffer.from("NOTIFY * HTTP/1.1\r\nNT: urn:schemas-canon-com:service:ICPO-WFTEOSSystemService:1\r\n")), true); assert.equal(isCamera(Buffer.from("NOTIFY * HTTP/1.1\r\nNT: upnp:rootdevice\r\n")), false);
  assert.equal(isCamera(QUESTION), false, "another computer that asks is not a camera"); const answer = Buffer.from(QUESTION); answer[2] = 0x84; assert.equal(isCamera(answer), true);
});
test("live view shows pictures, zooms, waits for a picture and ends with the connection", async (t) => {
  const { cam, demo } = await setUp(t); await cam.set("shutter", String(0x78)); assert.equal(await cam.frame(), null); await assert.rejects(cam.zoom(5), /live view first/);
  const next = async () => { for (;;) { const f = await cam.frame(); if (f) return f; await new Promise((r) => setTimeout(r, 10)); } };
  await cam.liveOn(); assert.equal(demo.values.liveTo[0], 2); let f = await next(); assert.deepEqual(f.jpeg, demo.photo); assert.equal(f.zoom, 1); assert.equal(f.x, 0.5);
  await cam.zoom(5, 0.3, 0.6); f = await next(); assert.deepEqual(demo.at, [1200, 2000]); assert.equal(f.zoom, 5); assert.ok(Math.abs(f.x - 0.3) < 1e-3 && Math.abs(f.y - 0.6) < 1e-3);
  await cam.zoom(10, 1, 0); assert.deepEqual(demo.at, [5400, 0], "stays inside the picture");
  await cam.shoot({}); assert.equal(cam.live, true); await next();
  const p = cam.shoot({ count: 2, every: 0 }); await until(() => cam.run?.done === 1); assert.equal(demo.values.liveTo[0], 0, "off during a series"); await p; await until(() => cam.live && demo.values.liveTo[0] === 2);
  await cam.disconnect(); assert.equal(demo.values.liveTo[0], 0);
});
test("labels pictures, keeps RAW and JPEG together, and stays inside its folder", async (t) => {
  const { cam, dir } = await setUp(t); await cam.set("shutter", String(0x78)); let changed = 0; cam.gallery.on("change", () => changed++); assert.deepEqual(cam.gallery.list(), []);
  cam.aim = { label: "Orion Nebula (M 42)", ra: 83.8, dec: -5.4 }; await cam.shoot({}); cam.aim = null; await cam.shoot({}); await until(() => changed === 4 && !cam.copying);
  const [b, a] = cam.gallery.list(); assert.equal(a.label, "Orion Nebula (M 42)"); assert.equal(a.name, "DEMO0001 Orion Nebula (M 42)"); assert.deepEqual(a.files.sort(), ["CR3", "JPG"]); assert.equal(a.iso, "1600"); assert.equal(b.label, ""); assert.equal(cam.last.id, b.id);
  cam.gallery.label(b.id, "M 31 <second try>/.."); assert.equal(cam.gallery.list()[0].label, "M 31 second try..");
  assert.equal(cam.gallery.image(a.id, true).small, false); cam.gallery.keepSmall(a.id, Buffer.from([0xff, 0xd8, 1])); assert.equal(cam.gallery.image(a.id, true).small, true);
  for (const id of ["../camera", "/etc/passwd", "..", ""]) assert.throws(() => cam.gallery.files(id));
  const other = path.join(dir, "elsewhere"); cam.setFolder(other); assert.deepEqual(cam.gallery.list(), []); assert.equal(new Camera({ file: cam.file, folder: "x" }).gallery.folder, other); assert.ok(cam.kept().guid);
});
test("finds the picture inside RAW files", (t) => {
  const { rawPreview } = require("../camera/gallery.js"), dir = fs.mkdtempSync(path.join(os.tmpdir(), "raw-")), f = path.join(dir, "a.CR3"); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xdb]), Buffer.alloc(2000, 7)]), size = Buffer.alloc(4); size.writeUInt32BE(jpeg.length);
  fs.writeFileSync(f, Buffer.concat([Buffer.alloc(24, 1), Buffer.from("PRVW"), Buffer.from([0, 0, 0, 0, 0, 1, 6, 84, 4, 56, 0, 1]), size, jpeg, Buffer.alloc(5000, 9)])); assert.deepEqual(rawPreview(f), jpeg);
  fs.writeFileSync(f, Buffer.alloc(9000, 3)); assert.equal(rawPreview(f), null);
});
