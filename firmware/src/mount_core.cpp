#include "mount_core.h"

#include <cmath>

static const double kDeg = 3.14159265358979323846 / 180.0;
static const double kGain = 4.0;            // 1/s, position loop near the target
static const double kArrived = 0.004;       // deg
static const double kJogTimeout = 1.0;      // s without a refresh before a jog stops

static double clampd(double v, double lo, double hi) { return v < lo ? lo : (v > hi ? hi : v); }

double gmstDeg(double unixSeconds) {
  double days = unixSeconds / 86400.0 - 10957.5;  // since J2000.0
  double g = fmod(280.46061837 + 360.98564736629 * days, 360.0);
  return g < 0 ? g + 360.0 : g;
}

void MountCore::skyToAxes(double ra, double dec, double now, double& a1, double& a2) const {
  double h = (gmstDeg(now) - ra) * kDeg, d = dec * kDeg;
  double e[3] = {cos(d) * cos(h), -cos(d) * sin(h), sin(d)};
  const double* r = model.r;
  double x = r[0] * e[0] + r[1] * e[1] + r[2] * e[2];
  double y = r[3] * e[0] + r[4] * e[1] + r[5] * e[2];
  double z = r[6] * e[0] + r[7] * e[1] + r[8] * e[2];
  a1 = atan2(-y, x) / kDeg;
  a2 = asin(clampd(z, -1, 1)) / kDeg + model.zero2;
}

void MountCore::axesToSky(double a1, double a2, double now, double& ra, double& dec) const {
  double p = a1 * kDeg, q = (a2 - model.zero2) * kDeg;
  double m[3] = {cos(q) * cos(p), -cos(q) * sin(p), sin(q)};
  const double* r = model.r;
  double x = r[0] * m[0] + r[3] * m[1] + r[6] * m[2];
  double y = r[1] * m[0] + r[4] * m[1] + r[7] * m[2];
  double z = r[2] * m[0] + r[5] * m[1] + r[8] * m[2];
  dec = asin(clampd(z, -1, 1)) / kDeg;
  ra = fmod(gmstDeg(now) - atan2(-y, x) / kDeg + 720.0, 360.0);
}

bool MountCore::resolve(double& a1, double& a2, const double ref[2], bool nearestOnly) const {
  bool found = false;
  double best = 1e9, b1 = 0, b2 = 0;
  // Two axis settings reach each direction: (a1, a2), and the axis 2 "through the pole" one.
  double alt[2][2] = {{a1, a2}, {a1 + 180.0, 180.0 - a2 + 2.0 * model.zero2}};
  // While following a target, stay on the same side of the axis 2 pole. Otherwise a pass close to
  // the zenith would slip onto the other setting and run into the limit.
  int side = cos((ref[1] - model.zero2) * kDeg) >= 0 ? 0 : 1;
  for (int s = 0; s < 2; s++) {
    if (nearestOnly && s != side) continue;
    const double* c = alt[s];
    for (int j = -2; j <= 2; j++) {
      for (int k = -1; k <= 1; k++) {
        double p = c[0] + 360.0 * j, q = c[1] + 360.0 * k;
        // When following a target, limits are checked by the caller so it can report them.
        if (!nearestOnly && (p < cfg.axis[0].minDeg || p > cfg.axis[0].maxDeg ||
                             q < cfg.axis[1].minDeg || q > cfg.axis[1].maxDeg)) continue;
        double cost = fmax(fabs(p - ref[0]), fabs(q - ref[1]));
        if (cost < best) { best = cost; b1 = p; b2 = q; found = true; }
      }
    }
  }
  if (found) { a1 = b1; a2 = b2; }
  return found;
}

bool MountCore::targetAt(double now, const double ref[2], bool nearest, double out[2]) const {
  double hours = (now - target_.epoch) / 3600.0;
  skyToAxes(target_.raDeg + target_.raRate * hours, target_.decDeg + target_.decRate * hours, now,
            out[0], out[1]);
  return resolve(out[0], out[1], ref, nearest);
}

const char* MountCore::gotoSky(const SkyTarget& t, double now, bool sameSide) {
  if (!timeKnown) return "time not set";
  if (!model.quality) return "no pointing model";
  SkyTarget old = target_;
  target_ = t;
  double out[2];
  if (!targetAt(now, sameSide ? lastTarget_ : pos_, sameSide, out)) { target_ = old; return "target is outside the axis limits"; }
  lastTarget_[0] = out[0];
  lastTarget_[1] = out[1];
  if (!(sameSide && state_ == MountState::Track)) state_ = MountState::Goto;
  reason_ = StopReason::None;
  halt_ = false;
  return nullptr;
}

const char* MountCore::gotoAxis(double a1, double a2) {
  double a[2] = {a1, a2};
  for (int i = 0; i < 2; i++)
    if (!(a[i] >= cfg.axis[i].minDeg && a[i] <= cfg.axis[i].maxDeg)) return "angle is outside the axis limits";
  axisTarget_[0] = a1;
  axisTarget_[1] = a2;
  state_ = MountState::GotoAxis;
  reason_ = StopReason::None;
  halt_ = false;
  return nullptr;
}

const char* MountCore::jog(double v1, double v2, double uptime) {
  if (state_ != MountState::Jog) {
    if (v1 == 0 && v2 == 0) return nullptr;
    resumeTracking_ = state_ == MountState::Track;
  }
  jogRate_[0] = clampd(v1, -cfg.maxRate, cfg.maxRate);
  jogRate_[1] = clampd(v2, -cfg.maxRate, cfg.maxRate);
  jogDeadline_ = uptime + kJogTimeout;
  state_ = MountState::Jog;
  reason_ = StopReason::None;
  halt_ = false;
  return nullptr;
}

const char* MountCore::trackHere(double now) {
  if (!timeKnown) return "time not set";
  if (!model.quality) return "no pointing model";
  target_ = SkyTarget();
  target_.epoch = now;
  axesToSky(pos_[0], pos_[1], now, target_.raDeg, target_.decDeg);
  lastTarget_[0] = pos_[0];
  lastTarget_[1] = pos_[1];
  state_ = MountState::Track;
  reason_ = StopReason::None;
  halt_ = false;
  return nullptr;
}

void MountCore::stop(StopReason why) {
  state_ = MountState::Idle;
  reason_ = why;
}

void MountCore::emergencyStop() {
  stop(StopReason::User);
  halt_ = true;
  vel_[0] = vel_[1] = 0;
}

bool MountCore::moving() const { return vel_[0] != 0 || vel_[1] != 0; }

// Speed that brings an axis to rest at distance err: linear close in, square root further out.
double MountCore::approach(double err) const {
  double a = cfg.accel * 0.8, linear = a / (kGain * kGain), e = fabs(err);
  double v = e < linear ? kGain * e : sqrt(2.0 * a * (e - linear / 2.0));
  return err < 0 ? -v : v;
}

void MountCore::update(double dt, double now, double uptime, const double pos[2]) {
  pos_[0] = pos[0];
  pos_[1] = pos[1];
  double want[2] = {0, 0};

  if (state_ == MountState::Jog) {
    if (uptime > jogDeadline_ && (jogRate_[0] != 0 || jogRate_[1] != 0)) { jogRate_[0] = jogRate_[1] = 0; reason_ = StopReason::LinkLost; }
    want[0] = jogRate_[0];
    want[1] = jogRate_[1];
    if (jogRate_[0] == 0 && jogRate_[1] == 0 && fabs(vel_[0]) < 0.02 && fabs(vel_[1]) < 0.02) {
      if (resumeTracking_) {
        trackHere(now);  // carry on tracking from wherever the jog ended
      } else {
        state_ = MountState::Idle;
      }
    }
  }
  if (state_ == MountState::GotoAxis) {
    bool done = true;
    for (int i = 0; i < 2; i++) {
      double err = axisTarget_[i] - pos[i];
      want[i] = clampd(approach(err), -cfg.maxRate, cfg.maxRate);
      if (fabs(err) > kArrived) done = false;
    }
    if (done) state_ = MountState::Idle;
  }
  if (state_ == MountState::Goto || state_ == MountState::Track) {
    double t0[2], t1[2];
    targetAt(now, lastTarget_, true, t0);
    targetAt(now + 1.0, t0, true, t1);
    bool outside = false;
    for (int i = 0; i < 2; i++)
      if (t0[i] < cfg.axis[i].minDeg || t0[i] > cfg.axis[i].maxDeg) outside = true;
    if (outside) {
      stop(StopReason::Limit);
    } else {
      bool close = true;
      for (int i = 0; i < 2; i++) {
        double err = t0[i] - pos[i];
        double rate = clampd(t1[i] - t0[i], -cfg.maxRate, cfg.maxRate);
        want[i] = clampd(rate + approach(err), -cfg.maxRate, cfg.maxRate);
        if (fabs(err) > kArrived) close = false;
        lastTarget_[i] = t0[i];
      }
      if (close && state_ == MountState::Goto) state_ = MountState::Track;
    }
  }
  if (state_ == MountState::Idle) want[0] = want[1] = 0;

  for (int i = 0; i < 2; i++) {
    if (halt_) { vel_[i] = 0; continue; }
    // Never move so fast that the axis could not stop before its limit. Moving back in is allowed.
    double up = cfg.axis[i].maxDeg - pos[i], down = cfg.axis[i].minDeg - pos[i];
    double hi = up > 0 ? approach(up) : 0, lo = down < 0 ? approach(down) : 0;
    want[i] = clampd(want[i], lo, hi);
    double dv = cfg.accel * dt;
    vel_[i] = clampd(want[i], vel_[i] - dv, vel_[i] + dv);
  }
}
