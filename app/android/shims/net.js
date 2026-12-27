// Node's net. Connections to the network go through Java, which keeps them on the Wi-Fi. The demo camera is in this same page, so its connections never leave it.
import { call, on } from "../native.js";
import { EventEmitter } from "events";
import { Buffer } from "buffer";
const open = new Map(), servers = new Map(); let id = 0, port = 50000;
class Socket extends EventEmitter {
  writable = true; destroyed = false;
  setNoDelay() {} setKeepAlive() {}
  setTimeout(ms, fn) { this.timer = setTimeout(() => !this.destroyed && fn(), ms); }
  gone(error) { if (this.destroyed) return; this.destroyed = true; this.writable = false; clearTimeout(this.timer); open.delete(this.id); if (error && this.listenerCount("error")) this.emit("error", error); this.emit("close"); }
}
class Wire extends Socket {
  constructor(to) { super(); this.id = ++id; open.set(this.id, this); call("tcpOpen", this.id, to.host, to.port); }
  write(b) { if (!this.destroyed) call("tcpWrite", this.id, Buffer.from(b).toString("base64")); }
  destroy() { if (this.destroyed) return; call("tcpClose", this.id); this.gone(); }
}
class Inside extends Socket {
  write(b) { const copy = Buffer.from(b); queueMicrotask(() => { if (!this.destroyed && !this.other.destroyed) this.other.emit("data", copy); }); }
  destroy() { if (this.destroyed) return; const o = this.other; this.gone(); queueMicrotask(() => o.gone()); }
}
on("tcp", (n, what, data, code) => {
  const s = open.get(n); if (!s) return;
  if (what === "open") s.emit("connect"); else if (what === "data") s.emit("data", Buffer.from(data, "base64")); else s.gone(what === "error" ? Object.assign(new Error(data), { code }) : null);
});
export function connect({ host, port: p }) {
  const server = host === "127.0.0.1" && servers.get(p); if (!server) return new Wire({ host, port: p });
  const a = new Inside(), b = new Inside(); a.other = b; b.other = a; queueMicrotask(() => { server.meet(b); a.emit("connect"); }); return a;
}
export const createServer = (meet) => ({ meet, listen(_p, _host, ready) { this.port = ++port; servers.set(this.port, this); queueMicrotask(ready); return this; }, address() { return { port: this.port }; }, close() { servers.delete(this.port); } });
