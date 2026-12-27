// Tries the debug APK on a connected or emulated phone, over adb. The camera is app/sim/camera.js on this computer, so that the phone's own network code is used.
// node app/scripts/try-android.mjs app-debug.apk [folder for screenshots]
import { execFileSync } from "node:child_process"; import { createHash } from "node:crypto"; import { createRequire } from "node:module"; import fs from "node:fs"; import net from "node:net"; import path from "node:path";
const [apk, shots = "shots"] = process.argv.slice(2), APP = "io.github.tigeyjewellalibhai.hadleyecliptic.debug", require = createRequire(import.meta.url), { DemoCamera } = require("../sim/camera.js");
const adb = (...a) => execFileSync("adb", a, { maxBuffer: 1 << 28 }), sh = (...a) => adb("shell", ...a).toString().trim(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), sha = (b) => createHash("sha256").update(b).digest("hex");
fs.mkdirSync(shots, { recursive: true }); const shot = (name) => fs.writeFileSync(path.join(shots, `${name}.png`), adb("exec-out", "screencap", "-p"));
let failed = 0; const check = (ok, what) => { console.log(`${ok ? "ok" : "NOT OK"}  ${what}`); if (!ok) failed++; };

// ---- the page, through the debugging port that a debug build opens
let ws, n = 0; const answers = new Map();
async function join() {
  for (let i = 0; i < 40; i++) try {
    const pid = sh("pidof", APP); adb("forward", "tcp:9333", `localabstract:webview_devtools_remote_${pid}`);
    const page = (await (await fetch("http://127.0.0.1:9333/json")).json()).find((p) => p.type === "page"); ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((yes, no) => { ws.onopen = yes; ws.onerror = no; });
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.method === "Runtime.exceptionThrown") { check(false, `no errors in the page: ${d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text}`); return; } answers.get(d.id)?.(d); answers.delete(d.id); }; ask("Runtime.enable"); return;
  } catch { await sleep(1000); }
  throw new Error("The page did not start");
}
const ask = (method, params = {}) => new Promise((yes) => { answers.set(++n, yes); ws.send(JSON.stringify({ id: n, method, params })); });
const js = async (expression) => { const r = (await ask("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result; if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const until = async (what, expression, ms = 20000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await js(expression).catch(() => null); if (v) break; await sleep(300); } check(!!v, what); return v; };
const press = (q) => js(`document.querySelector(${JSON.stringify(q)}).click()`), text = (q) => js(`document.querySelector(${JSON.stringify(q)})?.textContent || ""`);

adb("install", "-r", "-g", apk); const sdk = +sh("getprop", "ro.build.version.sdk"); try { adb("root"); } catch { /* a real phone */ }
for (let i = 0; i < 30; i++) try { await sleep(2000); if (sh("getprop", "sys.boot_completed") === "1") break; } catch { /* adb starts again after "root" */ }
sh("settings", "put", "system", "screen_off_timeout", "600000"); adb("emu", "geo", "fix", "8.54", "47.37"); sh("logcat", "-c");
// Without "demo", a WebView that is too old only gets a message. With it, a debug build goes on, so that the Java side can be tried on old versions as well.
sh("am", "start", "-W", "-n", `${APP}/hadley.ecliptic.MainActivity`); await join(); const chrome = +(await js("navigator.userAgent")).match(/Chrome\/(\d+)/)[1]; await sleep(9000); shot("0-first-start");
check(((await js("document.title")) === "Update needed") === chrome < 105, `the first page is right for WebView ${chrome}`); ws.close(); sh("am", "force-stop", APP); await sleep(1000);
sh("am", "start", "-W", "-n", `${APP}/hadley.ecliptic.MainActivity`, "--ez", "demo", "true"); await join();
console.log("Android", sdk, await js("navigator.userAgent"));
// The demo mount is WebAssembly, which an old WebView refuses here.
const mount = chrome >= 105;
if (mount) await until("the demo mount connects", `/Ready/.test(document.querySelector("#stateText").textContent)`); await sleep(5000); shot("1-start");
if (mount) check(/isForeground=true/.test(sh("dumpsys", "activity", "services", APP)), "it keeps going in the foreground service");

// ---- location
adb("emu", "geo", "fix", "8.54", "47.37"); await js(`window.where = null; ecliptic.locate().then((p) => (where = p), (e) => (where = { error: e.message })); 0`); for (let i = 0; i < 8 && !(await js("where")); i++) { adb("emu", "geo", "fix", "8.54", "47.37"); await sleep(1000); }
const at = await js("where"); check(at && Math.abs(at.lat - 47.37) < 0.05 && Math.abs(at.lon - 8.54) < 0.05, `the location: ${JSON.stringify(at)}`);

// ---- the sensors: upright and looking north, then tipped back so that the phone looks up
const feel = (a, m) => { adb("emu", "sensor", "set", "acceleration", a); adb("emu", "sensor", "set", "magnetic-field", m); };
feel("0:9.81:0", "0:-40:-22"); await press("#sky [data-g=on]"); await sleep(4000); const flat = (await js("ecliptic.attitude()")) || []; console.log("upright", flat.join(" "));
check(flat.length === 7 && Math.abs(flat[2]) < 0.15 && flat[5] > 0.95 && flat[1] > 0.9, "upright, it looks level to the north with the top up"); shot("2-follow");
feel("0:6.94:-6.94", "0:-12.7:-43.8"); await sleep(4000); const tipped = (await js("ecliptic.attitude()")) || []; console.log("tipped", tipped.join(" ")); check(tipped[2] > 0.55 && tipped[2] < 0.85, "tipped back, it looks half way up"); shot("3-follow-up"); await press("#sky [data-g=on]");

// ---- a camera on the network, with RAW files as large as real ones
// An emulator's Wi-Fi sometimes comes up dead. Then it starts again, or the connection goes the usual way.
const reaches = () => { try { sh("ping", "-I", "wlan0", "-c", "1", "-W", "2", "10.0.2.2"); return true; } catch { return false; } };
for (let i = 0; i < 3 && !reaches(); i++) { console.log("the emulator's Wi-Fi does not work"); sh("svc", "wifi", "disable"); await sleep(3000); if (i < 2) { sh("svc", "wifi", "enable"); await sleep(15000); } }
const demo = new DemoCamera({ ask: 200 }), drawing = demo.photo; demo.photo = Buffer.concat([drawing, Buffer.alloc(24e6, 7)]); const server = net.createServer({ noDelay: true }, (s) => demo.meet(s)).listen(15740, "127.0.0.1");
await js(`window.cam = {}; ecliptic.cameraConnect("eos-250d", "10.0.2.2").then(() => (cam.ok = true), (e) => (cam.error = e.message)); 0`);
await until("the camera connects over the network", "cam.ok || (cam.error && Promise.reject(new Error(cam.error)))", 30000); console.log("camera", await js("cam.error"));
await press('nav [data-view="sky"]'); await press('#sideTabs [data-t="camera"]'); await js("ecliptic.cameraLive(true)"); demo.photo = drawing; await until("live view arrives", `ecliptic.cameraFrame().then((f) => f && f.jpeg.length > 1000)`); await sleep(1500); shot("4-camera"); await js("ecliptic.cameraLive(false)"); demo.photo = Buffer.concat([drawing, Buffer.alloc(24e6, 7)]);
await js(`ecliptic.cameraSet("shutter", "${0x38}")`); const t0 = Date.now(); await js("ecliptic.cameraShoot({})"); await until("a picture of 2 × 24 MB is copied", `ecliptic.cameraState().then((s) => !s.copying && s.last && s.last.id)`, 90000); console.log(`took ${((Date.now() - t0) / 1000).toFixed(1)} s`);
const folder = (await js("ecliptic.galleryList()")).folder, find = () => sh("find", `"${folder}"`, "-type", "f").split("\n").map((f) => f.trim()).filter((f) => /\.(CR3|JPG)$/.test(f)); let files = find(); console.log(files.join("\n"));
check(files.length === 2 && files.every((f) => sha(adb("exec-out", `cat "${f}"`)) === sha(demo.photo)), "both files are exactly those of the camera"); demo.photo = drawing;

// ---- with the screen off, the pictures and the watch over the mount go on
await js(`window.ticks = 0; setInterval(() => ticks++, 250); window.series = null; ecliptic.cameraShoot({ count: 6, every: 6 }).then((r) => (series = r), (e) => (series = { error: e.message })); 0`);
await sleep(3000); const before = await js("ticks"), clock0 = Date.now(); sh("input", "keyevent", "26"); await sleep(1500); check(/mWakefulness=(Asleep|Dozing)/.test(sh("dumpsys", "power")), "the screen is off"); sh("dumpsys", "battery", "unplug");
await sleep(34000); const rate = ((await js("ticks")) - before) / ((Date.now() - clock0) / 250); check(rate > 0.8, `the page's clock runs at ${Math.round(rate * 100)}% with the screen off`);
const r = await js("series"); check(r?.done === 6, `a series of 6 pictures finished with the screen off: ${JSON.stringify(r)}`); if (mount) check(/Ready|Tracking/.test(await text("#stateText")), "the mount is still connected");
sh("dumpsys", "battery", "reset"); sh("input", "keyevent", "224"); sh("wm", "dismiss-keyguard"); await sleep(3000); check(find().length === 14, `12 more files: ${find().length}`);
await press('nav [data-view="gallery"]'); await sleep(2500); shot("5-gallery");

// ---- STOP in the notification, and moving by hand ends when the app is left
if (mount) {
  await press('nav [data-view="align"]'); await js(`document.querySelector("#alignTabs [data-t=orient]").click()`); await sleep(500); shot("6-position");
  await press('nav [data-view="sky"]'); await press('#sideTabs [data-t="move"]'); await js(`document.querySelector('#padSky [data-s="2"]').click()`);
  await js(`(() => { const b = document.querySelector("#padSky .keys .n"); b.setPointerCapture = () => {}; b.onpointerdown({ pointerId: 1 }); })()`); await until("holding an arrow moves the mount", `/Moving/.test(document.querySelector("#stateText").textContent)`, 6000); shot("7-move");
  sh("input", "keyevent", "3"); await until("leaving the app ends that", `!/Moving/.test(document.querySelector("#stateText").textContent)`, 6000);
  sh("am", "start", "-n", `${APP}/hadley.ecliptic.MainActivity`); await sleep(1500);
  await js(`(() => { const b = document.querySelector("#padSky .keys .n"); b.setPointerCapture = () => {}; b.onpointerdown({ pointerId: 1 }); })()`); await until("it moves again", `/Moving/.test(document.querySelector("#stateText").textContent)`, 6000);
  sh("am", "startservice", "-a", "stop", "-n", `${APP}/hadley.ecliptic.KeepService`); await until("STOP in the notification stops it", `!/Moving/.test(document.querySelector("#stateText").textContent)`, 6000);
}

// ---- night, sideways, and going on after disconnecting
await press("#redBtn"); await sleep(1500); shot("8-night"); await press("#redBtn"); sh("settings", "put", "system", "accelerometer_rotation", "0"); sh("settings", "put", "system", "user_rotation", "1"); await sleep(3000); shot("9-sideways"); sh("settings", "put", "system", "user_rotation", "0"); await sleep(2000);
await js("ecliptic.cameraDisconnect()"); if (mount) await press("#linkBtn"); await sleep(2000); check(!/isForeground=true/.test(sh("dumpsys", "activity", "services", APP)), "nothing keeps going once both are disconnected");
await press("#linkBtn"); await sleep(3000); console.log("looking for mounts:", await text("#found")); shot("10-connect");
const crash = sh("logcat", "-d", "-b", "crash"); check(!crash.includes(APP), `no crash${crash.includes(APP) ? `\n${crash.slice(0, 3000)}` : ""}`); console.log(sh("logcat", "-d", "-s", "HadleyEcliptic:*", "chromium:E").split("\n").slice(-30).join("\n"));
ws.close(); server.close(); demo.stop(); console.log(failed ? `${failed} NOT OK` : "all ok"); process.exit(failed ? 1 : 0);
