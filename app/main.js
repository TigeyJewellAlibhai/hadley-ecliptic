// Electron main process: window, device choosers, Windows location, firmware files and the demo mount.
// The Bluetooth and USB links themselves run in the window (src/link.js), through Chromium's own support.
const { app, BrowserWindow, ipcMain, dialog, powerSaveBlocker, session, shell } = require("electron");
const { execFile } = require("child_process"), crypto = require("crypto"), fs = require("fs"), path = require("path");
const { DemoMount } = require("./sim/mount.js");
const { DemoCamera } = require("./sim/camera.js"), { Camera, CAMERAS } = require("./camera/index.js"), { findCameras } = require("./camera/find.js");
const online = require("./online.js");

// The app was called Hadley Astra before 0.10. Its settings are copied once. The old folder stays as it is.
const before = path.join(app.getPath("appData"), "Hadley Astra"), home = path.join(app.getPath("appData"), "Hadley Ecliptic");
if (!app.commandLine.hasSwitch("user-data-dir")) {
  app.setPath("userData", home);
  if (fs.existsSync(before) && !fs.existsSync(path.join(home, "Local Storage"))) {
    const half = `${home}.new`;
    try {
      fs.rmSync(half, { recursive: true, force: true });
      for (const f of ["Local Storage", "online", "Local State", "Preferences"]) if (fs.existsSync(path.join(before, f))) fs.cpSync(path.join(before, f), path.join(half, f), { recursive: true });
      fs.rmSync(home, { recursive: true, force: true }); fs.renameSync(half, home);
    } catch { app.setPath("userData", before); } // the old app may still be running. The next start tries again
  }
}

const FW_DIR = path.join(__dirname, "firmware");
let win, demo = null, choosePort = null, chooseMount = null, ports = [], portName = "";
const emit = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };
const stopDemo = () => { if (demo) { demo.stop(); demo = null; } };
const md5 = (data) => crypto.createHash("md5").update(data).digest("hex");

const powershell = (args, timeout) => new Promise((resolve) => {
  const exe = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  execFile(exe, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", ...args], { timeout, windowsHide: true }, (_e, out) => resolve(String(out || "").trim().split("\n").pop()));
});

// Chromium only says that a port did not open. Windows knows why: "busy", "gone", "ok" (it opens now) or "" (unknown).
async function portProblem() {
  if (process.platform !== "win32" || !/^COM\d+$/.test(portName)) return "";
  const out = await powershell(["-Command", `$p = New-Object System.IO.Ports.SerialPort '${portName}'; if ([System.IO.Ports.SerialPort]::GetPortNames() -notcontains '${portName}') { 'gone' } else { try { $p.Open(); $p.Close(); 'ok' } catch { if ($_.Exception.GetBaseException() -is [UnauthorizedAccessException]) { 'busy' } else { 'gone' } } }`], 15000);
  return ["busy", "gone", "ok"].includes(out) ? out : "";
}

// Asks Windows itself where this computer is. Chromium's geolocation is left alone because it may ask Google instead.
async function locate() {
  if (process.platform !== "win32") throw new Error("Automatic location needs Windows");
  let r; try { r = JSON.parse(await powershell(["-File", path.join(__dirname, "locate.ps1")], 90000)); } catch { r = {}; }
  if (r.denied) throw new Error("Windows is not letting apps see your location");
  if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon) || Math.abs(r.lat) > 90 || Math.abs(r.lon) > 180) throw new Error("Windows could not work out your location");
  return { lat: r.lat, lon: r.lon, accuracy: r.accuracy };
}

// ---- requests from the window
const handle = (name, fn) => ipcMain.handle(name, async (_e, ...a) => { try { return { ok: true, value: await fn(...a) }; } catch (e) { return { ok: false, error: e.message }; } });
handle("connectDemo", (stand) => { stopDemo(); demo = new DemoMount(); demo.x.stand(...stand.map(Number)); demo.start(); });
handle("demoStand", (stand) => { if (demo) demo.x.stand(...stand.map(Number)); });
handle("demoFit", (chips) => { if (demo) demo.x.fit(...chips.map(Number)); });
handle("disconnectDemo", stopDemo);
handle("satellites", online.satellites);
handle("skyPhoto", online.skyPhoto);
handle("sendDemo", (line) => { if (!demo) throw new Error("Not connected"); const r = demo.handle(line); setImmediate(() => emit("line", r)); });
handle("locate", locate);
handle("portProblem", portProblem);
handle("openSettings", (page) => { if (["privacy-location", "bluetooth", "network-wifi"].includes(page)) return shell.openExternal(`ms-settings:${page}`); });
// The camera is on the network, so its connection runs here and not in the window. While it takes pictures the computer stays awake.
let camera = null, demoCamera = null, awake = null;
const endDemoCamera = () => { demoCamera?.stop(); demoCamera = null; };
const theCamera = () => {
  if (camera) return camera;
  camera = new Camera({ file: path.join(app.getPath("userData"), "camera.json"), folder: path.join(app.getPath("pictures"), "Hadley Ecliptic"), thumbs: path.join(app.getPath("userData"), "thumbs") });
  camera.gallery.on("change", () => emit("gallery"));
  camera.on("state", (s) => {
    const working = !!(s.run || s.busy || s.copying); if (working && awake === null) awake = powerSaveBlocker.start("prevent-app-suspension"); else if (!working && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
    if (s.phase === "off") endDemoCamera();
    emit("camera", s);
  });
  camera.on("lost", (text) => emit("cameraLost", text));
  return camera;
};
handle("cameraKinds", () => Object.entries(CAMERAS).map(([id, c]) => ({ id, name: c.name })));
handle("cameraState", () => theCamera().state());
handle("cameraFind", () => findCameras());
handle("cameraConnect", (kind, host) => theCamera().connect({ kind: String(kind), host: String(host).trim() }));
handle("cameraDemo", async (kind) => { const c = theCamera(); if (c.state().phase !== "off") throw new Error("Disconnect the camera first"); demoCamera = new DemoCamera(); await c.connect({ kind: String(kind), host: "127.0.0.1", port: await demoCamera.start(), demo: true }); });
handle("cameraDisconnect", () => theCamera().disconnect());
handle("cameraSet", (key, value) => theCamera().set(String(key), String(value)));
handle("cameraShoot", (how) => theCamera().shoot(how || {}));
handle("cameraStop", () => theCamera().stop());
handle("cameraLive", (on) => (on ? theCamera().liveOn() : theCamera().liveOff()));
handle("cameraFrame", () => theCamera().frame());
handle("cameraZoom", (zoom, x, y) => theCamera().zoom(Number(zoom), Number(x), Number(y)));
handle("cameraAim", (aim) => { theCamera().aim = aim && { label: String(aim.label || ""), ra: Number(aim.ra), dec: Number(aim.dec) }; });
handle("cameraCopy", (on) => { theCamera().copy = !!on; });
handle("galleryList", () => ({ folder: theCamera().gallery.folder, list: theCamera().gallery.list() }));
handle("galleryImage", (id, small) => theCamera().gallery.image(id, !!small));
handle("galleryKeep", (id, data) => theCamera().gallery.keepSmall(id, data));
handle("galleryLabel", (id, text) => theCamera().gallery.label(id, text));
handle("galleryShow", (id) => shell.showItemInFolder(theCamera().gallery.files(id)[0]));
handle("galleryChoose", async () => { const c = theCamera(), r = await dialog.showOpenDialog(win, { title: "Choose where pictures are saved", defaultPath: c.gallery.folder, properties: ["openDirectory", "createDirectory"] }); if (r.canceled) return false; c.setFolder(r.filePaths[0]); return true; });
handle("cameraFolder", async () => { const f = theCamera().gallery.folder; fs.mkdirSync(f, { recursive: true }); const e = await shell.openPath(f); if (e) throw new Error(e); });
const manifest = () => JSON.parse(fs.readFileSync(path.join(FW_DIR, "manifest.json"), "utf8"));
handle("firmwareInfo", manifest);
handle("firmwareImages", (board) => manifest().boards[board].map((i) => {
  const raw = fs.readFileSync(path.join(FW_DIR, board, i.file)), data = Buffer.concat([raw, Buffer.alloc((4 - (raw.length % 4)) % 4, 0xff)]); // flash writes are 4-byte aligned
  return { address: i.address, data, md5: md5(data) };
}));
handle("updateImage", async (board, own) => {
  if (!manifest().boards[board]) throw new Error("This app has no firmware for that board");
  let file = path.join(FW_DIR, board, "firmware.bin");
  if (own) { const r = await dialog.showOpenDialog(win, { title: "Choose a firmware.bin", filters: [{ name: "ESP32 firmware", extensions: ["bin"] }], properties: ["openFile"] }); if (r.canceled) return null; file = r.filePaths[0]; }
  const data = fs.readFileSync(file), chip = { 0: "esp32", 9: "esp32s3" }[data.length > 16 && data.readUInt16LE(12)]; // chip id in the image header
  if (data[0] !== 0xe9 || data.length < 100000) throw new Error("That file is not ESP32 firmware");
  if (chip !== board) throw new Error("That firmware is for a different chip than the one on the mount");
  return { data, md5: md5(data) };
});
handle("saveText", async (name, text) => { const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath("documents"), path.basename(name)) }); if (r.canceled) return false; fs.writeFileSync(r.filePath, text); return true; });
handle("openText", async () => { const r = await dialog.showOpenDialog(win, { filters: [{ name: "Settings", extensions: ["json"] }], properties: ["openFile"] }); return r.canceled ? null : fs.readFileSync(r.filePaths[0], "utf8"); });
ipcMain.on("port", (_e, id) => { if (choosePort) { portName = ports.find((p) => p.portId === id)?.portName || ""; choosePort(id || ""); choosePort = null; } });
ipcMain.on("mount", (_e, id) => { if (chooseMount) { chooseMount(id || ""); chooseMount = null; } });

// Two copies of the app would fight over the port and the Bluetooth link.
if (!app.requestSingleInstanceLock()) app.quit();
else app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  if (!app.hasSingleInstanceLock()) return;
  const ses = session.defaultSession, allowed = (p) => ["serial", "bluetooth"].includes(p);
  ses.setPermissionRequestHandler((_w, p, cb) => cb(allowed(p)));
  ses.setPermissionCheckHandler((_w, p) => allowed(p));
  ses.setDevicePermissionHandler((d) => d.deviceType === "serial");
  const showPorts = () => emit("ports", ports.map((p) => ({ id: p.portId, port: p.portName, name: p.displayName || "", vid: Number(p.vendorId), pid: Number(p.productId) })));
  // Boards come and go while the list is open, for example when one is put in flashing mode.
  ses.on("serial-port-added", (_e, p) => { ports = [...ports.filter((x) => x.portId !== p.portId), p]; if (choosePort) showPorts(); });
  ses.on("serial-port-removed", (_e, p) => { ports = ports.filter((x) => x.portId !== p.portId); if (choosePort) showPorts(); });
  ses.on("select-serial-port", (e, list, _w, cb) => {
    e.preventDefault();
    if (choosePort) choosePort("");
    choosePort = cb;
    ports = list;
    showPorts();
  });
  win = new BrowserWindow({ width: 1360, height: 860, minWidth: 700, minHeight: 600, backgroundColor: "#0c1014", autoHideMenuBar: true, title: "Hadley Ecliptic", icon: path.join(__dirname, "dist", "icon.ico"), webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  win.removeMenu();
  // Fires again and again while scanning, each time with the devices found so far.
  win.webContents.on("select-bluetooth-device", (e, devices, cb) => {
    e.preventDefault();
    chooseMount = cb;
    emit("mounts", devices.map((d) => ({ id: d.deviceId, name: d.deviceName })));
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith("https://")) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("before-input-event", (_e, i) => { if (i.type === "keyDown" && i.key === "F12") win.webContents.toggleDevTools(); });
  win.loadFile("dist/index.html", process.argv.includes("--demo") ? { hash: "demo" } : {});
});
// A camera that is left without a goodbye could keep its shutter open.
app.on("window-all-closed", async () => { stopDemo(); try { await camera?.disconnect(); } catch { /* it is gone already */ } endDemoCamera(); app.quit(); });
