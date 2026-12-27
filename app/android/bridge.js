// Gives the pages in src the same window.ecliptic as preload.js and main.js do on a computer. The camera, the demo mount and the
// online parts are the very same files, running in this page on top of the shims.
import { ask, call, on } from "./native.js";
import { chooseMount, onMounts } from "./bluetooth.js";
import { Buffer } from "buffer";
import fs from "./shims/fs.js";
import path from "path-browserify";
import { createHash } from "./shims/crypto.js";
import online from "../online.js";
import cameras from "../camera/index.js";
import finder from "../camera/find.js";
import demos from "../sim/camera.js";
import mounts from "../sim/mount.js";

const paths = call("paths"), listeners = {}, tell = (name) => (fn) => (listeners[name] = fn), emit = (name, data) => listeners[name]?.(data), later = (fn) => async (...a) => fn(...a);

// ---- the demo mount
let demo = null; const stopDemo = () => { demo?.stop(); demo = null; };

// ---- what keeps the app going while the phone is locked or shows another app
const busy = { mount: false, camera: false, text: "" }; let told = "";
function keep(facts) { Object.assign(busy, facts); const text = [busy.mount && busy.text, busy.camera && busy.shots].filter(Boolean).join(". "), now = JSON.stringify([busy.mount, busy.camera, text]); if (now !== told) { told = now; call("keep", busy.mount, busy.camera, text); } }

// ---- the camera
let camera = null, demoCamera = null;
const endDemoCamera = () => { demoCamera?.stop(); demoCamera = null; };
function theCamera() {
  if (camera) return camera;
  camera = new cameras.Camera({ file: path.join(paths.userData, "camera.json"), folder: path.join(paths.pictures, "Hadley Ecliptic"), thumbs: path.join(paths.userData, "thumbs") });
  camera.gallery.on("change", () => emit("gallery"));
  camera.on("state", (s) => {
    if (s.phase === "off") { endDemoCamera(); call("wifiOff"); }
    keep({ camera: s.phase !== "off", shots: s.run ? `Taking pictures, ${s.run.done}${s.run.count ? ` of ${s.run.count}` : ""} done` : s.busy ? "Taking a picture" : "Camera connected" });
    emit("camera", structuredClone(s));
  });
  camera.on("lost", (text) => { api.alert("Camera", text); emit("cameraLost", text); });
  return camera;
}
async function share(id) { const files = theCamera().gallery.files(id); await ask("share", files); }

// ---- firmware for updates over Bluetooth
const manifest = () => JSON.parse(fs.readFileSync("/www/firmware/manifest.json", "utf8"));
async function updateImage(board, own) {
  if (!manifest().boards[board]) throw new Error("This app has no firmware for that board");
  let data; if (own) { const picked = await ask("openFile", "*/*"); if (picked === null) return null; data = Buffer.from(picked, "base64"); } else data = fs.readFileSync(`/www/firmware/${board}/firmware.bin`);
  const chip = { 0: "esp32", 9: "esp32s3" }[data.length > 16 && data.readUInt16LE(12)]; // chip id in the image header
  if (data[0] !== 0xe9 || data.length < 100000) throw new Error("That file is not ESP32 firmware");
  if (chip !== board) throw new Error("That firmware is for a different chip than the one on the mount");
  await ask("bleFast"); return { data, md5: createHash("md5").update(data).digest("hex") };
}

let away = false;
const api = {
  phone: true, windows: false,
  connectDemo: later((stand) => { stopDemo(); demo = new mounts.DemoMount(); demo.x.stand(...stand.map(Number)); demo.start(); }), disconnectDemo: later(stopDemo),
  demoStand: later((stand) => demo?.x.stand(...stand.map(Number))), demoFit: later((chips) => demo?.x.fit(...chips.map(Number))),
  sendDemo: later((line) => { if (!demo) throw new Error("Not connected"); const r = demo.handle(line); queueMicrotask(() => emit("line", r)); }), onLine: tell("line"),
  satellites: online.satellites, skyPhoto: online.skyPhoto,
  locate: () => ask("locate"), openSettings: (page) => ask("settings", page), portProblem: later(() => ""),
  firmwareInfo: later(manifest), updateImage,
  saveText: (name, text) => ask("saveText", name, text), openText: async () => { const b = await ask("openFile", "*/*"); return b === null ? null : Buffer.from(b, "base64").toString("utf8"); },
  onMounts, chooseMount, onPorts() {}, choosePort() {},
  cameraKinds: later(() => Object.entries(cameras.CAMERAS).map(([id, c]) => ({ id, name: c.name }))), cameraState: later(() => theCamera().state()),
  cameraFind: async () => { await ask("wifiOn"); try { return await finder.findCameras(); } finally { if (theCamera().state().phase === "off") call("wifiOff"); } },
  cameraConnect: async (kind, host) => { await ask("wifiOn"); return theCamera().connect({ kind: String(kind), host: String(host).trim() }); },
  cameraDemo: async (kind) => { const c = theCamera(); if (c.state().phase !== "off") throw new Error("Disconnect the camera first"); demoCamera = new demos.DemoCamera(); await c.connect({ kind: String(kind), host: "127.0.0.1", port: await demoCamera.start(), demo: true }); },
  cameraDisconnect: later(() => theCamera().disconnect()), cameraSet: later((k, v) => theCamera().set(String(k), String(v))), cameraShoot: later((how) => theCamera().shoot(how || {})), cameraStop: later(() => theCamera().stop()),
  cameraLive: later((yes) => (yes ? theCamera().liveOn() : theCamera().liveOff())), cameraFrame: later(() => (away ? null : theCamera().frame())), cameraZoom: later((z, x, y) => theCamera().zoom(Number(z), Number(x), Number(y))),
  cameraAim: later((aim) => { theCamera().aim = aim; }), cameraCopy: later((yes) => { theCamera().copy = !!yes; }), cameraFolder: later(() => {}),
  galleryList: later(() => ({ folder: theCamera().gallery.folder, list: theCamera().gallery.list() })), galleryImage: later((id, small) => theCamera().gallery.image(id, !!small)), galleryKeep: later((id, data) => theCamera().gallery.keepSmall(id, data)), galleryLabel: later((id, text) => theCamera().gallery.label(id, text)),
  galleryShow: share, galleryChoose: later(() => false),
  onGallery: tell("gallery"), onCamera: tell("camera"), onCameraLost: tell("cameraLost"),

  // Only on a phone.
  keep, night: (yes) => call("night", yes), awake: (yes) => call("awake", yes),
  alert: (title, text) => { if (away) ask("alert", title, text).catch(() => {}); },
  sense: (yes) => call("sense", yes), // false when the phone has no sensors for it
  attitude: () => { const t = Native.attitude(); return t && t.split(",").map(Number); }, // forward and up of the screen as east, north, up from magnetic north, then the compass's accuracy from 0 to 3
  onAway: tell("away"), onStop: tell("stop"), onBack: tell("back"), onClose: tell("close"),
};
on("away", (yes) => { away = yes; emit("away", yes); });
on("stop", () => emit("stop"));
on("stopCamera", () => theCamera().stop());
on("back", () => { if (!listeners.back?.()) ask("leave").catch(() => {}); });
// Swiped away: say goodbye to the camera, which could otherwise keep its shutter open, and to the mount.
on("close", async () => { try { await Promise.all([camera?.disconnect(), listeners.close?.()]); } catch { /* gone already */ } endDemoCamera(); stopDemo(); ask("closed").catch(() => {}); });
window.ecliptic = api;
