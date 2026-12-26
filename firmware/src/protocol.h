// Text protocol shared by USB serial and Bluetooth LE (a UART-style service, see main.cpp).
//   request:  <id> <command> key=value key=value\n      values are percent-encoded
//   reply:    {"id":<id>,"ok":true,...}\n   or   {"id":<id>,"ok":false,"error":"..."}\n
// Plain C++ so that the simulator uses exactly the same code as the ESP32.
#pragma once
#include <string>

#include "mount_core.h"
#include "sensors.h"

#define ECLIPTIC_VERSION "1.0.0"
#define ECLIPTIC_PROTOCOL 2

// Wiring defaults and usable outputs of each supported chip. Outputs that upset booting, USB, flash or PSRAM are left out.
#ifdef ECLIPTIC_S3  // Waveshare ESP32-S3-Nano: D4 D5 D6 for axis 1, A3 A4 A5 for axis 2, D8 D9 for sensors
#define ECLIPTIC_BOARD "esp32s3"
#define ECLIPTIC_PINS 7, 8, 9, 4, 11, 12
#define ECLIPTIC_I2C 17, 18
#define ECLIPTIC_USABLE 1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21, 38, 39, 40, 41, 42, 47, 48
#else  // ESP32-WROOM, wired as in the OnStepX configuration for this mount
#define ECLIPTIC_BOARD "esp32"
#define ECLIPTIC_PINS 4, 16, 17, 25, 26, 27
#define ECLIPTIC_I2C 21, 22
#define ECLIPTIC_USABLE 2, 4, 5, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33
#endif

struct Settings {
  // Gearing and limits come from the OnStepX configuration for this mount.
  std::string name = "Hadley";
  std::string mount = "gem";  // gem, fork or altaz. Only the app uses it, to build the first pointing model.
  double steps1 = 200.0 * 16 * 175 / 360, steps2 = 200.0 * 16 * 175 / 360;  // motor steps * microsteps * gear ratio / 360
  int rev1 = 0, rev2 = 0;
  double min1 = -190, max1 = 10, home1 = -90;
  double min2 = -95, max2 = 275, home2 = 90;
  double maxrate = 2.0, accel = 1.0;
  int step1, dir1, en1, step2, dir2, en2;
  int enlow = 1;  // 1 when the drivers are enabled by a low signal
  int enuse = 1;    // 0 when the enable inputs are not wired, so the motors always have power
  int stepinv = 0;  // 1 when a step is a low pulse, as with the plus sides of the inputs joined together
  int pulse = 25, dirwait = 25;  // microseconds: length of a step pulse, and from a direction change to the next step
  int wakewait = 0;              // milliseconds from switching the motors on to the first step
  int sda, scl;    // tilt sensor and compass, found by themselves
  int idleoff = 0;  // minutes of standstill before the motors rest without current, 0 keeps them on
  int hold = 0;  // when the connection is lost: 0 stops the mount, 1 carries on with the last goto or tracking
  std::string code;  // needed to control the mount over Bluetooth
  Settings() {
    const int p[] = {ECLIPTIC_PINS}, w[] = {ECLIPTIC_I2C};
    sda = w[0]; scl = w[1];
    step1 = p[0]; dir1 = p[1]; en1 = p[2]; step2 = p[3]; dir2 = p[4]; en2 = p[5];
  }
  // Motors come first: where one uses a sensor pin, the firmware never looks for sensors.
  bool sensorPinsFree() const {
    if (sda == scl) return false;
    for (int p : {sda, scl})
      if (p == step1 || p == dir1 || p == step2 || p == dir2 || (enuse && (p == en1 || p == en2))) return false;
    return true;
  }
};

// What the protocol needs from the hardware (or the simulator).
class Board {
 public:
  virtual ~Board() = default;
  virtual double unixTime() = 0;
  virtual double uptime() = 0;
  virtual void setUnixTime(double t) = 0;
  virtual void axisPosition(double deg[2]) = 0;
  virtual void setAxisPosition(const double deg[2]) = 0;
  virtual void axisSteps(long steps[2]) = 0;
  virtual uint32_t timerFaults() = 0;  // times the step timer had to be restarted, normally 0
  virtual bool motorsOn() = 0;
  virtual void setMotors(bool on) = 0;
  virtual void saveSettings() = 0;
  virtual void saveModel() = 0;
  virtual void reboot() = 0;
  virtual void factoryReset() = 0;
  virtual std::string deviceId() = 0;
  virtual uint32_t random() = 0;
  virtual Sensors& sensors() = 0;
  virtual void findSensors() = 0;  // looks at the bus again
};

// Who is asking. USB is trusted. A Bluetooth link starts locked: hello gives it a nonce, and
// "auth proof=" with SHA-256 of "<nonce>:<code>" opens it, so the code itself is never sent over the air.
struct Access {
  bool usb = false;
  bool open = false;
  int mtu = 0;  // Bluetooth packet size, 0 on USB
  std::string nonce;
};

class Protocol {
 public:
  Protocol(MountCore& core, Settings& settings, Board& board) : core_(core), set_(settings), board_(board) {}
  std::string handle(const std::string& line, Access& who);
  void applyMotion();
  void watchLink();   // call often: stops the mount when nobody has been connected for a while
  void restMotors();  // call often: switches the motors off after standing still for the chosen time

 private:
  std::string status();
  std::string hello(Access& who);
  std::string config(const Access& who);
  const char* applySettings(const std::string& args, bool& needReboot);
  MountCore& core_;
  Settings& set_;
  Board& board_;
  double stillSince_ = 0, heardAt_ = 0;
  double follow_ = 0, followedAt_ = 0;  // seconds without a new goto after which a followed satellite is let go, or 0

 public:
  volatile bool linkUp = false;  // an unlocked Bluetooth link is connected. Commands count as well, for USB.
  bool positionKnown = false;  // false after power-up until the start position or a star is confirmed
};

// Reads key=value from the arguments. False when the key is missing.
bool argText(const std::string& args, const char* key, std::string& out);
bool argNumber(const std::string& args, const char* key, double& out);
std::string jsonText(const std::string& s);
