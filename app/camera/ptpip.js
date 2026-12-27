// PTP/IP: the picture transfer protocol over a network, which Canon and other cameras speak on port 15740.
// Commands go over one connection, one at a time. A second connection carries events and has to stay open.
const net = require("net"), { EventEmitter } = require("events");
const PORT = 15740, OK = 0x2001, BUSY = 0x2019;
const T = { initCommand: 1, initCommandAck: 2, initEvent: 3, initEventAck: 4, initFail: 5, request: 6, response: 7, event: 8, startData: 9, data: 10, cancel: 11, endData: 12, ping: 13, pong: 14 };
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32LE(x >>> 0, i * 4)); return b; };
const packet = (type, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8, type), body]); };
const text = (s) => Buffer.from(`${s}\0`, "utf16le");
const MAX = 64 << 20; // no single packet comes close to this, so a longer one means that this is not a camera

// Cuts the incoming bytes into packets.
function onPackets(socket, take, bad) {
  let held = [], size = 0;
  socket.on("data", (chunk) => {
    held.push(chunk); size += chunk.length;
    while (size >= 8) {
      if (held[0].length < 8) held = [Buffer.concat(held)];
      const need = held[0].readUInt32LE(0); if (need < 8 || need > MAX) return bad(new Error("That device does not answer like a camera"));
      if (size < need) return;
      const all = held.length > 1 ? Buffer.concat(held) : held[0], rest = all.subarray(need);
      held = rest.length ? [rest] : []; size = rest.length;
      take(all.readUInt32LE(4), all.subarray(8, need));
    }
  });
}

class PtpError extends Error { constructor(code, op) { super(`The camera answered ${code.toString(16)} to ${op.toString(16)}`); this.code = code; } }

class PtpIp extends EventEmitter { // "closed" (error): the link is gone, once. "trace" (operation, parameters, answer): for the log
  constructor() { super(); this.turn = Promise.resolve(); this.id = 0; this.waiting = null; this.over = null; this.sockets = []; }

  // Opens one of the two connections. wait: how long the first answer may take, as somebody may have to press OK on the camera.
  open(host, port, hello, wait) {
    return new Promise((resolve, reject) => {
      const s = net.connect({ host, port }); this.sockets.push(s); s.setNoDelay(true); s.setKeepAlive(true, 10000);
      let timer = setTimeout(() => fail(Object.assign(new Error("No answer from the camera"), { code: "ETIMEDOUT" })), 6000), first = true;
      const fail = (e) => { clearTimeout(timer); s.destroy(); reject(e); this.end(e); };
      s.on("connect", () => { clearTimeout(timer); timer = setTimeout(() => fail(new Error("The camera did not accept the connection in time")), wait); s.write(hello); });
      s.on("error", fail); s.on("close", () => fail(new Error("The camera closed the connection")));
      onPackets(s, (type, body) => {
        if (!first) return this.receive(s, type, body);
        first = false; clearTimeout(timer);
        if (type === T.initFail) return fail(Object.assign(new Error("The camera refused the connection"), { refused: true }));
        if (type !== T.initCommandAck && type !== T.initEventAck) return fail(new Error("That device does not answer like a camera"));
        resolve({ socket: s, body });
      }, fail);
    });
  }
  async connect({ host, port = PORT, guid, name, wait = 90000 }) {
    const a = await this.open(host, port, packet(T.initCommand, guid, text(name), u32(0x10000)), wait);
    this.command = a.socket;
    await this.open(host, port, packet(T.initEvent, a.body.subarray(0, 4)), 10000);
  }
  receive(s, type, body) {
    if (type === T.ping) return void s.write(packet(T.pong));
    const w = this.waiting; if (!w || s !== this.command) return;
    if (type === T.data || type === T.endData) { w.data.push(Buffer.from(body.subarray(4))); w.touch(); }
    else if (type === T.response && body.readUInt32LE(2) === w.id) w.done(body.readUInt16LE(0));
  }
  // One command. Answers with the data that the camera sent, or fails with the camera's code.
  ask(op, params = [], send = null, timeout = 15000) {
    const run = this.turn.then(() => new Promise((resolve, reject) => {
      if (this.over) return reject(this.over);
      const id = this.id++, code = Buffer.alloc(2); code.writeUInt16LE(op); let timer;
      const settle = (fn, v) => { clearTimeout(timer); this.waiting = null; fn(v); };
      const w = (this.waiting = {
        id, data: [], fail: (e) => settle(reject, e),
        touch: () => { clearTimeout(timer); timer = setTimeout(() => this.end(new Error("The camera stopped answering")), timeout); },
        done: (c) => { this.emit("trace", op, params, c); return c === OK ? settle(resolve, Buffer.concat(w.data)) : settle(reject, new PtpError(c, op)); },
      });
      w.touch();
      this.command.write(packet(T.request, u32(send ? 2 : 1), code, u32(id, ...params)));
      if (send) { this.command.write(packet(T.startData, u32(id, send.length, 0))); this.command.write(packet(T.endData, u32(id), send)); }
    }));
    this.turn = run.catch(() => {}); return run;
  }
  end(e) {
    if (this.over) return; this.over = e;
    for (const s of this.sockets) s.destroy();
    this.waiting?.fail(e); this.emit("closed", e);
  }
}
module.exports = { PtpIp, PtpError, PORT, BUSY, T, u32, packet, onPackets };
