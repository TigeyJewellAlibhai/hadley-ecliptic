// Who made what the app is built from.
import pictures from "../data/pictures/credits.json" with { type: "json" };
import notices from "../../THIRD_PARTY_NOTICES.txt";
import { LICENCES } from "./info.js";

const link = (t, u) => `<a href="${u}" target="_blank">${t}</a>`;
const BY_SA = link("CC BY-SA 4.0", LICENCES["CC BY-SA 4.0"]);
const ROWS = [
  ["Stars and constellation lines", `${link("d3-celestial", "https://github.com/ofrohn/d3-celestial")} by Olaf Frohn, BSD 3-Clause`],
  ["Facts about stars", `${link("HYG database", "https://github.com/astronexus/HYG-Database")} by David Nash, ${BY_SA}. Shortened and rounded`],
  ["Galaxies, clusters, nebulae", `${link("OpenNGC", "https://github.com/mattiaverga/OpenNGC")} by Mattia Verga, ${BY_SA}. Shortened`],
  ["Sun, Moon and planets", `${link("Astronomy Engine", "https://github.com/cosinekitty/astronomy")} by Don Cross, MIT`],
  ["Satellites", `Orbits from ${link("CelesTrak", "https://celestrak.org")}, worked out with ${link("satellite.js", "https://github.com/shashwatak/satellite-js")} by Shashwat Kandadai, MIT`],
  ["Meteor showers", "International Meteor Organization, American Meteor Society and RASC"],
  ["Pictures", `Each has its author and licence, listed below. Most come with ${link("Stellarium", "https://stellarium.org")}`],
  ["Photos from the internet", `Digitized Sky Survey (STScI/NASA), coloured and served by ${link("CDS hips2fits", "https://alasky.cds.unistra.fr/hips-image-services/hips2fits")}`],
  ["Compass", `${link("geomagnetism", "https://github.com/naturalatlas/geomagnetism")}, Apache 2.0, with the World Magnetic Model by NOAA and the British Geological Survey`],
  ["Flashing over USB", `${link("esptool-js", "https://github.com/espressif/esptool-js")} by Espressif, Apache 2.0`],
  ["Firmware", `Built on the ${link("Arduino core for the ESP32", "https://github.com/espressif/arduino-esp32")}, LGPL 2.1, and ${link("ESP-IDF", "https://github.com/espressif/esp-idf")}, Apache 2.0, by Espressif`],
  ["Window and browser", `${link("Electron", "https://www.electronjs.org")}, MIT, and Chromium`],
];
const PS1 = "The Pan-STARRS1 Surveys (PS1) and the PS1 public science archive have been made possible through contributions by the Institute for Astronomy, the University of Hawaii, the Pan-STARRS Project Office, the Max-Planck Society and its participating institutes, the Max Planck Institute for Astronomy, Heidelberg and the Max Planck Institute for Extraterrestrial Physics, Garching, The Johns Hopkins University, Durham University, the University of Edinburgh, the Queen's University Belfast, the Harvard-Smithsonian Center for Astrophysics, the Las Cumbres Observatory Global Telescope Network Incorporated, the National Central University of Taiwan, the Space Telescope Science Institute, the National Aeronautics and Space Administration under Grant No. NNX08AR22G issued through the Planetary Science Division of the NASA Science Mission Directorate, the National Science Foundation Grant No. AST-1238877, the University of Maryland, Eotvos Lorand University (ELTE), the Los Alamos National Laboratory, and the Gordon and Betty Moore Foundation.";

export function creditsPage(version, esc) {
  const groups = new Map(); // one line for each author and licence
  for (const [id, [who, licence]] of Object.entries(pictures)) { const k = `${who}\n${licence}`; groups.set(k, [...(groups.get(k) || []), id.replace(/^([A-Z]+)(\d)/, "$1 $2")]); }
  const rows = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([k, ids]) => { const [who, l] = k.split("\n"); return `<tr><td>${esc(who)}</td><td>${LICENCES[l] ? link(esc(l), LICENCES[l]) : esc(l)}</td><td>${esc(ids.join(", "))}</td></tr>`; }).join("");
  return `<h3>Hadley Ecliptic ${esc(version)}</h3><div class="credits"><p>Firmware and software for a Hadley telescope on a motorised mount. Free under the MIT license. It is made with the work of these people:</p>
  <table>${ROWS.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join("")}</table>
  <details><summary>Pictures (${Object.keys(pictures).length})</summary><p class="small">All were made smaller. Some were cropped, processed or wrapped around a ball.</p><table class="small"><tr><th>Author</th><th>Licence</th><th>Shows</th></tr>${rows}</table><p class="small dim">${PS1}</p></details>
  <details><summary>Licence texts</summary><pre>${esc(notices)}</pre></details></div><div class="foot"><button data-close="">Close</button></div>`;
}
