// Copies finished PlatformIO builds into the app. Run after `pio run` in ../firmware.
const fs = require("fs"), path = require("path"), os = require("os");
const out = path.join(__dirname, "../firmware"), packages = path.join(process.env.PLATFORMIO_CORE_DIR || path.join(os.homedir(), ".platformio"), "packages");
const boot = fs.readdirSync(packages).filter((d) => d.startsWith("framework-arduinoespressif32")).map((d) => path.join(packages, d, "tools/partitions/boot_app0.bin")).find((f) => fs.existsSync(f));
const header = fs.readFileSync(path.join(__dirname, "../../firmware/src/protocol.h"), "utf8"), version = /ECLIPTIC_VERSION "([^"]+)"/.exec(header)[1], boards = {}, pins = {};
// The app needs each board's first wiring and usable pins before the board runs this firmware.
const numbers = (s) => s.split(",").map(Number);
for (const [, board, first, i2c, usable] of header.matchAll(/ECLIPTIC_BOARD "(\w+)"\s+#define ECLIPTIC_PINS ([\d, ]+)\s+#define ECLIPTIC_I2C ([\d, ]+)\s+#define ECLIPTIC_USABLE ([\d, ]+)/g)) pins[board] = { first: numbers(first), i2c: numbers(i2c), usable: numbers(usable) };
for (const [board, start] of [["esp32", 0x1000], ["esp32s3", 0]]) {
  const build = path.join(__dirname, "../../firmware/.pio/build", board);
  const images = [[start, path.join(build, "bootloader.bin")], [0x8000, path.join(build, "partitions.bin")], [0xe000, boot], [0x10000, path.join(build, "firmware.bin")]];
  fs.mkdirSync(path.join(out, board), { recursive: true });
  for (const [, f] of images) fs.copyFileSync(f, path.join(out, board, path.basename(f)));
  boards[board] = images.map(([address, f]) => ({ address, file: path.basename(f) }));
}
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify({ version, pins, boards }, null, 2));
console.log("firmware", version, "copied for", Object.keys(boards).join(" and "));
