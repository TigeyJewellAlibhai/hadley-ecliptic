// Optional tilt sensor (accelerometer) and compass (magnetometer) on one I2C bus, in the casing that turns with axis 1.
// Plain C++, so that the tests and the demo mount run the same driver code against pretend chips.
#pragma once
#include <cstdint>
#include <string>

class I2cBus {
 public:
  virtual ~I2cBus() = default;
  virtual bool present(uint8_t address) = 0;
  virtual bool write(uint8_t address, uint8_t reg, uint8_t value) = 0;
  virtual bool read(uint8_t address, uint8_t reg, uint8_t* to, int n) = 0;
};

enum AccelKind { kAccelNone, kAccelMpu6050, kAccelAdxl345, kAccelLis3dh, kAccelBmi160, kAccelKinds };
enum MagKind { kMagNone, kMagHmc5883l, kMagQmc5883l, kMagQmc5883p, kMagLis3mdl, kMagKinds };

class Sensors {
 public:
  // Looks for every chip it knows and sets up what it finds. nullptr: there is no bus to look on.
  void begin(I2cBus* bus);
  // Averages n readings, taken every 20 ms after a pause for the mount to settle.
  void start(int n, uint32_t ms);
  // Call often. still: neither axis is moving.
  void tick(uint32_t ms, bool still);
  // Keeps reading, moving or not, for 2 s after the last call. For pictures that follow the mount.
  void live(uint32_t ms);
  std::string liveReport() const;
  std::string report() const;  // JSON members without braces
  bool any() const { return accel_ || mag_; }

 private:
  bool findAccel(int kind);
  bool findMag(int kind);
  bool readAccel(double g[3]);
  bool readMag(double ut[3]);
  struct Mean {
    double sum[3], sq[3];
    int n;
    void clear() { *this = Mean(); }
    void add(const double v[3]);
    std::string json(const char* name) const;
  };
  I2cBus* bus_ = nullptr;
  int accel_ = 0, mag_ = 0;
  uint8_t accelAt_ = 0, magAt_ = 0;
  std::string addresses_;
  Mean a_ = {}, m_ = {};
  int want_ = 0, taken_ = 0, failed_ = 0;
  double nowA_[3] = {}, nowM_[3] = {};  // smoothed over about 0.1 s
  uint32_t liveUntil_ = 0;
  int liveA_ = 0, liveM_ = 0;  // readings in the smoothed values
  bool live_ = false;
  uint32_t next_ = 0, id_ = 0;
  bool busy_ = false, clipped_ = false, moved_ = false;
};
