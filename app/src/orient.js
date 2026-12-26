// The picture on the Align page: how to stand the mount, drawn with the angles for this place.
import { D } from "./astro.js";

const pt = (c, a, r) => [c[0] + r * Math.cos(a * D), c[1] - r * Math.sin(a * D)]; // a: degrees above the right-hand horizontal
const xy = (p) => p.map((v) => v.toFixed(1)).join(" ");
const line = (a, b, cls) => `<path class="${cls}" d="M${xy(a)}L${xy(b)}"/>`;
const text = (p, s, cls = "", anchor = "middle") => `<text class="${cls}" x="${p[0].toFixed(1)}" y="${p[1].toFixed(1)}" text-anchor="${anchor}">${s}</text>`;
const arc = (c, r, a, b, cls) => `<path class="${cls}" d="M${xy(pt(c, a, r))}A${r} ${r} 0 0 ${b > a ? 0 : 1} ${xy(pt(c, b, r))}"/>`;
const bar = (a, b, width, cls) => `<path class="${cls}" stroke-width="${width}" d="M${xy(a)}L${xy(b)}"/>`;

export function orientPicture({ mount, lat, polaris }) {
  const south = lat < 0, up = Math.round(Math.abs(lat)), pole = south ? "south" : "north", eq = mount !== "altaz", c = [270, 330], ground = 570, out = [];
  const axis = eq ? up : 90, plate = axis - 90; // directions of axis 1 and of the plate it stands on
  const at = (along, across) => pt(pt(c, axis, along), axis + 90, across);

  // 1. From the side
  out.push(text([40, 42], "1  From the side", "h", "start"), text([40, 64], south ? "you stand to the west, south is on the right" : "you stand to the east, north is on the right", "d", "start"));
  out.push(line([30, ground], [560, ground], "ground"));
  for (const x of [170, 270, 370]) out.push(bar([c[0], c[1] + 34], [x, ground], 7, "leg"));
  out.push(bar(c, [c[0], c[1] + 40], 22, "leg"));
  out.push(bar(pt(c, plate, -62), pt(c, plate, 62), 12, "plate"));
  if (eq) {
    out.push(line(c, [c[0] + 285, c[1]], "guide"), line(c, pt(c, axis, 300), "axis"));
    out.push(bar(at(6, 0), at(84, 0), 46, "body"));
    if (mount === "gem") out.push(bar(at(84, -23), at(84, 62), 40, "body"));
    out.push(bar(at(-20, mount === "gem" ? 84 : 0), at(200, mount === "gem" ? 84 : 0), 42, "tube"));
    out.push(arc(c, 236, 0, axis, "angle"), text(pt(c, axis / 2, 266), `${up}°`, "big"));
    out.push(line(c, [c[0] + 100, c[1]], "guide"), arc(c, 84, 0, plate, "angle"), text(pt(c, plate / 2, 116), `${90 - up}°`, "big"));
    const tip = pt(c, axis, 312); const steep = up > 50; // beside the line instead of above its end
    out.push(text(steep ? [pt(c, axis, 270)[0] + 14, pt(c, axis, 270)[1]] : [Math.min(tip[0], south ? 470 : 520), tip[1] - 8], south ? "to the south celestial pole" : "to Polaris", "a", steep ? "start" : "middle"));
    out.push(text([c[0], ground + 26], `Phone level: ${up}° along the tube, ${90 - up}° flat on the plate`, "t"));
  } else {
    out.push(bar(at(6, 0), at(90, 0), 46, "body"), bar(at(104, 70), at(104, -150), 42, "tube"), line(at(104, -160), at(104, -250), "axis"));
    out.push(text([c[0] + 215, c[1] - 122], "level: 0°", "big"), text([c[0], ground + 26], "The base and the tube both read 0° on a phone level", "t"));
  }

  // 2. From above
  const m = [735, 185], r = 105;
  out.push(text([620, 42], "2  From above", "h", "start"), text([620, 64], `aim it true ${eq ? pole : "north"}`, "d", "start"), `<circle class="ring" cx="${m[0]}" cy="${m[1]}" r="${r}"/>`);
  const top = eq && south ? ["S", "W", "N", "E"] : ["N", "E", "S", "W"];
  [[0, -r + 20], [r - 16, 5], [0, r - 9], [-r + 16, 5]].forEach(([x, y], i) => out.push(text([m[0] + x, m[1] + y], top[i], i ? "d" : "a")));
  for (const a of [90, 210, 330]) out.push(bar(m, pt(m, a, 46), 5, "leg"));
  out.push(bar([m[0], m[1] + 42], [m[0], m[1] - 44], 26, "tube"), line([m[0], m[1] - 50], [m[0], m[1] - 72], "axis"));
  out.push(text([m[0], 318], polaris ? `Polaris is ${polaris.alt.toFixed(1)}° up right now` : eq ? "Use a map or the stars," : "Use Polaris or a map,", "t"), text([m[0], 338], polaris ? "A phone compass can be several degrees out" : "a phone compass can be several degrees out", "d"));

  // 3. Start position, looking along axis 1
  const b = [735, 475];
  out.push(text([620, 382], "3  Start position", "h", "start"), text([620, 404], eq ? `from behind, looking ${pole}` : "from behind, looking north", "d", "start"));
  if (mount === "gem") out.push(line([b[0], b[1] - 62], [b[0], b[1] + 108], "guide"), bar([b[0], b[1] + 24], [b[0], b[1] - 12], 34, "body"), `<circle class="body" cx="${b[0]}" cy="${b[1] + 24}" r="24"/><circle class="tubeend" cx="${b[0]}" cy="${b[1] - 34}" r="25"/>`, text([b[0] + 38, b[1] - 29], "tube straight on top", "t", "start"), text([b[0] + 38, b[1] + 29], "axis 1 below it", "t", "start"));
  else out.push(`<circle class="body" cx="${b[0]}" cy="${b[1] + 14}" r="42"/><circle class="tubeend" cx="${b[0]}" cy="${b[1] + 14}" r="27"/>`, text([b[0], b[1] + 84], eq ? "tube in line with axis 1" : "tube level, pointing north", "t"));
  return `<svg viewBox="10 10 940 600" role="img" aria-label="${eq ? `Axis 1 points true ${pole}, ${up} degrees above level. The plate under it leans ${90 - up} degrees from level.` : "Base level, tube level and pointing true north."}">${out.join("")}</svg>`;
}
