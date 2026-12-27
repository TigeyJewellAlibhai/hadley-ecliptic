// The few parts of Electron that online.js uses.
import { ask, call } from "../native.js";
import { Buffer } from "buffer";
const paths = call("paths");
export const app = { getPath: (name) => paths[name] };
export const net = {
  async fetch(url, { headers = {}, signal } = {}) {
    const late = new Promise((_, no) => signal?.addEventListener("abort", () => no(new Error("No answer in time")), { once: true })), r = await Promise.race([ask("http", url, headers["User-Agent"] || ""), late]), body = Buffer.from(r.body, "base64");
    return { status: r.status, text: async () => body.toString("utf8"), arrayBuffer: async () => body };
  },
};
