import { call } from "../native.js";
import { Buffer } from "buffer";
export const randomBytes = (n) => Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
export const createHash = (kind) => { const parts = []; return { update(d) { parts.push(typeof d === "string" ? Buffer.from(d) : d); return this; }, digest: (how) => { const b = Buffer.from(call("hash", kind, Buffer.concat(parts).toString("base64")), "base64"); return how ? b.toString(how) : b; } }; };
