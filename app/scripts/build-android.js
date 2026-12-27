// Puts the pages for the Android app into android/app/src/main/assets/www. The pages are those of the computer app, with a few words changed.
const fs = require("fs"), path = require("path"), { Buffer } = require("buffer"), root = path.join(__dirname, ".."), out = path.join(root, "../android/app/src/main/assets/www"), at = (f) => path.join(root, f);
const WORDS = [
  [/\bthis computer's\b/g, "this phone's"], [/\bthis computer\b/g, "this phone"], [/\bThis computer\b/g, "This phone"], [/\bthe computer\b/g, "the phone"],
  [/Pictures on the computer/g, "Pictures on the phone"], [/\bA click\b/g, "A tap"], [/\bClick\b/g, "Tap"], [/\bright-click a place\b/g, "hold a finger on a place"], [/laptop/g, "phone"], [/desktop telescope app/g, "Android telescope app"], [/"Show in folder"/g, '"Share"'], [/>Show in folder</g, ">Share<"],
];
const words = (text) => WORDS.reduce((t, [from, to]) => t.replace(from, to), text);
const shim = (f) => at(`android/shims/${f}.js`), SHIMS = { electron: shim("electron"), fs: shim("fs"), net: shim("net"), dgram: shim("dgram"), os: shim("os"), crypto: shim("crypto"), path: require.resolve("path-browserify"), events: require.resolve("events/"), "esptool-js": shim("esptool") };
const plugin = {
  name: "phone", setup(b) {
    b.onLoad({ filter: /[\\/]app[\\/](src|camera)[\\/][^\\/]+\.js$|online\.js$/ }, (a) => ({ contents: words(fs.readFileSync(a.path, "utf8")), loader: "js" }));
  },
};
async function build(to = out) {
  fs.rmSync(to, { recursive: true, force: true }); fs.mkdirSync(to, { recursive: true }); require("./notices.js");
  await require("esbuild").build({
    entryPoints: [at("android/entry.js")], bundle: true, format: "iife", target: "chrome83", minifySyntax: true, loader: { ".json": "json", ".txt": "text" }, alias: SHIMS, define: { __dirname: '"/www"', global: "globalThis" }, inject: [at("android/globals.js")],
    plugins: [plugin], outfile: path.join(to, "app.js"), logLevel: "warning",
  });
  // The demo mount is WebAssembly, which needs its own word in the security policy.
  const html = words(fs.readFileSync(at("src/index.html"), "utf8")).replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'").replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">').replace("<html ", '<html class="android wait" ').replace('<link rel="stylesheet" href="style.css">', '<link rel="stylesheet" href="style.css">\n<link rel="stylesheet" href="phone.css">');
  if (!/wasm-unsafe-eval[\s\S]*viewport|viewport[\s\S]*wasm-unsafe-eval/.test(html) || !html.includes("phone.css")) throw new Error("index.html has changed. Look at build-android.js");
  fs.writeFileSync(path.join(to, "index.html"), html);
  for (const [from, name] of [["src/style.css", "style.css"], ["android/phone.css", "phone.css"], ["android/old.html", "old.html"], ["assets/icon-small.svg", "icon-small.svg"], ["sim/mount.wasm", "mount.wasm"], ["sim/photo.jpg", "photo.jpg"], ["firmware/manifest.json", "firmware/manifest.json"], ...["esp32", "esp32s3"].map((b) => [`firmware/${b}/firmware.bin`, `firmware/${b}/firmware.bin`]), ["../THIRD_PARTY_NOTICES.txt", "notices.txt"]]) { fs.mkdirSync(path.dirname(path.join(to, name)), { recursive: true }); fs.copyFileSync(at(from), path.join(to, name)); }
  fs.cpSync(at("data/pictures"), path.join(to, "pictures"), { recursive: true });
}
module.exports = { build, words };
if (require.main === module) build().catch((e) => { console.error(e.message); process.exit(1); });
