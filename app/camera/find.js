// Looks for cameras on the networks that this computer is on. Newer cameras answer a Bonjour question, older ones announce themselves over UPnP.
const dgram = require("dgram"), net = require("net"), os = require("os"), { PORT } = require("./ptpip.js");
const SERVICE = "urn:schemas-canon-com:service:ICPO-WFTEOSSystemService:1", OWN_NETWORK = "192.168.1.2"; // the address that an EOS gives itself on its own network
const name = (s) => Buffer.concat([...s.split(".").map((p) => Buffer.concat([Buffer.from([p.length]), Buffer.from(p)])), Buffer.from([0])]);
// "Who offers _ptp._tcp here? Answer to me directly."
const QUESTION = Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]), name("_ptp._tcp.local"), Buffer.from([0, 12, 0x80, 1])]);
const SEARCH = Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: ${SERVICE}\r\n\r\n`);
const isCamera = (m) => { const s = m.toString("latin1"); return /ICPO-|schemas-canon-com/.test(s) || (m.length > 12 && (m[2] & 0x80) !== 0 && s.includes("\x04_ptp\x04_tcp")); };
const answers = (host) => new Promise((res) => { const s = net.connect({ host, port: PORT }), end = (v) => { s.destroy(); res(v); }; s.setTimeout(1500, () => end(false)); s.on("connect", () => end(true)); s.on("error", () => end(false)); });

async function findCameras(ms = 4000) {
  const found = new Set(), sockets = [], mine = Object.values(os.networkInterfaces()).flat().filter((i) => i.family === "IPv4" && !i.internal).map((i) => i.address);
  const socket = (port, ready) => { const s = dgram.createSocket({ type: "udp4", reuseAddr: true }); sockets.push(s); s.on("error", () => {}); s.on("message", (m, from) => { if (!mine.includes(from.address) && isCamera(m)) found.add(from.address); }); return s.bind(port, () => { try { ready(s); } catch { /* this network does not do multicast */ } }); };
  for (const address of mine) socket(0, (s) => {
    s.setMulticastInterface(address);
    const ask = () => { s.send(QUESTION, 5353, "224.0.0.251", () => {}); s.send(SEARCH, 1900, "239.255.255.250", () => {}); };
    ask(); setTimeout(() => { try { ask(); } catch { /* closed meanwhile */ } }, 1200);
  });
  socket(1900, (s) => { for (const address of mine) try { s.addMembership("239.255.255.250", address); } catch { /* as above */ } });
  for (const end = Date.now() + ms; Date.now() < end && !found.size; ) await new Promise((r) => setTimeout(r, 100));
  for (const s of sockets) try { s.close(); } catch { /* never opened */ }
  if (!found.size && mine.some((a) => a.startsWith("192.168.1.")) && !mine.includes(OWN_NETWORK) && (await answers(OWN_NETWORK))) found.add(OWN_NETWORK);
  return [...found];
}
module.exports = { findCameras, isCamera, QUESTION };
