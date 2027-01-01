// The camera presets against the lists that a camera offers.
import test from "node:test"; import assert from "node:assert/strict"; import { createRequire } from "node:module"; import { STARTERS, choice, wanted, fits } from "../src/presets.js";
const { label } = createRequire(import.meta.url)("../camera/canon-eos.js");
const list = (kind, from, to, steps) => { const out = []; for (let v = from; v <= to; v += 8) for (const s of steps) if (v + s <= to) out.push({ value: String(v + s), label: label[kind](v + s) }); return out; };
const camera = (steps) => ({ shutter: { value: "", list: [{ value: "12", label: "Bulb" }, ...list("shutter", 0x10, 0x98, steps)] }, iso: { value: "", list: [{ value: "0", label: "Auto" }, ...list("iso", 0x48, 0x88, [0])] } });

test("every starter preset works in third and half stops", () => {
  for (const steps of [[0, 3, 5], [0, 4]]) for (const p of STARTERS) {
    const o = camera(steps), w = wanted(p, o); assert.ok(w, p.name); o.shutter.value = w.shutter; o.iso.value = w.iso;
    assert.equal(o.iso.list.find((x) => x.value === w.iso).label, p.iso); assert.ok(fits(p, o, { count: String(p.count), every: p.every }), p.name); assert.equal(fits(p, o, { count: p.count + 1, every: p.every }), false);
  }
  assert.equal(new Set(STARTERS.map((p) => p.id)).size, STARTERS.length); assert.ok(STARTERS.every((p) => p.note && p.name));
});
test("takes the nearest shutter speed, but not one far off", () => {
  const o = camera([0, 4]).shutter.list; assert.equal(choice(o, "1/100 s").label, "1/90 s"); assert.equal(choice(o, "Bulb").value, "12"); assert.equal(choice(o, "1/16000 s"), null); assert.equal(choice([], "1/125 s"), null); assert.equal(choice(o, "nonsense"), null);
});
test("a Bulb preset includes how long the shutter stays open", () => {
  const o = camera([0]), p = { shutter: "Bulb", hold: 90, iso: "800", count: 5, every: 100 }; o.shutter.value = "12"; o.iso.value = wanted(p, o).iso;
  assert.ok(fits(p, o, { hold: "90", count: 5, every: 100 })); assert.equal(fits(p, o, { hold: 60, count: 5, every: 100 }), false);
});
