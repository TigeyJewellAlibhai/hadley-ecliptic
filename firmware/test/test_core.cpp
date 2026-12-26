// Host tests: g++ -std=c++17 -Isrc test/test_core.cpp src/mount_core.cpp -o /tmp/t && /tmp/t
#include <cmath>
#include <cstdio>
#include "mount_core.h"

static int fails = 0;
#define CHECK(c, ...) do { if (!(c)) { fails++; printf("FAIL %d: %s  ", __LINE__, #c); printf(__VA_ARGS__); puts(""); } } while (0)
static const double D = M_PI / 180;

// Level alt-az model for a location: Greenwich hour angle frame to north/west/up.
static PointingModel level(double lat, double lon) {
  PointingModel m;
  double sl = sin(lat * D), cl = cos(lat * D), so = sin(lon * D), co = cos(lon * D);
  double r[9] = {-sl * co, -sl * so, cl, so, -co, 0, cl * co, cl * so, sl};
  for (int i = 0; i < 9; i++) m.r[i] = r[i];
  m.quality = 2;
  return m;
}

struct Sim {
  MountCore c; double pos[2] = {0, 0}, now = 1.8e9, up = 0, peakV = 0, peakA = 0;
  double qpos[2] = {0, 0};
  Sim() { c.timeKnown = true; c.model = level(40, -75); c.cfg.axis[1].minDeg = -5; c.cfg.axis[1].maxDeg = 91; }
  void step(double dt = 0.01) {
    double v0[2] = {c.velocity(0), c.velocity(1)};
    for (int i = 0; i < 2; i++) qpos[i] = floor(pos[i] * 2400 + 0.5) / 2400;  // whole motor steps
    c.update(dt, now, up, qpos);
    for (int i = 0; i < 2; i++) {
      pos[i] += c.velocity(i) * dt;
      peakV = fmax(peakV, fabs(c.velocity(i)));
      peakA = fmax(peakA, fabs(c.velocity(i) - v0[i]) / dt);
    }
    now += dt; up += dt;
  }
  void run(double s) { for (int i = 0; i < s * 100; i++) step(); }
  double errArcsec(double ra, double dec) {
    double r, d; c.axesToSky(pos[0], pos[1], now, r, d);
    double dr = remainder(r - ra, 360) * cos(dec * D);
    return hypot(dr, d - dec) * 3600;
  }
};

int main() {
  { // Sidereal time: 2000-01-01 12:00 UT
    CHECK(fabs(gmstDeg(946728000) - 280.46061837) < 1e-6, "%f", gmstDeg(946728000));
  }
  { // Level model agrees with the textbook altitude formula, and east is azimuth 90
    Sim s; double a1, a2, lst = gmstDeg(s.now) - 75;
    s.c.skyToAxes(lst - 30, 20, s.now, a1, a2);  // hour angle +30, so in the west
    double alt = asin(sin(40*D)*sin(20*D) + cos(40*D)*cos(20*D)*cos(30*D)) / D;
    CHECK(fabs(a2 - alt) < 1e-9, "%f %f", a2, alt);
    CHECK(a1 < 0, "western star must have azimuth 180..360, got %f", a1);
    s.c.skyToAxes(lst + 90, 0, s.now, a1, a2);
    CHECK(fabs(a1 - 90) < 1e-9 && fabs(a2) < 1e-9, "%f %f", a1, a2);
    s.c.skyToAxes(0, 90, s.now, a1, a2);
    CHECK(fabs(a1) < 1e-9 && fabs(a2 - 40) < 1e-9, "pole %f %f", a1, a2);
  }
  { // Round trip, both pole sides
    Sim s; s.c.model.zero2 = 3; double ra, dec, a1, a2;
    for (double x = -170; x < 180; x += 35) for (double y = -80; y < 90; y += 20) {
      s.c.axesToSky(x, y, s.now, ra, dec); s.c.skyToAxes(ra, dec, s.now, a1, a2);
      CHECK(fabs(remainder(a1 - x, 360)) < 1e-6 && fabs(a2 - y) < 1e-6, "%f %f -> %f %f", x, y, a1, a2);
      double r2, d2; s.c.axesToSky(a1 + 180, 180 - a2 + 6, s.now, r2, d2);
      CHECK(fabs(remainder(r2 - ra, 360)) * cos(dec * D) < 1e-6 && fabs(d2 - dec) < 1e-6, "flip");
    }
  }
  { // Goto then an hour of tracking
    Sim s; SkyTarget t; t.raDeg = gmstDeg(s.now) - 75 + 40; t.decDeg = 25; t.epoch = s.now;
    CHECK(!s.c.gotoSky(t, s.now), "goto"); s.run(120);
    CHECK(s.c.state() == MountState::Track, "state %d", (int)s.c.state());
    double worst = 0;
    for (int i = 0; i < 360000; i++) { s.step(); if (i % 100 == 0) worst = fmax(worst, s.errArcsec(t.raDeg, t.decDeg)); }
    printf("tracking error over 1 h: %.2f arcsec, peak %.2f deg/s, %.2f deg/s2\n", worst, s.peakV, s.peakA);
    CHECK(worst < 3, "%f", worst); CHECK(s.peakV <= 2.0001 && s.peakA <= 1.0001, "limits");
    // Nudge while tracking, then it should hold the new spot
    for (int i = 0; i < 200; i++) { s.c.jog(0.1, 0.1, s.up); s.step(); }
    s.c.jog(0, 0, s.up); s.run(3);
    CHECK(s.c.state() == MountState::Track, "resumes");
    double ra, dec; s.c.axesToSky(s.pos[0], s.pos[1], s.now, ra, dec); s.run(600);
    CHECK(s.errArcsec(ra, dec) < 5, "holds after nudge %f", s.errArcsec(ra, dec));
  }
  { // Moon-like rate
    Sim s; SkyTarget t; t.raDeg = gmstDeg(s.now) - 75 + 20; t.decDeg = 10; t.raRate = 0.55; t.decRate = 0.1; t.epoch = s.now;
    double ra0 = t.raDeg; s.c.gotoSky(t, s.now); s.run(3600);
    CHECK(s.errArcsec(ra0 + 0.55, 10.1) < 5, "%f", s.errArcsec(ra0 + 0.55, 10.1));
  }
  { // A star passing 0.5 degrees from the zenith is reacquired and no limit is hit
    Sim s; SkyTarget t; t.raDeg = gmstDeg(s.now) - 75 + 5; t.decDeg = 39.5; t.epoch = s.now;
    s.c.gotoSky(t, s.now); s.run(2700);
    CHECK(s.c.state() == MountState::Track && s.errArcsec(t.raDeg, t.decDeg) < 5, "zenith state %d err %f", (int)s.c.state(), s.errArcsec(t.raDeg, t.decDeg));
  }
  { // Below the horizon is refused; a setting star stops at the limit
    Sim s; SkyTarget t; t.raDeg = gmstDeg(s.now) - 75 + 180; t.decDeg = 0; t.epoch = s.now;
    CHECK(s.c.gotoSky(t, s.now), "refuse below horizon"); CHECK(s.c.state() == MountState::Idle, "stays idle");
    t.raDeg = gmstDeg(s.now) - 75 - 88; s.c.gotoSky(t, s.now); s.run(3600);
    CHECK(s.c.state() == MountState::Idle && s.c.stopReason() == StopReason::Limit && !s.c.moving(), "limit");
    CHECK(s.pos[1] > -5.1, "%f", s.pos[1]);
  }
  { // Jog: watchdog, and the soft limit holds
    Sim s; s.c.jog(2, 0, 0); s.run(5);
    CHECK(s.c.state() == MountState::Idle && !s.c.moving() && s.c.stopReason() == StopReason::LinkLost, "deadman");
    for (int i = 0; i < 8000; i++) { s.c.jog(0, 2, s.up); s.step(); }
    CHECK(s.pos[1] <= 91.001 && s.pos[1] > 90.9, "soft limit %f", s.pos[1]);
    for (int i = 0; i < 300; i++) { s.c.jog(0, -2, s.up); s.step(); }
    CHECK(s.pos[1] < 88, "can leave the limit");
  }
  { // Axis goto and emergency stop
    Sim s; CHECK(s.c.gotoAxis(0, 95), "refuse"); s.c.gotoAxis(30, 20); s.run(40);
    CHECK(fabs(s.pos[0] - 30) < 0.006 && fabs(s.pos[1] - 20) < 0.006 && s.c.state() == MountState::Idle, "%f %f", s.pos[0], s.pos[1]);
    s.c.gotoAxis(-30, 0); s.run(3); s.c.emergencyStop(); s.step(); CHECK(!s.c.moving(), "estop");
  }
  { // German equatorial limits: targets either side of the meridian use opposite pole sides
    Sim s; for (double& v : s.c.model.r) v = 0; s.c.model.r[0] = s.c.model.r[4] = s.c.model.r[8] = 1;
    s.c.cfg.axis[0] = {2400, false, -185, 5, -90}; s.c.cfg.axis[1] = {2400, false, -95, 275, 90};
    s.pos[0] = -90; s.pos[1] = 90; SkyTarget t; t.epoch = s.now; t.decDeg = 30;
    s.step(); t.raDeg = gmstDeg(s.now) + 45; s.c.gotoSky(t, s.now); s.run(150);
    CHECK(s.pos[1] < 90 && s.errArcsec(t.raDeg, 30) < 5, "east %f %f", s.pos[0], s.pos[1]);
    t.raDeg = gmstDeg(s.now) - 45; t.epoch = s.now; s.c.gotoSky(t, s.now); s.run(150);
    CHECK(s.pos[1] > 90 && s.errArcsec(t.raDeg, 30) < 5, "west %f %f", s.pos[0], s.pos[1]);
  }
  puts(fails ? "FAILED" : "all core tests passed");
  return fails ? 1 : 0;
}
