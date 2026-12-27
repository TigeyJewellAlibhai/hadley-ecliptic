// Node's fs, as far as the camera, the gallery and the caches use it. Java only opens files in the app's own folders. /www is what ships with the app.
import { ask, call } from "../native.js";
import { Buffer } from "buffer";
const raw = (data) => (typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data.buffer, data.byteOffset, data.byteLength)).toString("base64");
const handles = new Map(); let next = 10;
const fs = {
  constants: { W_OK: 2 },
  readFileSync(file, how) { const b = Buffer.from(call("fsRead", file, 0, -1), "base64"); return how ? b.toString(how) : b; },
  writeFileSync: (file, data) => call("fsWrite", file, raw(data), false),
  appendFileSync: (file, data) => call("fsWrite", file, raw(data), true),
  existsSync: (file) => call("fsExists", file),
  mkdirSync: (dir) => call("fsMkdir", dir),
  accessSync: (dir) => { if (!call("fsExists", dir)) throw new Error("That folder is not there"); },
  renameSync: (from, to) => call("fsRename", from, to),
  copyFileSync: (from, to) => call("fsCopy", from, to),
  rmSync: (file) => call("fsRemove", file),
  statSync: (file) => call("fsStat", file),
  readdirSync(dir, how) { const all = call("fsList", dir); return how?.withFileTypes ? all.map((f) => ({ name: f.name, isFile: () => !f.dir, isDirectory: () => f.dir })) : all.map((f) => f.name); },
  openSync(file) { fs.statSync(file); handles.set(++next, file); return next; },
  readSync(h, into, offset, size, from) { const b = Buffer.from(call("fsRead", handles.get(h), from, size), "base64"); b.copy(into, offset); return b.length; },
  closeSync: (h) => handles.delete(h),
  promises: { async open(file) { await ask("fsAppend", file, "", false); return { writeFile: (b) => ask("fsAppend", file, raw(b), true), close: async () => {} }; } },
};
export default fs;
export const { constants, readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync, accessSync, renameSync, copyFileSync, rmSync, statSync, readdirSync, openSync, readSync, closeSync, promises } = fs;
