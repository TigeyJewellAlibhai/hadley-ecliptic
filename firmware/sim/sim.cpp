// Simulated mount: the real mount_core and protocol code with a pretend motor board.
// Built to WebAssembly for the app's demo mode and tests (see app/scripts/build-sim.sh).
#include <cmath>
#include <cstring>

#include "../src/protocol.h"

static MountCore core;
static Settings settings;
static double clockNow = 0, offset = 0, pos[2];
static bool motors = false;

// Pretend MPU6050 and QMC5883L in the casing of a mount that does not stand quite right.
static struct Lean {
  double alt = 38.5, az = 5;                          // where axis 1 really points: height and direction of its northern end
  double declination = -9, dip = 64, field = 49;      // the Earth's magnetic field, in degrees and microtesla
  double level = -91.5;                               // axis 1 reading at which the tube is straight on top
  double offset[3] = {0.02, -0.015, 0.03};            // accelerometer error, g
  double magnets[3] = {60, -45, 110}, coils = 25;     // motor magnets, and what motor current adds, microtesla
  double noise = 1;
  bool accel = true, mag = true;                      // which chips are fitted
} lean;
class SimBus : public I2cBus {
 public:
  bool present(uint8_t at) override { return (at == 0x68 && lean.accel) || (at == 0x0D && lean.mag); }
  bool write(uint8_t at, uint8_t, uint8_t) override { return present(at); }
  bool read(uint8_t at, uint8_t reg, uint8_t* to, int n) override {
    const double d = 3.14159265358979323846 / 180, a = lean.az * d, h = lean.alt * d, turn = -(pos[0] - lean.level) * d;
    if (!present(at)) return false;
    if (at == 0x68 && reg == 0x75) { to[0] = 0x68; return true; }
    if (at == 0x0D && reg == 0x0D) { to[0] = 0xFF; return true; }
    // East, north, up. n is axis 1, u the part of straight up across it, r to the right of both.
    double nn[3] = {sin(a) * cos(h), cos(a) * cos(h), sin(h)}, uu[3] = {-sin(a) * sin(h), -cos(a) * sin(h), cos(h)}, rr[3] = {cos(a), -sin(a), 0};
    double w[3] = {0, 0, 1};
    bool mag = at == 0x0D;
    if (mag) {
      double D = lean.declination * d, I = lean.dip * d;
      w[0] = lean.field * cos(I) * sin(D); w[1] = lean.field * cos(I) * cos(D); w[2] = -lean.field * sin(I);
    } else if (at != 0x68) return false;
    double along = 0, x = 0, y = 0, v[3];
    for (int i = 0; i < 3; i++) {
      along += w[i] * nn[i];
      x += w[i] * (cos(turn) * uu[i] + sin(turn) * rr[i]);
      y += w[i] * (cos(turn) * rr[i] - sin(turn) * uu[i]);
    }
    // The chips sit with x along axis 1 and a little crooked.
    double c = cos(4 * d), s = sin(4 * d);
    v[0] = c * along + s * x; v[1] = c * x - s * along; v[2] = y;
    for (int i = 0; i < 3; i++) {
      v[i] += mag ? lean.magnets[i] + (motors ? lean.coils * sin(pos[0] * 60 * (i + 1)) : 0) : lean.offset[i];
      v[i] += lean.noise * (mag ? 0.4 : 0.003) * ((next() % 2001) / 1000.0 - 1);
      int16_t raw = (int16_t)lround(v[i] * (mag ? 30 : 16384));
      if (2 * i + 1 < n) { to[2 * i + (mag ? 0 : 1)] = raw & 255; to[2 * i + (mag ? 1 : 0)] = raw >> 8 & 255; }
    }
    return true;
  }
 private:
  static uint32_t next() { static uint32_t n = 7; n = n * 1664525u + 1013904223u; return n >> 8; }
};
static SimBus simBus;
static Sensors sensorSet;

class SimBoard : public Board {
 public:
  double uptime() override { return clockNow; }
  double unixTime() override { return clockNow + offset; }
  void setUnixTime(double t) override { offset = t - clockNow; }
  void axisPosition(double d[2]) override { long s[2]; axisSteps(s); for (int i = 0; i < 2; i++) d[i] = s[i] / core.cfg.axis[i].stepsPerDeg; }
  void setAxisPosition(const double d[2]) override { lean.level += d[0] - pos[0]; pos[0] = d[0]; pos[1] = d[1]; }
  void axisSteps(long s[2]) override { for (int i = 0; i < 2; i++) s[i] = lround(pos[i] * core.cfg.axis[i].stepsPerDeg); }
  uint32_t timerFaults() override { return 0; }
  bool motorsOn() override { return motors; }
  void setMotors(bool on) override { motors = on; }
  void saveSettings() override {}
  void saveModel() override {}
  void reboot() override {}
  void factoryReset() override {}
  std::string deviceId() override { return "DEMO"; }
  Sensors& sensors() override { return sensorSet; }
  void findSensors() override { sensorSet.begin(settings.sensorPinsFree() ? &simBus : nullptr); }
  uint32_t random() override { static uint32_t n = 1; return n = n * 1664525u + 1013904223u; }
};
static SimBoard board;
static Protocol protocol(core, settings, board);
static char io[8192];

extern "C" {
__attribute__((export_name("buffer"))) char* buffer() { return io; }
__attribute__((export_name("init"))) void init() {
  settings.name = "Demo mount";
  settings.code = "demo-code";
  board.findSensors();
  protocol.applyMotion();
  pos[0] = settings.home1;
  pos[1] = settings.home2;
  core.setPosition(pos);
}
__attribute__((export_name("step"))) void step(double seconds) {
  for (int n = (int)lround(seconds / 0.01); n > 0; n--) {
    double p[2];
    board.axisPosition(p);
    core.update(0.01, board.unixTime(), clockNow, p);
    for (int i = 0; i < 2; i++) pos[i] += core.velocity(i) * 0.01;
    clockNow += 0.01;
    sensorSet.tick((uint32_t)(clockNow * 1000), !core.moving());
    protocol.watchLink();
    protocol.restMotors();
  }
}
// For tests: how the pretend mount stands, and what its sensors suffer from.
__attribute__((export_name("stand"))) void stand(double alt, double az, double declination, double dip, double field, double level, double noise, double coils) {
  lean.alt = alt; lean.az = az; lean.declination = declination; lean.dip = dip; lean.field = field; if (level == level) lean.level = level; lean.noise = noise; lean.coils = coils;
}
__attribute__((export_name("fit"))) void fit(int accel, int mag) { lean.accel = accel; lean.mag = mag; }
// usb = 0 behaves like a Bluetooth link, usb = 2 like a new one.
static Access cable, radio;
__attribute__((export_name("handle"))) void handle(int usb) {
  cable.usb = cable.open = true;
  if (usb == 2) radio = Access();
  radio.mtu = 247;
  std::string out = protocol.handle(io, usb == 1 ? cable : radio);
  strncpy(io, out.c_str(), sizeof io - 1);
}
}
