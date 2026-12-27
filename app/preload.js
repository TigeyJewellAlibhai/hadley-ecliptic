const { contextBridge, ipcRenderer } = require("electron");
const call = (name) => async (...a) => { const r = await ipcRenderer.invoke(name, ...a); if (!r.ok) throw new Error(r.error); return r.value; };
const on = (name) => (fn) => ipcRenderer.on(name, (_e, d) => fn(d));
contextBridge.exposeInMainWorld("ecliptic", {
  connectDemo: call("connectDemo"), disconnectDemo: call("disconnectDemo"), sendDemo: call("sendDemo"), demoStand: call("demoStand"), demoFit: call("demoFit"),
  satellites: call("satellites"), skyPhoto: call("skyPhoto"),
  windows: process.platform === "win32", locate: call("locate"), portProblem: call("portProblem"), openSettings: call("openSettings"),
  firmwareInfo: call("firmwareInfo"), firmwareImages: call("firmwareImages"), updateImage: call("updateImage"),
  saveText: call("saveText"), openText: call("openText"), choosePort: (id) => ipcRenderer.send("port", id), chooseMount: (id) => ipcRenderer.send("mount", id),
  cameraKinds: call("cameraKinds"), cameraState: call("cameraState"), cameraFind: call("cameraFind"), cameraConnect: call("cameraConnect"), cameraDemo: call("cameraDemo"), cameraDisconnect: call("cameraDisconnect"),
  cameraSet: call("cameraSet"), cameraShoot: call("cameraShoot"), cameraStop: call("cameraStop"), cameraFolder: call("cameraFolder"), cameraAim: call("cameraAim"), cameraCopy: call("cameraCopy"), galleryList: call("galleryList"), galleryImage: call("galleryImage"), galleryKeep: call("galleryKeep"), galleryLabel: call("galleryLabel"), galleryShow: call("galleryShow"), galleryChoose: call("galleryChoose"), onGallery: on("gallery"), cameraLive: call("cameraLive"), cameraFrame: call("cameraFrame"), cameraZoom: call("cameraZoom"), onCamera: on("camera"), onCameraLost: on("cameraLost"),
  onLine: on("line"), onPorts: on("ports"), onMounts: on("mounts"),
});
