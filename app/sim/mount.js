// Demo mount: runs the real firmware logic, compiled to WebAssembly, against pretend motors.
const fs = require("fs"), path = require("path");

class DemoMount {
  constructor() {
    const mod = new WebAssembly.Module(fs.readFileSync(path.join(__dirname, "mount.wasm")));
    const wasi = new Proxy({}, { get: () => () => 52 }); // the firmware logic uses no system calls
    this.x = new WebAssembly.Instance(mod, { wasi_snapshot_preview1: wasi }).exports;
    this.x._initialize?.();
    this.x.init();
    this.at = this.x.buffer();
  }
  // via: 1 is a trusted cable, 0 a Bluetooth link, 2 a Bluetooth link that has just connected
  handle(line, via = 1) {
    const mem = () => new Uint8Array(this.x.memory.buffer);
    const b = Buffer.from(line.slice(0, 4000) + "\0");
    mem().set(b, this.at);
    this.x.handle(via);
    const m = mem();
    return Buffer.from(m.subarray(this.at, m.indexOf(0, this.at))).toString();
  }
  step(seconds) { this.x.step(seconds); }
  start() { let last = Date.now(); this.timer = setInterval(() => { const n = Math.floor((Date.now() - last) / 10); if (n > 0) { this.step(n / 100); last += n * 10; } }, 20); }
  stop() { clearInterval(this.timer); }
}
module.exports = { DemoMount };
