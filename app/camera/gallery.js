// The pictures on this computer: an ordinary folder, with one folder in it for each day. gallery.json in it holds what the files cannot say, such as the label.
const fs = require("fs"), path = require("path"), crypto = require("crypto"), { EventEmitter } = require("events");
const KINDS = /\.(jpe?g|cr3|cr2)$/i, INDEX = "gallery.json", isJpeg = (f) => /\.jpe?g$/i.test(f), stem = (f) => f.replace(/\.\w+$/, "");
const clean = (s) => String(s ?? "").replace(/[^\p{L}\p{N} .+()'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 60);
const read = (file, from, size) => { const h = fs.openSync(file, "r"); try { const b = Buffer.alloc(size); return b.subarray(0, fs.readSync(h, b, 0, size, from)); } finally { fs.closeSync(h); } };

// The picture inside a Canon RAW file. CR3 has one of 1620 x 1080 in a box called PRVW, CR2 has a large one that its first directory points at.
function rawPreview(file) {
  const b = read(file, 0, 4 << 20); if (b[0] === 0xff && b[1] === 0xd8) return fs.readFileSync(file);
  const box = b.indexOf("PRVW"); if (box > 0) { const start = b.indexOf(Buffer.from([0xff, 0xd8, 0xff]), box); if (start > 4 && start - box < 64) { const size = b.readUInt32BE(start - 4); return size > 1000 && start + size <= b.length ? b.subarray(start, start + size) : null; } }
  if (b.toString("latin1", 0, 2) === "II" && b.length > 64) { const dir = b.readUInt32LE(4), tag = {}; if (dir + 2 > b.length) return null; for (let i = 0, n = b.readUInt16LE(dir); i < n && dir + 14 + i * 12 <= b.length; i++) tag[b.readUInt16LE(dir + 2 + i * 12)] = b.readUInt32LE(dir + 10 + i * 12); if (tag[0x111] && tag[0x117] < 30e6) { const j = read(file, tag[0x111], tag[0x117]); return j[0] === 0xff && j[1] === 0xd8 ? j : null; } }
  return null;
}

class Gallery extends EventEmitter { // "change"
  constructor({ folder, thumbs }) { super(); this.folder = folder; this.thumbs = thumbs; }
  notes() { try { const n = JSON.parse(fs.readFileSync(path.join(this.folder, INDEX), "utf8")); return n && typeof n === "object" && !Array.isArray(n) ? n : {}; } catch (e) { if (e.code !== "ENOENT") this.broken = true; return {}; } }
  note(id, facts) {
    this.broken = false; const n = this.notes(), file = path.join(this.folder, INDEX);
    if (this.broken) fs.copyFileSync(file, `${file}.old`); // unreadable, so kept aside instead of lost
    n[id] = { ...n[id], ...facts }; fs.writeFileSync(`${file}.new`, JSON.stringify(n, null, 1)); fs.renameSync(`${file}.new`, file);
  }
  // Newest first. RAW and JPEG of one picture are one entry. id: the path in the folder, without the ending.
  list() {
    const notes = this.notes(), found = new Map(), look = (dir) => {
      let items; try { items = fs.readdirSync(path.join(this.folder, dir), { withFileTypes: true }); } catch { return; }
      for (const i of items) {
        if (i.isDirectory() && !dir) look(i.name); if (!i.isFile() || !KINDS.test(i.name)) continue;
        const file = dir ? `${dir}/${i.name}` : i.name, id = stem(file); let e = found.get(id);
        if (!e) { let at = 0; try { at = fs.statSync(path.join(this.folder, file)).mtimeMs; } catch { continue; } found.set(id, (e = { id, name: stem(i.name), at, label: "", ...notes[id], files: [] })); }
        e.files.push(i.name.slice(e.name.length + 1).toUpperCase());
      }
    };
    look(""); return [...found.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
  }
  // Only files in the folder, whatever the window asks for.
  files(id) {
    const at = path.resolve(this.folder, String(id)), dir = path.dirname(at); if (!at.startsWith(path.resolve(this.folder) + path.sep)) throw new Error("That is not in the gallery");
    let names; try { names = fs.readdirSync(dir); } catch { names = []; }
    const mine = names.filter((n) => KINDS.test(n) && stem(n) === path.basename(at)).sort((a, b) => isJpeg(b) - isJpeg(a)); if (!mine.length) throw new Error("That picture is not in the folder any more"); return mine.map((n) => path.join(dir, n));
  }
  small(file) { const s = fs.statSync(file); return path.join(this.thumbs, `${crypto.createHash("sha256").update(`${file}|${s.mtimeMs}|${s.size}`).digest("hex").slice(0, 24)}.jpg`); }
  // Answers with { jpeg, small }. The window makes the small one from the large one, once, and hands it back to keep.
  image(id, small) {
    const file = this.files(id)[0]; if (small) try { return { jpeg: fs.readFileSync(this.small(file)), small: true }; } catch { /* not made yet */ }
    const jpeg = isJpeg(file) ? fs.readFileSync(file) : rawPreview(file); if (!jpeg) throw new Error("This RAW file has no picture that the app can show"); return { jpeg, small: false };
  }
  keepSmall(id, data) { const b = Buffer.from(data); if (b[0] !== 0xff || b[1] !== 0xd8 || b.length > 500000) return; fs.mkdirSync(this.thumbs, { recursive: true }); fs.writeFileSync(this.small(this.files(id)[0]), b); }
  label(id, text) { this.files(id); this.note(String(id), { label: clean(text) }); this.emit("change"); }

  // Writes one file from the camera. facts: label, at and more. Answers with the picture's id.
  async save(name, pieces, facts, dir) {
    const to = path.join(this.folder, dir), title = clean(facts.label).replace(/[. ]+$/, ""), { name: own, ext } = path.parse(path.basename(name.replace(/[^\w.-]/g, "_")) || "picture"); fs.mkdirSync(to, { recursive: true });
    const base = title ? `${own} ${title}` : own; let file, id; for (let i = 1; ; i++) {
      const n = `${base}${i > 1 ? `-${i}` : ""}`; file = path.join(to, n + ext); id = `${dir}/${n}`;
      // The RAW and the JPEG of one picture belong together. Any other file with this name stays as it is.
      const others = fs.readdirSync(to).filter((f) => KINDS.test(f) && stem(f) === n); if (!others.length || (!fs.existsSync(file) && this.notes()[id]?.at === facts.at)) break;
    }
    const part = `${file}.part`, out = await fs.promises.open(part, "w");
    try { for await (const b of pieces) await out.writeFile(b); await out.close(); fs.renameSync(part, file); } catch (e) { await out.close().catch(() => {}); fs.rmSync(part, { force: true }); throw e; }
    this.note(id, facts); this.emit("change"); return id;
  }
}
module.exports = { Gallery, rawPreview };
