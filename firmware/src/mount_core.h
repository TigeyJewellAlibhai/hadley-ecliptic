// Mount motion and pointing logic. Plain C++ with no Arduino dependency, so the same
// code runs on the ESP32, in the host tests, and in the desktop simulator.
#pragma once
#include <cstdint>

enum class MountState : uint8_t { Idle, Jog, GotoAxis, Goto, Track };
enum class StopReason : uint8_t { None, User, Limit, LinkLost };

struct AxisConfig {
  double stepsPerDeg = 200.0 * 16 * 175 / 360;  // motor steps * microsteps * gear ratio / 360
  bool reverse = false;
  double minDeg = -270.0;
  double maxDeg = 270.0;
  double homeDeg = 0.0;  // the angle this axis is at when the scope is in its start position
};

struct MotionConfig {
  AxisConfig axis[2];
  double maxRate = 2.0;  // deg/s
  double accel = 1.0;    // deg/s^2
};

// Geometry: the mount frame is right handed. Pointing direction for axis angles (a1, a2) is
//   m = (cos a2 cos a1, -cos a2 sin a1, sin a2)
// Alt-az: x north, y west, z up, so a1 is azimuth (N to E) and a2 is altitude.
// Equatorial: z is the pole, a1 is hour angle (growing westward) and a2 is declination.
//
// The sky is a frame fixed to the turning Earth, using Greenwich hour angle h and declination d:
//   e = (cos d cos h, -cos d sin h, sin d)
// Alignment is the rotation R with m = R e, plus a zero offset on axis 2.
// That covers any tilt of the base, so the mount needs no levelling or polar alignment.
struct PointingModel {
  double r[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1};
  double zero2 = 0.0;
  int quality = 0;  // 0 none, 1 estimate from location, 2 star aligned
};

struct SkyTarget {
  double raDeg = 0, decDeg = 0;            // equator of date
  double raRate = 0, decRate = 0;          // deg/hour, for the Moon and planets
  double epoch = 0;                        // unix seconds that raDeg/decDeg are valid for
};

double gmstDeg(double unixSeconds);

class MountCore {
 public:
  MotionConfig cfg;
  PointingModel model;

  // Commands. Each returns nullptr on success or a short error string.
  const char* gotoSky(const SkyTarget& t, double now, bool sameSide = false);
  const char* gotoAxis(double a1, double a2);
  const char* jog(double v1, double v2, double uptime);
  const char* trackHere(double now);
  void stop(StopReason why = StopReason::User);
  void emergencyStop();

  // One control step. pos is the measured axis position in degrees.
  // Afterwards velocity() holds the commanded rate of each axis in deg/s.
  void update(double dt, double now, double uptime, const double pos[2]);

  double velocity(int i) const { return vel_[i]; }
  bool moving() const;
  MountState state() const { return state_; }
  StopReason stopReason() const { return reason_; }
  bool timeKnown = false;

  void skyToAxes(double raDeg, double decDeg, double now, double& a1, double& a2) const;
  void axesToSky(double a1, double a2, double now, double& raDeg, double& decDeg) const;
  // Chooses the axis angles inside the limits that point the same way. False if there are none.
  bool resolve(double& a1, double& a2, const double ref[2], bool nearestOnly) const;
  void setPosition(const double pos[2]) { pos_[0] = pos[0]; pos_[1] = pos[1]; }

 private:
  bool targetAt(double now, const double ref[2], bool nearest, double out[2]) const;
  double approach(double err) const;

  MountState state_ = MountState::Idle;
  StopReason reason_ = StopReason::None;
  SkyTarget target_;
  double axisTarget_[2] = {0, 0};
  double lastTarget_[2] = {0, 0};
  double jogRate_[2] = {0, 0};
  double jogDeadline_ = 0;
  bool resumeTracking_ = false;
  bool halt_ = false;
  double vel_[2] = {0, 0};
  double pos_[2] = {0, 0};
};
