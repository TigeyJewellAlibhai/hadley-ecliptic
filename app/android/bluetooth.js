// Web Bluetooth, which Android's web view does not have, as far as link.js uses it. The radio itself is in Ble.java.
import { ask, call, on } from "./native.js";
import { Buffer } from "buffer";
class Heard extends Event { #b; constructor(b) { super("characteristicvaluechanged"); this.#b = b; } get target() { return { value: this.#b }; } }
let choosing = null; const devices = new Map();
class Device extends EventTarget {
  constructor(id, name) {
    super(); this.id = id; this.name = name;
    const tx = new EventTarget(), rx = { writeValueWithoutResponse: (b) => ask("bleWrite", Buffer.from(b).toString("base64")) };
    tx.startNotifications = async () => {}; this.tx = tx; // Java has switched them on by the time connect answers
    this.gatt = { connect: async () => { await ask("bleConnect", id); return { getPrimaryService: async () => ({ getCharacteristic: async (u) => (u.startsWith("6e400003") ? tx : rx) }) }; }, disconnect: () => { call("bleClose"); } };
  }
}
on("bleData", (id, data) => { const d = devices.get(id), b = Buffer.from(data, "base64"); if (d) d.tx.dispatchEvent(new Heard(b)); });
on("bleClosed", (id) => devices.get(id)?.dispatchEvent(new Event("gattserverdisconnected")));
let tell = () => {};
export const onMounts = (fn) => (tell = fn);
export const chooseMount = (id) => choosing?.(id);
on("bleFound", (id, name) => { if (!choosing) return; choosing.found.set(id, name || choosing.found.get(id) || ""); tell([...choosing.found].map(([i, n]) => ({ id: i, name: n }))); });
const cancelled = () => Object.assign(new Error("Cancelled"), { name: "NotFoundError" });
Object.defineProperty(navigator, "bluetooth", { configurable: true, value: {
  async requestDevice() {
    choosing?.(""); const found = new Map(); let me;
    const chosen = new Promise((yes, no) => { me = choosing = (id) => { if (choosing === me) choosing = null; call("bleStop"); if (id) yes(id); else no(cancelled()); }; me.found = found; }); chosen.catch(() => {});
    try { await ask("bleScan"); } catch (e) { if (choosing === me) choosing = null; throw e; }
    if (choosing !== me) { if (!choosing) call("bleStop"); }
    const id = await chosen; if (!devices.has(id)) devices.set(id, new Device(id, found.get(id))); return devices.get(id);
  },
} });
