// Writes THIRD_PARTY_NOTICES.txt from the licence files of everything that ships with the app or the firmware.
const fs = require("fs"), path = require("path"), app = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(app, f), "utf8").trim();
const mod = (name) => { const dir = `node_modules/${name}`, file = fs.readdirSync(path.join(app, dir)).find((f) => /^licen[sc]e/i.test(f)); return file ? read(`${dir}/${file}`) : read(`${dir}/astronomy.js`).match(/\/\*\*([\s\S]*?)\*\//)[1].replace(/^\s*@preserve\s*/, "").replace(/^ {4}/gm, "").trim(); };
const version = (name) => require(path.join(app, "node_modules", name, "package.json")).version, apache = mod("geomagnetism");
const parts = [
  ...["astronomy-engine", "satellite.js", "pako", "atob-lite"].map((n) => [`${n} ${version(n)}`, mod(n)]),
  ...["buffer", "base64-js", "ieee754", "events", "path-browserify"].map((n) => [`In the Android app: ${n} ${version(n)}`, mod(n)]),
  ["d3-celestial, star and constellation data (https://github.com/ofrohn/d3-celestial)", read("data/licences/d3-celestial.txt")],
  [`geomagnetism ${version("geomagnetism")} (https://github.com/naturalatlas/geomagnetism) and esptool-js ${version("esptool-js")} (https://github.com/espressif/esptool-js)\nIn the firmware: ESP-IDF, the Bluetooth stack and the BLE library (https://github.com/espressif/esp-idf)`, apache],
  ["In the firmware: Arduino core for the ESP32 (https://github.com/espressif/arduino-esp32)\nThe complete source of the firmware is in this project, so it can be rebuilt with a changed version of the core.", read("data/licences/LGPL-2.1.txt")],
  ["Electron and Chromium, in the Windows folder", "See LICENSE.electron.txt and LICENSES.chromium.html next to the program."],
  ["Data and pictures", `HYG star database 4.1 by David Nash (https://github.com/astronexus/HYG-Database): CC BY-SA 4.0
OpenNGC by Mattia Verga (https://github.com/mattiaverga/OpenNGC): CC BY-SA 4.0
app/data/catalog.json and app/data/info.json are made from these and from d3-celestial: shortened, combined and rounded. Those two files are shared under CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/).

The pictures in app/data/pictures keep their own licences. All were made smaller, and some were cropped, processed or wrapped around a ball. app/data/pictures/credits.json names the author and licence of each, and so does the app.`],
];
const line = "=".repeat(78);
fs.writeFileSync(path.join(app, "../THIRD_PARTY_NOTICES.txt"), `Hadley Ecliptic uses the work of others. Their licences follow.\n\n${parts.map(([t, x]) => `${line}\n${t}\n${line}\n\n${x}\n`).join("\n")}`);
