// Camera presets: exposure and series together, chosen in the Camera tab. The shutter speed and the ISO are kept as the camera names them.
// The starters come from the first pictures of Capella, on 28 December 2026: 0.32" a pixel (114 mm, about 2400 mm with the Barlow), burnt out at 0.8 s and longer,
// a drift of 2" a second, and a swing of 80" a few times a second after the scope was touched. A star of magnitude 0 in a 3" blur then fills about half of a pixel at 1/125 s and ISO 800.
export const STARTERS = [
  { id: "star", name: "Bright star", shutter: "1/125 s", iso: "800", count: 10, every: 3, note: "For Capella, bright but not burnt out. Keep the sharpest of the series." },
  { id: "star-shaky", name: "Bright star, shaky scope", shutter: "1/500 s", iso: "3200", count: 10, every: 3, note: "As bright as the one above, with less blur from wind or shaking, but more noise." },
  { id: "star-dark", name: "Bright star, still burnt out", shutter: "1/500 s", iso: "800", count: 10, every: 3, note: "A quarter of the light. Use it if the star's middle stays white and its colour is lost." },
  { id: "faint", name: "Faint stars", shutter: "1 s", iso: "1600", count: 20, every: 5, note: "Short enough for the drift in the Capella pictures. Bright stars burn out." },
  { id: "faint-long", name: "Faint stars, good tracking", shutter: "4 s", iso: "800", count: 20, every: 8, note: "Try it after aligning on two or three stars. If stars become lines, go back to 1 s." },
  { id: "collimation", name: "Collimation check", shutter: "1/4 s", iso: "800", count: 5, every: 3, note: "Turn a centred bright star out of focus until it is a small disc. The dark spot belongs in its middle." },
];
const size = (label) => { const m = /^(?:1\/)?(\d+(?:\.\d+)?)(?: s)?$/.exec(label); return !m ? null : label.startsWith("1/") ? 1 / m[1] : +m[1]; };
// The choice in the camera's list with that name or, as cameras count in half or third stops, the nearest one within half a stop.
export function choice(list, label) {
  const same = list.find((x) => x.label === label), want = size(label); if (same || want === null) return same || null;
  const off = (x) => { const v = size(x.label); return v ? Math.abs(Math.log2(v / want)) : Infinity; }, best = list.reduce((a, b) => (a && off(a) <= off(b) ? a : b), null);
  return best && off(best) <= 0.51 ? best : null;
}
// What the camera has to be set to, or null when it does not offer that now.
export const wanted = (p, options) => { const shutter = choice(options.shutter.list, p.shutter), iso = choice(options.iso.list, p.iso); return shutter && iso ? { shutter: shutter.value, iso: iso.value } : null; };
// own: the hold, count and every fields, where what is typed can be text.
export const fits = (p, options, own) => { const w = wanted(p, options); return !!w && w.shutter === options.shutter.value && w.iso === options.iso.value && +own.count === p.count && +own.every === p.every && (p.shutter !== "Bulb" || +own.hold === p.hold); };
export const summary = (p) => `${p.shutter === "Bulb" ? `Bulb ${p.hold} s` : p.shutter}, ISO ${p.iso}${p.count === 1 ? "" : `. Series: ${p.count || "no end"}, every ${p.every} s`}`;
