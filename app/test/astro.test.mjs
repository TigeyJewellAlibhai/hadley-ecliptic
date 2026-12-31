import test from "node:test";
import assert from "node:assert/strict";
import * as A from "../src/astro.js";
import * as L from "../src/align.js";
import * as T from "../src/tilt.js";
import * as P from "../src/pose.js";
import { makeHand, enough, gradeCompass, smoothed } from "../src/casing.js";
import * as N from "../src/satellites.js";
import * as E from "../src/events.js";
import * as I from "../src/info.js";
import * as R from "../src/reach.js";
import * as TB from "../src/timebar.js";
import { handSpeeds } from "../src/hand.js";
import * as SJ from "satellite.js";
import * as AE from "astronomy-engine";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const { DemoMount } = createRequire(import.meta.url)("../sim/mount.js");

const place = { lat: 40, lon: -75 }, date = new Date("2026-12-23T02:00:00Z");
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ""} ${a} vs ${b}`);
const cfg = { min1: -190, max1: 10, home1: -90, min2: -95, max2: 275, home2: 90, steps1: 2400, steps2: 2400 };
const ident = (axis, deg) => { const c = Math.cos(deg * A.D), s = Math.sin(deg * A.D); return axis === "x" ? [1, 0, 0, 0, c, -s, 0, s, c] : [c, 0, s, 0, 1, 0, -s, 0, c]; };

test("altitude and azimuth agree with astronomy-engine", () => {
  for (const [ra, dec] of [[88.79, 7.41], [279.23, 38.78], [37.95, 89.26], [101.29, -16.72]]) {
    const p = A.ofDate(ra, dec, date), h = A.altAz(p.ra, p.dec, date, place);
    const t = AE.Horizon(date, new AE.Observer(40, -75, 0), p.ra / 15, p.dec, "");
    near(h.alt, t.altitude, 0.006); near(A.wrap180(h.az - t.azimuth), 0, 0.01 / Math.cos(h.alt * A.D));
  }
  near(A.refraction(0), 0.48, 0.02); near(A.refraction(45), 0.0167, 0.001);
});

test("rise, transit and set land on the horizon and the meridian", () => {
  const r = A.riseSet(88.8, 7.4, date, place);
  near(A.altAz(88.8, 7.4, r.rise, place).alt, -0.57, 0.02); near(A.altAz(88.8, 7.4, r.set, place).alt, -0.57, 0.02);
  near(A.altAz(88.8, 7.4, r.transit, place).az, 180, 0.05);
});

// A mount that is badly set up: tilted base, axis 1 turned, start position off on axis 2.
function crooked(mount, tilt = [2, -1.5], turn = 7, z = 1.3) {
  const d = L.defaultModel(mount, place), c = Math.cos(turn * A.D), s = Math.sin(turn * A.D);
  return { r: A.matmul([c, -s, 0, s, c, 0, 0, 0, 1], A.matmul(ident("x", tilt[0]), A.matmul(ident("y", tilt[1]), d.r))), z };
}
const sky = [[88.8, 7.4], [37.95, 89.2], [79.2, 46], [24.4, -57 + 90], [116.3, 28], [2.1, 29]];
function observe(truth, stars, noise = 0, scale = [1, 1]) {
  let n = 0;
  return stars.map(([ra, dec], i) => {
    const t = new Date(date.getTime() + i * 180000), e = A.apparent(ra, dec, t, place).vec, p = L.settings(truth, e, { min1: -190, max1: 190, min2: -95, max2: 275 }, { a1: -90, a2: 90 })[0];
    const j = () => noise * Math.sin(++n * 12.9898) ;
    return { e, a1: cfg.home1 + (p.a1 - cfg.home1) / scale[0] + j() / Math.max(0.2, Math.cos(dec * A.D)), a2: cfg.home2 + (p.a2 - cfg.home2) / scale[1] + j() };
  });
}
const pointingError = (model, truth) => { let w = 0; for (let ra = 0; ra < 360; ra += 40) for (const dec of [-10, 20, 50, 75]) { const e = A.hourVec(ra, dec, date), p = L.skyToAxes(truth, e); w = Math.max(w, A.separation(L.axesToVec(model, p.a1, p.a2), e)); } return w; };

test("two or more stars recover a crooked mount", () => {
  for (const mount of ["gem", "altaz"]) for (const n of [2, 3, 5]) {
    const truth = crooked(mount), m = L.fit(observe(truth, sky.filter((_, i) => i !== 1).slice(0, n)), mount, place);
    // Two stars cannot fully separate a start position error from tilt, so far from them it is only rough.
    near(pointingError(m, truth), 0, n === 2 ? 1.5 : 0.03, `${mount} ${n} stars`);
    assert.ok(m.rms < 0.01, `rms ${m.rms}`);
    if (n > 2) near(m.tilt, 2.5, 0.05, "tilt");
  }
});

test("one star fixes the turn and start offset of a well placed mount", () => {
  const truth = crooked("gem", [0, 0], 7, 1.3), m = L.fit(observe(truth, [sky[0]]), "gem", place);
  near(m.rms, 0, 0.01); near(pointingError(m, truth), 0, 0.05);
});

test("centring errors of a few arcminutes give errors of the same size", () => {
  const truth = crooked("gem"), m = L.fit(observe(truth, sky, 0.05), "gem", place);
  near(pointingError(m, truth), 0, 0.12); assert.ok(m.rms > 0.005 && m.rms < 0.1);
});

test("polar alignment advice has the right sign", () => {
  const truth = L.defaultModel("gem", place), h = A.horizonMatrix(place);
  const lift = A.matmul(truth.r, A.matmul([h[0], h[3], h[6], h[1], h[4], h[7], h[2], h[5], h[8]], A.matmul(ident("y", 3), h))); // rotates the axis in the meridian plane
  const m = L.fit(observe({ r: lift, z: 0 }, sky), "gem", place), n = A.toAltAz(A.mul(h, A.mulT(lift, [0, 0, 1])));
  near(m.poleAlt, n.alt - 40, 0.02); near(Math.abs(m.poleAlt), 3, 0.02); near(m.poleAz, 0, 0.05);
});

test("diagnosis spots reversed axes and wrong gearing, and stays quiet otherwise", () => {
  const truth = crooked("gem", [0.4, 0.3], 1, 0.2);
  assert.deepEqual(L.diagnose(observe(truth, sky, 0.03), "gem", place, cfg), []);
  assert.match(L.diagnose(observe(truth, sky, 0.01, [-1, 1]), "gem", place, cfg)[0].text, /Axis 1/);
  assert.match(L.diagnose(observe(truth, sky, 0.01, [1, -1]), "gem", place, cfg)[0].text, /Axis 2/);
  const g = L.diagnose(observe(truth, sky, 0.01, [1.05, 0.96]), "gem", place, cfg)[0];
  assert.equal(g.kind, "gearing"); near(g.steps1, 2400 / 1.05, 12); near(g.steps2, 2400 / 0.96, 12);
});

test("end to end with the firmware: align a crooked mount, then goto and track", () => {
  const sim = new DemoMount(); let id = 0;
  const ask = (c) => { const r = JSON.parse(sim.handle(`${++id} ${c}`)); assert.equal(r.id, id); return r; };
  const send = (c) => { const r = ask(c); assert.ok(r.ok, `${c}: ${r.error}`); return r; };
  const model = (m) => send(`model ${m.r.map((v, i) => `r${i}=${v.toFixed(12)}`).join(" ")} z=${m.z} q=${m.q}`);
  const now = () => new Date(send("status").time * 1000);
  assert.ok(!ask("goto ra=1 dec=1").ok); send("set hold=1");
  send(`time ms=${date.getTime()}`); model(L.defaultModel("gem", place));
  const truth = crooked("gem", [1, -0.7], 3, 0.8), obs = [];
  const go = ([ra, dec]) => { const o = A.ofDate(ra, dec, now()), p = A.apparent(o.ra, o.dec, now(), place); send(`goto ra=${p.ra} dec=${p.dec}`); sim.step(150); assert.equal(send("status").state, "tracking"); };
  for (const s of [sky[0], sky[2], sky[4]]) {
    go(s);
    const o = A.ofDate(...s, now()), e = A.apparent(o.ra, o.dec, now(), place).vec, st = send("status");
    const p = L.settings(truth, e, cfg, st)[0]; // where the user would nudge it to
    assert.ok(Math.hypot(p.a1 - st.a1, p.a2 - st.a2) > 0.3, "the first guess should miss");
    obs.push({ e, a1: p.a1, a2: p.a2 });
  }
  const fit = L.fit(obs, "gem", place); assert.ok(fit.rms < 0.01); model(fit);
  for (const s of sky.slice(0, 5)) {
    go(s);
    const o = A.ofDate(...s, now()), e = A.apparent(o.ra, o.dec, now(), place).vec, st = send("status");
    near(A.separation(L.axesToVec(truth, st.a1, st.a2), e) * 60, 0, 1.5, `${s} arcmin`);
  }
});

test("firmware refuses bad settings and keeps the angle when gearing changes", () => {
  const sim = new DemoMount(), ask = (c) => JSON.parse(sim.handle(`1 ${c}`));
  for (const c of ["set steps1=0", "set step1=6", "set step1=16", "set min1=20", "set maxrate=12", "set pulse=30", "set pulse=200", "set wakewait=5000", "set enuse=2", "set steps1=abc", "set mount=boat", "model q=2", "axis a1=500 a2=0", "nonsense", "goto ra=nan dec=0"]) assert.equal(ask(c).ok, false, c);
  assert.equal(ask("set steps1=2000 name=My%20Hadley%20%22x%22").ok, true);
  assert.equal(ask("get").config.name, 'My Hadley "x"'); near(ask("status").a1, -90, 1e-3); assert.equal(ask("status").steps1, -180000);
  near(ask("get").config.steps2, 200 * 16 * 175 / 360, 1e-6);
});

test("a Bluetooth link stays locked until the right code is proved", () => {
  const sim = new DemoMount(), ask = (c, via = 0) => JSON.parse(sim.handle(`1 ${c}`, via)), sha = (t) => createHash("sha256").update(t).digest("hex");
  let h = ask("hello", 2);
  assert.equal(h.open, false); assert.equal(h.nonce.length, 32);
  assert.equal(ask("jog v1=1 v2=0").error, "locked"); assert.equal(ask("get").error, "locked");
  assert.equal(ask(`auth proof=${sha(`${h.nonce}:nope`)}`).ok, false);
  assert.equal(ask(`auth proof=${sha(`${h.nonce}:demo-code`)}`).ok, false, "each nonce is good for one try");
  h = ask("hello");
  assert.equal(ask(`auth proof=${sha(`${h.nonce}:demo-code`)}`).ok, true);
  assert.equal(ask("status").ok, true); assert.equal(ask("hello").open, true);
  assert.equal(ask("get").config.code, undefined); assert.equal(ask("get", 1).config.code, "demo-code");
  assert.equal(ask("factory").ok, false);
  assert.equal(ask("status", 2).error, "locked", "a new connection starts locked");
});

test("motors rest only after standing still, and the position is kept", () => {
  const sim = new DemoMount(), ask = (c) => { const r = JSON.parse(sim.handle(`1 ${c}`)); assert.ok(r.ok, `${c}: ${r.error}`); return r; };
  ask("set hold=1"); ask("setpos home=1"); ask(`time ms=${date.getTime()}`); const m = L.defaultModel("gem", place); ask(`model ${m.r.map((v, i) => `r${i}=${v.toFixed(12)}`).join(" ")} z=${m.z} q=1`);
  ask("axis a1=-60 a2=60"); sim.step(120);
  assert.equal(ask("status").motors, true, "never, unless asked for");
  ask("set idleoff=1"); ask("track on=1"); sim.step(600);
  assert.equal(ask("status").motors, true, "stays on while tracking");
  ask("track on=0"); sim.step(50); assert.equal(ask("status").motors, true);
  const at = ask("status"); sim.step(15); const s = ask("status");
  assert.equal(s.motors, false); assert.equal(s.posKnown, true); near(s.a1, at.a1, 1e-3);
  ask("track on=1"); sim.step(90); assert.equal(ask("status").motors, true);
});

test("letting go after a fast hand move is not a lost link", () => {
  const sim = new DemoMount(), ask = (c) => JSON.parse(sim.handle(`1 ${c}`));
  for (let i = 0; i < 12; i++) { ask("jog v1=2 v2=0"); sim.step(0.25); }
  ask("jog v1=0 v2=0"); sim.step(5); assert.equal(ask("status").reason, "");
  ask("jog v1=1 v2=0"); sim.step(5); assert.equal(ask("status").reason, "link lost");
});

test("the mount stops when the connection is lost, unless told to carry on", () => {
  const sim = new DemoMount(), ask = (c) => { const r = JSON.parse(sim.handle(`1 ${c}`)); assert.ok(r.ok, `${c}: ${r.error}`); return r; }, stopped = () => { const s = ask("status"); return s.state === "idle" && s.reason === "link lost" && !s.moving && s.posKnown; };
  ask("setpos home=1"); ask(`time ms=${date.getTime()}`); const m = L.defaultModel("gem", place); ask(`model ${m.r.map((v, i) => `r${i}=${v.toFixed(12)}`).join(" ")} z=${m.z} q=1`);
  ask("track on=1"); sim.step(28); assert.equal(ask("status").state, "tracking", "a short dropout does no harm");
  sim.step(28); assert.equal(ask("status").state, "tracking", "being heard again starts the wait over");
  sim.step(33); assert.ok(stopped());
  ask("axis a1=-10 a2=0"); sim.step(4); assert.equal(ask("status").state, "slewing"); sim.step(8); assert.ok(stopped()); assert.ok(ask("status").a1 < -60);
  ask("set hold=1"); ask("axis a1=-60 a2=60"); sim.step(60); near(ask("status").a1, -60, 0.01);
  ask("track on=1"); sim.step(600); assert.equal(ask("status").state, "tracking");
  JSON.parse(sim.handle("1 hello", 2)); ask("set hold=0"); for (let i = 0; i < 40; i++) { sim.handle("1 status", 0); sim.step(1); }
  assert.ok(stopped(), "a locked link does not count");
});

test("driver options are kept, and a driver without enable wires never rests", () => {
  const sim = new DemoMount(), ask = (c) => JSON.parse(sim.handle(`1 ${c}`)), r = ask("set enuse=0 stepinv=1 pulse=50 dirwait=100 wakewait=200 idleoff=1");
  assert.equal(r.ok, true); assert.equal(r.reboot, true);
  const g = ask("get"); assert.deepEqual([g.config.enuse, g.config.stepinv, g.config.pulse, g.config.dirwait, g.config.wakewait], [0, 1, 50, 100, 200]); assert.ok(g.pins.includes(g.config.step1));
  assert.equal(ask(`set step2=${g.config.en1}`).ok, true, "an unused enable pin is free for something else");
  ask("motors on=1"); sim.step(120); assert.equal(ask("status").motors, true); assert.equal(ask("motors on=0").ok, false);
});

const sensed = (lat, stand) => {
  const sim = new DemoMount(), ask = (c) => { const r = JSON.parse(sim.handle(`1 ${c}`)); assert.ok(r.ok, `${c}: ${r.error}`); return r; }, here = { lat, lon: -74 }, field = T.earthField(here, date);
  const put = (s) => sim.x.stand(s.alt, s.az, field.declination, field.dip, field.strength, s.level, s.noise ?? 1, s.coils ?? 25);
  put(stand); ask("setpos home=1"); return { sim, ask, here, field, put };
};

// Moves the pretend mount as the guide asks: once round, then forward and back, with live readings all the while.
const byHand = ({ sim, ask, here, field, put }, stand, { round = true, tips = [16, 32, 0, -16, -32, 0] } = {}) => {
  const hand = makeHand(field); let t = 0, alt = stand.alt, az = stand.az; ask("sense live=1"); sim.step(0.5);
  const go = (a, z, secs) => { const n = Math.round(secs / 0.1), a0 = alt, z0 = az; for (let i = 1; i <= n; i++) { alt = a0 + ((a - a0) * i) / n; az = z0 + ((z - z0) * i) / n; put({ ...stand, alt, az, level: NaN }); const r = ask("sense live=1"); sim.step(0.1); t += 100; hand.add(r, t); } };
  go(alt, az, 1.5); if (round) go(alt, az + 360, 15); for (const d of tips) { go(stand.alt + d, az, 1); go(alt, az, 1.2); } return { hand, progress: hand.progress(t) };
};
const read = (sim, ask, hold = 0) => { ask(`sense start=15 hold=${hold}`); sim.step(1.2); const r = ask("sense"); assert.equal(r.busy, false); assert.equal(r.failed, 0); return r; };
const turnBy = (sim, ask, a1) => { ask(`axis a1=${a1} a2=90`); for (let i = 0; i < 90 && (ask("status").moving || ask("status").state !== "idle"); i++) sim.step(1); near(ask("status").a1, a1, 0.02); };
const stops = (sim, ask, hold) => { const a = ask("status").a1, out = [0, 15, 30].map((d) => { if (d) turnBy(sim, ask, a + d); return read(sim, ask, hold); }); turnBy(sim, ask, a); return out; };

test("moving the mount by hand and one short turn show how it stands", () => {
  for (const [lat, alt, az, level] of [[36, 38.5, 5, -91.5], [36, 33, -12, -88], [51, 50, 20, -90], [-34, -36, -7, -92], [12, 14, 3, -90]]) {
    const it = sensed(lat, { alt, az, level }), { sim, ask, field, put } = it, { hand, progress } = byHand(it, { alt, az, level });
    assert.ok(enough(progress, true), `${progress.sectors.size} ${progress.forth} ${progress.back}`); put({ alt, az, level: NaN });
    const cal = P.calibrate(hand.stills, hand.moves, stops(sim, ask), field), s = P.stance(cal, read(sim, ask), field);
    near(s.alt, alt, 2.5, `alt at ${lat}`); near(s.az, az, 8, `az at ${lat}`); near(s.force, 1, 0.1, "force"); near(s.level, level + 90, 5, "level");
    assert.ok(cal.sure.alt < (lat === 12 ? 3.5 : 2.5) && cal.sure.level < 1.5 && cal.sure.az < 12, JSON.stringify(cal.sure)); assert.notEqual(gradeCompass(cal).grade, "bad");
    // Taught the truth once, the same calibration is right wherever the tripod is moved to.
    const taught = P.teach(cal, read(sim, ask), field, { alt, az, level: level + 90 }); put({ alt: lat + 0.7, az: -1.5, level: -90.6 });
    const t = P.stance(cal, read(sim, ask), field, taught); near(t.alt, lat + 0.7, 0.7); near(t.az, -1.5, 3); near(t.level, -0.6, 0.6);
    // Turning by "level" puts axis 1 upright.
    turnBy(sim, ask, -90 + t.level); near(P.stance(cal, read(sim, ask), field, taught).level, 0, 0.1);
  }
});

test("too little movement is noticed, and so are motor currents and a sensor that does not turn", () => {
  const stand = { alt: 40, az: 0, level: -90 }, it = sensed(40, stand), { sim, ask, field, put } = it;
  assert.equal(enough(byHand(it, stand, { round: false }).progress, true), false); put({ ...stand, level: NaN });
  assert.equal(enough(byHand(it, stand, { tips: [12, -12, 0] }).progress, true), false); put({ ...stand, level: NaN });
  const { hand } = byHand(it, stand); put({ ...stand, level: NaN });
  assert.equal(gradeCompass(P.calibrate(hand.stills, hand.moves, stops(sim, ask, 1), field)).grade === "good", false);
  assert.throws(() => P.calibrate(hand.stills, hand.moves, [-90, -75, -60].map((a1) => ({ a1, a: [0, 0, 1], m: [1, 2, 3] })), field), /hardly changed/);
  assert.ok(field.declination < -5 && field.dip > 55);
});

test("live readings keep up, also while the mount turns, and end by themselves", () => {
  const { sim, ask, put } = sensed(40, { alt: 40, az: 0, level: -90 }); assert.equal(ask("sense live=1").live, true); sim.step(0.5);
  const a = ask("sense live=1").a; put({ alt: 50, az: 0, level: NaN }); sim.step(0.5); const b = ask("sense live=1").a;
  near(A.separation(a.map((x) => x / Math.hypot(...a)), b.map((x) => x / Math.hypot(...b))), 10, 0.7);
  ask("axis a1=-60 a2=90"); sim.step(2); const c = ask("sense live=1"); assert.equal(c.motors, true); assert.ok(c.a && c.a1 > -90); ask("stop"); sim.step(3); sim.step(2.5);
  assert.equal(ask("sense live=1").a, undefined, "old values are not shown as live");
});

test("the shown direction stays within half a turn when the mount goes right round", () => {
  for (const way of [1, -1]) {
    let shown = 4.7; for (let i = 0; i <= 720; i += 3) { shown = smoothed(shown, A.wrap180(4.7 + way * i)); assert.ok(Math.abs(shown) <= 180); near(A.wrap180(shown - 4.7 - way * i), 0, 3); }
    near(shown, 4.7, 0.01);
  }
  assert.equal(smoothed(null, 3), 3); assert.equal(smoothed(3, null), null);
});

test("sensors are found by themselves, and never on a pin that a motor uses", () => {
  const sim = new DemoMount(), raw = (c) => JSON.parse(sim.handle(`1 ${c}`)), g = raw("get").config;
  assert.equal(raw("sense").accel, "MPU6050"); assert.equal(raw("sense").mag, "QMC5883L"); assert.equal(g.tiltchip, undefined);
  sim.x.fit(1, 0); assert.equal(raw("sense scan=1").mag, ""); assert.equal(raw("sense").accel, "MPU6050");
  sim.x.fit(0, 0); assert.equal(raw("sense scan=1").accel, ""); assert.equal(raw("sense start=5").error, "no sensor found"); sim.x.fit(1, 1);
  assert.equal(raw(`set sda=${g.step1}`).error, "two signals use the same pin"); assert.equal(raw(`set sda=${g.scl}`).ok, false);
  // A mount whose motors were put on those pins earlier keeps working, and stays adjustable.
  assert.ok(raw(`set step1=${g.sda}`).ok); assert.ok(raw("set name=Test").ok); const r = raw("sense scan=1"); assert.equal(r.nopins, true); assert.equal(r.accel, "");
  assert.ok(raw(`set step1=${g.step1}`).ok); assert.equal(raw("sense scan=1").accel, "MPU6050");
});

test("stars and sensors describe the mount the same way", () => {
  for (const lat of [36, -34]) {
    const here = { lat, lon: -74 }, c = { ...cfg, home2: lat < 0 ? -90 : 90 }, stand = { alt: lat + 2, az: 3 }, m = T.modelFor(stand, "gem", here), t = T.truthFromStars(m, "gem", here, c, -90);
    near(t.alt, stand.alt, 1e-6); near(t.az, 3, 1e-6); near(t.level, 0, 1e-6);
    const turned = { ...m, r: A.matmul([Math.cos(2 * A.D), -Math.sin(2 * A.D), 0, Math.sin(2 * A.D), Math.cos(2 * A.D), 0, 0, 0, 1], m.r) };
    // Turning the scale by 2 degrees moves the reading of every star, and of level, by the same amount.
    const e = [0.6, 0.2, 0.77], d = L.skyToAxes(turned, e).a1 - L.skyToAxes(m, e).a1; near(T.truthFromStars(turned, "gem", here, c, -90).level, d, 1e-6);
  }
});

test("a followed satellite is tracked at speed and let go when the app falls silent", () => {
  const { sim, ask } = sensed(40, { alt: 40, az: 0, level: -90 }), raw = (c) => JSON.parse(sim.handle(`1 ${c}`));
  ask("time ms=1800000000000"); ask("model r0=1 r1=0 r2=0 r3=0 r4=1 r5=0 r6=0 r7=0 r8=1 z=0 q=1"); ask("set maxrate=5 accel=4");
  // A target that runs through 1.2 degrees a second along axis 1.
  const start = ask("status"), at = (t) => { return { ra: start.ra - 1.2 * t, dec: 20 }; };
  const say = (t, more) => { const p = at(t); return raw(`goto ra=${((p.ra % 360) + 360) % 360} dec=${p.dec} dra=${-1.2 * 3600} ddec=0 ttl=3 ${more}`); };
  assert.equal(say(0, "go=1").error, "not following"); assert.ok(raw("goto ra=10 dec=20 dra=900").error);
  assert.ok(say(0, "").ok); for (let t = 0.5; t <= 30; t += 0.5) { sim.step(0.5); assert.ok(say(t, "go=1").ok); }
  const a = ask("status"); sim.step(0.5); say(30.5, "go=1"); const b = ask("status");
  assert.equal(b.state, "tracking"); near((b.a1 - a.a1) / 0.5, 1.2 + 15.04 / 3600, 0.02); near(((b.ra - at(30.5).ra + 540) % 360) - 180, 0, 0.02);
  ask("stop"); assert.equal(say(31, "go=1").error, "not following"); sim.step(3); assert.equal(ask("status").state, "idle");
  assert.ok(say(35, "").ok); sim.step(2.5); assert.equal(ask("status").state === "idle", false); sim.step(4); const s = ask("status"); assert.equal(s.state, "idle"); assert.equal(s.reason, "link lost");
});

const CSV = (id, name, day, mm, ma) => `OBJECT_NAME,OBJECT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY,EPHEMERIS_TYPE,CLASSIFICATION_TYPE,NORAD_CAT_ID,ELEMENT_SET_NO,REV_AT_EPOCH,BSTAR,MEAN_MOTION_DOT,MEAN_MOTION_DDOT
${name},1998-067A,${day},${mm},.0005,51.63,120.5,80,${ma},0,U,${id},999,1,.0001,.0001,0
BROKEN,,,,,,,,,,,,,,,,`;

test("satellites: position, passes and what following asks of the mount", () => {
  const t = new Date("2026-12-22T00:00:00Z"), here = { lat: 40, lon: -74 }, list = N.mergeOrbits(N.parseOrbits(CSV(25544, "ISS (ZARYA)", "2026-12-22T00:00:00.000000", 15.49, 10)), N.parseOrbits(CSV(49044, "ISS (NAUKA)", "2026-12-22T00:00:00.000000", 15.49, 10)));
  assert.equal(list.length, 1); const s = list[0]; assert.equal(s.name, "International Space Station");
  // The satellite library's own look angles, for the same moment.
  const p = SJ.propagate(s.rec, t).position, la = SJ.ecfToLookAngles({ latitude: 40 * A.D, longitude: -74 * A.D, height: 0 }, SJ.eciToEcf(p, SJ.gstime(t))), l = N.look(s, t, here);
  near(l.alt, la.elevation / A.D, 0.01); near(l.az, A.mod360(la.azimuth / A.D), 0.01); near(l.range, la.rangeSat, 0.5); near(l.height, 420, 30);
  const ps = N.passes(s, t, 48, here); assert.ok(ps.length > 5 && ps.length < 16, `${ps.length}`);
  for (const x of ps) { const m = (x.end - x.start) / 60000; assert.ok(m < 8 && x.peak <= 90); assert.ok(N.look(s, new Date(+x.start - 40000), here).alt < 10.5); }
  // Following: the planned axis angles really point at it, and stay inside the limits without a jump.
  const model = L.defaultModel("gem", here);
  for (const x of ps) {
    const plan = N.planPass(model, { ...cfg, maxrate: 2 }, s, +x.start, +x.end, here); 
    for (const [i, q] of plan.pts.entries()) { near(A.separation(L.axesToVec(model, q.a1, q.a2), q.vec), 0, 1e-6); assert.ok(q.a1 >= cfg.min1 && q.a1 <= cfg.max1 && q.a2 >= cfg.min2 && q.a2 <= cfg.max2); if (i) assert.ok(Math.abs(q.a1 - plan.pts[i - 1].a1) < 180); }
    assert.ok(plan.fast > 0.1);
  }
});

test("events: eclipses and showers fall on the published dates, and only what shows here is listed", async () => {
  const at = async (day, place) => (await E.events(new Date(day), place)).map((e) => ({ ...e, day: e.at.toISOString().slice(0, 10) })), usa = { lat: 40, lon: -74 };
  const winter = await at("2026-12-25T18:00:00Z", usa), has = (l, title) => l.find((e) => e.title.startsWith(title));
  assert.equal(has(winter, "Quadrantids").day, "2027-01-04"); assert.equal(has(winter, "Ursids").now, true); assert.equal(has(winter, "Mars at its best").day, "2027-02-19");
  assert.equal(has(await at("2026-12-25T18:00:00Z", { lat: -34, lon: 151 }), "Ursids"), undefined);
  const spain = await at("2027-07-20T12:00:00Z", { lat: 36, lon: -5.6 }), sun = has(spain, "Total eclipse of the Sun"); assert.equal(sun.day, "2027-08-02"); assert.match(sun.warn, /solar filter/); assert.equal(sun.key, undefined); assert.equal(has(spain, "Perseids").day, "2027-08-13");
});

test("the info panel has something to say and show about everything", () => {
  const cat = createRequire(import.meta.url)("../data/catalog.json"), fs = createRequire(import.meta.url)("node:fs"), star = (i) => { const s = cat.stars[i]; return { key: `s${i}`, name: s[4] || s[5], sub: `Star${s[4] ? `, ${s[5]}` : ""}`, ra: s[0], dec: s[1], mag: s[2] }; };
  const deep = cat.dso.map((d, i) => ({ key: `d${i}`, name: d[2] || d[0], sub: [d[2] ? d[0] : "", d[1], d[3].toLowerCase()].filter(Boolean).join(", "), ra: d[4], dec: d[5], size: d[7], kind: d[3] }));
  let shots = 0;
  for (const o of [...cat.stars.map((_, i) => star(i)), ...deep, ...E.SHOWERS]) {
    const shot = I.picture(o), all = I.text(o) + JSON.stringify(I.extraFacts(o)) + (shot ? "" : I.drawing(o, cat, true));
    assert.ok(I.text(o).length > 14, o.name); assert.ok(!/NaN|undefined|Infinity|null/.test(all), `${o.name}: ${all.slice(0, 200)}`);
    if (shot) { shots++; assert.ok(fs.existsSync(new URL(`../data/${shot.src}`, import.meta.url)) && shot.credit && shot.licence, o.name); }
  }
  assert.ok(shots > 340); for (const body of A.BODIES) assert.ok(I.picture({ body, name: body, sub: "Planet" }) && I.text({ body, name: body, sub: "Planet" }), body);
  const facts = (n) => I.starFacts(star(cat.stars.findIndex((s) => s[4] === n))); // measured: Sirius 1.7, Arcturus 25, Vega 2.5 times the Sun
  assert.ok(Math.abs(facts("Sirius").wide - 1.7) < 0.2); assert.ok(Math.abs(facts("Arcturus").wide - 25) < 5); assert.ok(Math.abs(facts("Vega").wide - 2.5) < 0.4);
});

test("stars that never set still have a highest point", () => {
  const r = A.riseSet(37.9, 89.3, new Date("2026-12-26T00:00:00Z"), { lat: 40, lon: -74 }); assert.ok(r.always && r.transit > 0);
  assert.ok(A.riseSet(0, -80, new Date(), { lat: 40, lon: -74 }).never);
});

test("axis 1 past 90 degrees from home is reported once", () => {
  const c = { mount: "gem", home1: -90 }, w = R.makeWatch(), at = (a1, time, state = "tracking", busy) => w.check(c, { posKnown: true, a1, state }, time, busy);
  assert.equal(at(-1, 0), false); assert.equal(at(0.2, 1), true); assert.equal(at(3, 2), false); assert.equal(at(-0.5, 3), false); assert.equal(at(0.1, 4), false); // not again for a wobble
  assert.equal(at(-20, 5), false); assert.equal(at(-180.5, 6), true);
  at(-90, 10); w.allow(1000); assert.equal(at(-90, 1100, "idle"), false); assert.equal(at(-50, 9000, "slewing"), false); assert.equal(at(4, 9500, "slewing"), false); // agreed to
  at(-50, 20000); assert.equal(at(1, 21000), true);
  w.reset(); assert.equal(w.check({ ...c, mount: "fork" }, { posKnown: true, a1: 90 }, 0), false); assert.equal(w.check(c, { posKnown: false, a1: 90 }, 0), false);
});

test("article names", () => {
  const f = I.articleTitles; assert.deepEqual(f({ name: "Sirius", sub: "Star, α CMa" })[0], "Alpha Canis Majoris"); assert.equal(f({ name: "61 Cyg", sub: "Star" })[0], "61 Cygni"); assert.equal(f({ name: "Andromeda Galaxy", sub: "M 31, NGC 224, galaxy, in Andromeda", kind: "Galaxy" })[0], "Messier 31"); assert.equal(f({ name: "NGC 7000", sub: "nebula", kind: "Nebula" })[0], "NGC 7000"); assert.equal(f({ body: "Mercury" })[0], "Mercury (planet)");
});

test("the firmware stays on a satellite through a whole pass", () => {
  const { sim, ask, here } = sensed(52, { alt: 52, az: 0, level: -90 }), t0 = new Date("2026-12-22T00:00:00Z"), s = N.parseOrbits(CSV(25544, "ISS", "2026-12-22T00:00:00.000000", 15.49, 10))[0], model = L.defaultModel("gem", here), c = { ...cfg, maxrate: 2 };
  ask(`model ${model.r.map((v, i) => `r${i}=${v}`).join(" ")} z=0 q=1`);
  for (const p of N.passes(s, t0, 48, here).slice(0, 5)) {
    const plan = N.planPass(model, c, s, +p.start, +p.end, here), q = plan.pts[0]; ask(`axis a1=${q.a1} a2=${q.a2}`); for (let i = 0; i < 200 && ask("status").state !== "idle"; i++) sim.step(1);
    ask(`time ms=${q.t}`); let worst = 0;
    for (let t = q.t, first = true; t < plan.pts.at(-1).t - 1000; t += 400, first = false) {
      const [a, b, d] = [-500, 0, 500].map((x) => A.hourVecToSky(N.look(s, new Date(t + x), here).vec, new Date(t)));
      ask(`goto ra=${b.ra} dec=${b.dec} dra=${A.wrap180(d.ra - a.ra) * 3600} ddec=${(d.dec - a.dec) * 3600} ttl=3${first ? "" : " go=1"}`); sim.step(0.4);
      const now = ask("status"); if (t - q.t > 4000) worst = Math.max(worst, A.separation(L.axesToVec(model, now.a1, now.a2), N.look(s, new Date(now.time * 1000), here).vec));
    }
    assert.ok(worst < 0.03, `${worst} degrees off, peak ${plan.fast}`); ask("stop"); sim.step(4);
  }
});

test("the way around the Sun stays clear of it", async () => {
  const { KEEP, crosses, detour, gap } = await import("../src/sunsafe.js");
  const place = { lat: 40, lon: -74 }, model = L.defaultModel("gem", place), rnd = (a, b) => a + (b - a) * Math.random(); let direct = 0, around = 0, none = 0;
  for (let i = 0; i < 3000; i++) {
    const sun = L.axesToVec(model, rnd(-180, 180), rnd(-23.4, 23.4)), a = { a1: rnd(-190, 10), a2: rnd(-60, 240) }, b = { a1: rnd(-190, 10), a2: rnd(-60, 240) };
    if (gap(model, a, sun) < KEEP || gap(model, b, sun) < KEEP) continue;
    const way = detour(model, a, b, sun, 90); if (!way) { none++; continue; }
    way.length ? around++ : direct++;
    const all = [a, ...way, b];
    for (let k = 1; k < all.length; k++) { // the mount's own motion: both axes at one speed, looked at in small steps
      const p = all[k - 1], q = all[k], d1 = q.a1 - p.a1, d2 = q.a2 - p.a2, far = Math.max(Math.abs(d1), Math.abs(d2));
      for (let x = 0; x <= far; x += 0.2) assert.ok(gap(model, { a1: p.a1 + Math.sign(d1) * Math.min(x, Math.abs(d1)), a2: p.a2 + Math.sign(d2) * Math.min(x, Math.abs(d2)) }, sun) > KEEP - 1);
    }
  }
  assert.ok(around > 100 && direct > 100, `${direct} direct, ${around} around, ${none} impossible`); assert.ok(none < around);
  const sun = L.axesToVec(model, -90, 60);
  assert.ok(crosses(model, { a1: -90, a2: 90 }, { a1: -90, a2: 30 }, sun)); assert.ok(!crosses(model, { a1: -90, a2: 70 }, { a1: -90, a2: 120 }, sun), "leaving the Sun is allowed");
});

test("every picture has an author, a licence and its file", async () => {
  const { existsSync } = await import("node:fs"), c = JSON.parse(readFileSync(new URL("../data/pictures/credits.json", import.meta.url)));
  for (const [k, [who, licence]] of Object.entries(c)) { assert.ok(who.length > 2, k); assert.ok(I.LICENCES[licence] || ["Public domain", "Free use with credit"].includes(licence), licence); assert.ok(existsSync(new URL(`../data/pictures/${k}.webp`, import.meta.url)), k); }
});

test("the time slider moves in steps and stays within 12 hours", () => {
  assert.equal(TB.snap(94, 10), 90); assert.equal(TB.snap(94, 60), 120); assert.equal(TB.snap(719, 60), 720); assert.equal(TB.snap(4, 10), 0);
  assert.equal(TB.nudge(700, 60, 1), 720); assert.equal(TB.nudge(5, 10, -1), 0); assert.equal(TB.nudge(95, 10, 1), 105);
  assert.equal(TB.aheadText(375), "6 h 15 min"); assert.equal(TB.aheadText(720), "12 h"); assert.equal(TB.aheadText(50), "50 min");
});

test("moving by hand goes up, down, left and right on a tilted mount", () => {
  const c = { ...cfg, maxrate: 2 }, H = A.horizonMatrix(place), look = (m, s) => A.toAltAz(A.mul(H, L.axesToVec(m, s.a1, s.a2)));
  for (const m of [L.defaultModel("gem", place), crooked("gem")]) for (const [a1, a2] of [[-100, 40], [-60, 20], [-120, 140], [-30, 60], [-150, 110]]) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const s = { a1, a2 }, was = look(m, s); if (was.alt > 75 || was.alt < -60) continue;
    for (let i = 0; i < 40; i++) { const h = handSpeeds({ model: m, cfg: c, place, s, frame: "ground", dx, dy, speed: 0.4 }); assert.ok(h.part > 0.99); s.a1 += h.v1 * 0.25; s.a2 += h.v2 * 0.25; }
    const is = look(m, s), side = A.wrap180(is.az - was.az) * Math.cos(was.alt * A.D);
    near(is.alt - was.alt, dy * 4, 0.05, `up from ${a1} ${a2}`); near(side, dx * 4, 0.12, `right from ${a1} ${a2}`);
  }
});

test("moving by hand on an alt-az mount follows north and east, and agrees with the simple way on an equatorial one", () => {
  const m = L.defaultModel("altaz", place), c = { maxrate: 2, min1: -270, max1: 270, min2: -5, max2: 91 }, s = { a1: 120, a2: 40 }, at = () => A.hourVecToSky(L.axesToVec(m, s.a1, s.a2), date), was = at();
  for (let i = 0; i < 40; i++) { const h = handSpeeds({ model: m, cfg: c, place, s, frame: "sky", dx: 1, dy: 0, speed: 0.4 }); s.a1 += h.v1 * 0.25; s.a2 += h.v2 * 0.25; }
  near(at().dec, was.dec, 0.05); near(A.wrap180(at().ra - was.ra) * Math.cos(was.dec * A.D), 4, 0.05);
  const g = { model: L.defaultModel("gem", place), cfg: { ...cfg, maxrate: 2 }, place, frame: "sky", speed: 0.1 }, e = handSpeeds({ ...g, s: { a1: -90, a2: 0 }, dx: 1, dy: 0 }), n = handSpeeds({ ...g, s: { a1: -90, a2: 120 }, dx: 0, dy: 1 });
  near(e.v1, -0.1, 1e-9); near(e.v2, 0, 1e-9); near(n.v1, 0, 1e-9); near(n.v2, -0.1, 1e-9);
});

test("moving by hand from the pole, to the top and at a limit", () => {
  const model = L.defaultModel("gem", place), c = { ...cfg, maxrate: 2 }, H = A.horizonMatrix(place), look = (s) => A.toAltAz(A.mul(H, L.axesToVec(model, s.a1, s.a2)));
  for (const speed of [0.4, 2]) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { // the start position: axis 1 has to turn first, and never faster than allowed
    const s = { a1: -90, a2: 90 }, seen = [{ ...s }]; let last = 90;
    for (let i = 0; i < 1600 && Math.abs(last - 90) < 20; i++) {
      const h = handSpeeds({ model, cfg: c, place, s: seen[Math.max(0, seen.length - 3)], frame: "ground", dx, dy, speed }); // the status that the app knows is a little old
      assert.ok(Math.abs(h.v1) <= Math.min(2, speed * 4) + 1e-9 && Math.abs(h.v2) <= 2, "too fast"); assert.ok(!h.limit && !h.end, `${JSON.stringify(h)} at ${JSON.stringify(s)}`);
      s.a1 += h.v1 * 0.25; s.a2 += h.v2 * 0.25; seen.push({ ...s }); last = s.a2;
    }
    const p = look(s), x = A.wrap180(p.az) * Math.cos(p.alt * A.D), y = p.alt - place.lat; assert.ok(dx ? x * dx > 15 : y * dy > 15, `${speed} ${dx} ${dy}: ${JSON.stringify(p)}`);
  }
  const s = { a1: -90, a2: 60 }; let h; for (let i = 0; i < 2000; i++) { h = handSpeeds({ model, cfg: c, place, s, frame: "ground", dx: 0, dy: 1, speed: 0.4 }); if (h.end || h.limit) break; s.a1 += h.v1 * 0.25; s.a2 += h.v2 * 0.25; }
  assert.ok(h.end, JSON.stringify([h, s])); assert.ok(look(s).alt > 89, "stops at the top");
  assert.equal(handSpeeds({ model, cfg: c, place, s: { a1: -90, a2: -94.95 }, frame: "ground", dx: 1, dy: 0, speed: 0.4 }).limit || handSpeeds({ model, cfg: c, place, s: { a1: -90, a2: -94.95 }, frame: "ground", dx: -1, dy: 0, speed: 0.4 }).limit, 2);
});

test("the tripod centres a star toward the south or north, but not one in the east, in the west or overhead", () => {
  // Moves the tripod by 1 degree and measures how far a star shifts against it.
  const vec = (alt, az) => [Math.cos(alt * A.D) * Math.cos(az * A.D), Math.cos(alt * A.D) * Math.sin(az * A.D), Math.sin(alt * A.D)]; // north, east, up
  const turn = (v) => { const c = Math.cos(A.D), s = Math.sin(A.D); return [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]]; };
  const tilt = (v) => { const c = Math.cos(A.D), s = Math.sin(A.D); return [c * v[0] - s * v[2], v[1], s * v[0] + c * v[2]]; };
  const height = (v) => Math.asin(v[2]) / A.D;
  for (const az of [0, 30, 150, 180, 210, 330]) for (const alt of [30, 45, 60]) {
    const v = vec(alt, az); assert.equal(L.tripodSpot({ alt, az }), "good");
    assert.ok(A.separation(v, turn(v)) > 0.49 && Math.abs(height(tilt(v)) - alt) > 0.7, `${alt} ${az}`);
  }
  for (const az of [60, 90, 120, 240, 270, 300]) assert.equal(L.tripodSpot({ alt: 45, az }), "side");
  assert.ok(Math.abs(height(tilt(vec(45, 90))) - 45) < 0.02);
  assert.equal(L.tripodSpot({ alt: 75, az: 180 }), "high"); assert.equal(L.tripodSpot({ alt: 15, az: 0 }), "low");
});

test("the shaded part for the next star is where it really helps", () => {
  const h = A.horizonMatrix(place), m = L.defaultModel("gem", place), home = { a1: -90, a2: 90 };
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, g = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  const ob = (az, alt) => { const e = A.mulT(h, A.fromAltAz(az, alt)); return { e, ...L.settings(m, e, cfg, home)[0] }; };
  // Aligns many times on these stars, each centred to about 0.05 degrees, with axis 2 started a few degrees off, and measures the pointing.
  const real = (obs) => { let ss = 0, n = 0; for (let k = 0; k < 25; k++) {
    const z = 3 * g(), M = L.fit(obs.map((o) => ({ e: o.e, a1: o.a1 + (0.05 * g()) / Math.cos(o.a2 * A.D), a2: o.a2 + z + 0.05 * g() })), "gem", place);
    for (let alt = 25; alt < 90; alt += 20) for (let az = 0; az < 360; az += 40) { const o = ob(az, alt); if (o.a1 == null) continue; ss += A.separation(L.axesToVec(M, o.a1, o.a2 + z), o.e) ** 2; n++; }
  } return Math.sqrt(ss / n); };
  const first = L.goodSpots([], m, "gem", place, cfg, home);
  assert.ok(first(180, 45) > 0 && first(330, 45) > 0); assert.ok(first(90, 45) < 0 && first(270, 45) < 0 && first(180, 75) < 0 && first(0, 40) < 0);
  assert.equal(L.goodSpots([], m, "altaz", place, cfg, home), null);
  const one = [ob(180, 45)], second = L.goodSpots(one, m, "gem", place, cfg, one[0]); let good = [], bad = [];
  for (let alt = 30; alt <= 70; alt += 20) for (let az = 10; az < 360; az += 50) { const s = L.settings(m, A.mulT(h, A.fromAltAz(az, alt)), cfg, one[0])[0]; if (!s) continue; (second(az, alt) > 0 ? good : bad).push(real([one[0], { e: A.mulT(h, A.fromAltAz(az, alt)), a1: s.a1, a2: s.a2 }])); }
  assert.ok(good.length > 2 && bad.length > 2, `${good.length} ${bad.length}`);
  assert.ok(Math.max(...good) < 0.2, `good ones ${good.map((x) => x.toFixed(2))}`); assert.ok(Math.max(...good) < Math.min(...bad) * 1.6, `bad ones ${bad.map((x) => x.toFixed(2))}`);
});
