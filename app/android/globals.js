export { Buffer } from "buffer";
// Not in every WebView that the app still runs in.
for (const c of [Array, String, Uint8Array]) if (!c.prototype.at) Object.defineProperty(c.prototype, "at", { value(i) { return this[i < 0 ? this.length + i : i]; }, configurable: true, writable: true });
if (!globalThis.structuredClone) globalThis.structuredClone = (v) => JSON.parse(JSON.stringify(v));
