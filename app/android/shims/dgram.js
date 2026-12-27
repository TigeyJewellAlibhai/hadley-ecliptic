// Node's dgram, as far as camera/find.js uses it.
import { call, on } from "../native.js";
import { EventEmitter } from "events";
import { Buffer } from "buffer";
const open = new Map(); let id = 0;
class Udp extends EventEmitter {
  constructor() { super(); this.id = ++id; open.set(this.id, this); }
  bind(port, ready) { call("udpOpen", this.id, port); if (ready) queueMicrotask(ready); return this; }
  setMulticastInterface(address) { call("udpVia", this.id, address); }
  addMembership(group, address) { call("udpJoin", this.id, group, address); }
  send(data, port, host, done) { if (!open.has(this.id)) throw new Error("Closed"); call("udpSend", this.id, Buffer.from(data).toString("base64"), port, host); done?.(); }
  close() { open.delete(this.id); call("udpClose", this.id); }
}
on("udp", (n, data, address) => open.get(n)?.emit("message", Buffer.from(data, "base64"), { address }));
export const createSocket = () => new Udp();
