#include "sensors.h"

#include <cmath>
#include <cstdio>

static const char* const kAccelNames[] = {"", "MPU6050", "ADXL345", "LIS3DH", "BMI160"};
static const char* const kMagNames[] = {"", "HMC5883L", "QMC5883L", "QMC5883P", "LIS3MDL"};
static const uint32_t kSettleMs = 400, kEveryMs = 20;

static int16_t le(const uint8_t* b) { return (int16_t)(b[0] | b[1] << 8); }
static int16_t be(const uint8_t* b) { return (int16_t)(b[1] | b[0] << 8); }

void Sensors::Mean::add(const double v[3]) {
  for (int i = 0; i < 3; i++) { sum[i] += v[i]; sq[i] += v[i] * v[i]; }
  n++;
}
std::string Sensors::Mean::json(const char* name) const {
  char b[128];
  double var = 0;
  for (int i = 0; i < 3; i++) var += fmax(0, sq[i] / n - sum[i] / n * (sum[i] / n));
  snprintf(b, sizeof b, ",\"%s\":[%.5f,%.5f,%.5f],\"%sNoise\":%.5f", name, sum[0] / n, sum[1] / n, sum[2] / n, name, sqrt(var));
  return b;
}

void Sensors::begin(I2cBus* bus) {
  bus_ = bus;
  accel_ = mag_ = 0;
  busy_ = live_ = false;
  id_ = 0;
  addresses_.clear();
  if (!bus) return;
  for (int at = 8; at < 0x78; at++)
    if (bus->present(at)) addresses_ += (addresses_.empty() ? "" : ",") + std::to_string(at);
  for (int k = 1; k < kAccelKinds && !accel_; k++)
    if (findAccel(k)) accel_ = k;
  for (int k = 1; k < kMagKinds && !mag_; k++)
    if (findMag(k)) mag_ = k;
}

// Each chip is recognised by its identity register, then set to its finest range that a motor nearby cannot overload.
bool Sensors::findAccel(int kind) {
  static const uint8_t at[][2] = {{0, 0}, {0x68, 0x69}, {0x53, 0x1D}, {0x18, 0x19}, {0x68, 0x69}};
  for (uint8_t a : at[kind]) {
    uint8_t id = 0;
    accelAt_ = a;
    if (kind == kAccelMpu6050) {  // and its relatives 6500, 9250, 9255 and ICM-206xx, which share these registers
      if (!bus_->read(a, 0x75, &id, 1)) continue;
      bool known = false;
      for (uint8_t v : {0x68, 0x70, 0x71, 0x73, 0x98, 0x12}) known |= id == v;
      if (known && bus_->write(a, 0x6B, 0x01) && bus_->write(a, 0x1A, 0x04) && bus_->write(a, 0x1C, 0x00) &&
          (id == 0x68 || bus_->write(a, 0x1D, 0x04))) return true;
    } else if (kind == kAccelAdxl345) {
      if (bus_->read(a, 0x00, &id, 1) && id == 0xE5 && bus_->write(a, 0x2C, 0x09) && bus_->write(a, 0x31, 0x08) && bus_->write(a, 0x2D, 0x08)) return true;
    } else if (kind == kAccelLis3dh) {
      if (bus_->read(a, 0x0F, &id, 1) && id == 0x33 && bus_->write(a, 0x20, 0x47) && bus_->write(a, 0x23, 0x88)) return true;
    } else if (kind == kAccelBmi160) {
      if (bus_->read(a, 0x00, &id, 1) && id == 0xD1 && bus_->write(a, 0x40, 0x28) && bus_->write(a, 0x41, 0x03) && bus_->write(a, 0x7E, 0x11)) return true;
    }
  }
  return false;
}

bool Sensors::findMag(int kind) {
  static const uint8_t at[][2] = {{0, 0}, {0x1E, 0}, {0x0D, 0}, {0x2C, 0}, {0x1C, 0x1E}};
  for (uint8_t a : at[kind]) {
    uint8_t id[3] = {};
    if (!a) continue;
    magAt_ = a;
    if (kind == kMagHmc5883l) {  // 75 readings a second, each the mean of 8, up to 4 gauss
      if (bus_->read(a, 0x0A, id, 3) && id[0] == 'H' && id[1] == '4' && id[2] == '3' && bus_->write(a, 0x00, 0x78) && bus_->write(a, 0x01, 0x80) && bus_->write(a, 0x02, 0x00)) return true;
    } else if (kind == kMagQmc5883l) {  // 50 Hz, up to 8 gauss
      if (bus_->read(a, 0x0D, id, 1) && id[0] == 0xFF && bus_->write(a, 0x0B, 0x01) && bus_->write(a, 0x0A, 0x00) && bus_->write(a, 0x09, 0x15)) return true;
    } else if (kind == kMagQmc5883p) {
      if (bus_->read(a, 0x00, id, 1) && id[0] == 0x80 && bus_->write(a, 0x0B, 0x08) && bus_->write(a, 0x0A, 0x05)) return true;
    } else if (kind == kMagLis3mdl) {
      if (bus_->read(a, 0x0F, id, 1) && id[0] == 0x3D && bus_->write(a, 0x20, 0x7C) && bus_->write(a, 0x21, 0x20) && bus_->write(a, 0x23, 0x0C) && bus_->write(a, 0x24, 0x40) && bus_->write(a, 0x22, 0x00)) return true;
    }
  }
  return false;
}

bool Sensors::readAccel(double g[3]) {
  static const uint8_t from[] = {0, 0x3B, 0x32, 0x28 | 0x80, 0x12};
  static const double perG[] = {1, 16384, 256, 16000, 16384};
  uint8_t b[6];
  if (!bus_->read(accelAt_, from[accel_], b, 6)) return false;
  for (int i = 0; i < 3; i++) g[i] = (accel_ == kAccelMpu6050 ? be(b + 2 * i) : le(b + 2 * i)) / perG[accel_];
  return g[0] || g[1] || g[2];  // all zero is a chip that lost its power and its setup
}

bool Sensors::readMag(double ut[3]) {
  static const uint8_t from[] = {0, 0x03, 0x00, 0x01, 0x28 | 0x80};
  static const double perUt[] = {1, 4.40, 30.0, 37.5, 34.21};
  uint8_t b[6];
  if (!bus_->read(magAt_, from[mag_], b, 6)) return false;
  int16_t v[3];
  for (int i = 0; i < 3; i++) v[i] = mag_ == kMagHmc5883l ? be(b + 2 * i) : le(b + 2 * i);
  if (mag_ == kMagHmc5883l) { int16_t z = v[1]; v[1] = v[2]; v[2] = z; }  // this chip sends x, z, y
  for (int i = 0; i < 3; i++) {
    if (mag_ == kMagHmc5883l ? v[i] == -4096 : v[i] >= 32000 || v[i] <= -32000) clipped_ = true;
    ut[i] = v[i] / perUt[mag_];
  }
  return v[0] || v[1] || v[2];
}

void Sensors::start(int n, uint32_t ms) {
  a_.clear();
  m_.clear();
  want_ = n;
  taken_ = failed_ = 0;
  clipped_ = moved_ = false;
  next_ = ms + kSettleMs;
  busy_ = true;
  id_++;
}

void Sensors::live(uint32_t ms) {
  if (!live_) { liveA_ = liveM_ = 0; if (!busy_) next_ = ms; }
  live_ = true;
  liveUntil_ = ms + 2000;
}
static void blend(double to[3], const double v[3], int& n) {
  double k = n < 4 ? 1.0 / (n + 1) : 0.2;
  for (int i = 0; i < 3; i++) to[i] += (v[i] - to[i]) * k;
  n = n < 1000 ? n + 1 : n;
}
std::string Sensors::liveReport() const {
  char b[180];
  std::string s = "\"live\":true";
  if (liveA_) { snprintf(b, sizeof b, ",\"a\":[%.4f,%.4f,%.4f]", nowA_[0], nowA_[1], nowA_[2]); s += b; }
  if (liveM_) { snprintf(b, sizeof b, ",\"m\":[%.2f,%.2f,%.2f]", nowM_[0], nowM_[1], nowM_[2]); s += b; }
  return s;
}

void Sensors::tick(uint32_t ms, bool still) {
  if (live_ && (int32_t)(ms - liveUntil_) > 0) live_ = false;
  if (live_ && !busy_) {
    if ((int32_t)(ms - next_) < 0) return;
    next_ = ms + kEveryMs;
    double v[3];
    // A chip that stops answering must not leave its last value standing.
    if (accel_) { if (readAccel(v)) blend(nowA_, v, liveA_); else liveA_ = 0; }
    if (mag_) { if (readMag(v)) blend(nowM_, v, liveM_); else liveM_ = 0; }
    return;
  }
  if (!busy_) return;
  if (!still) { moved_ = true; busy_ = false; return; }
  if ((int32_t)(ms - next_) < 0) return;
  next_ = ms + kEveryMs;
  double v[3];
  if (accel_) { if (readAccel(v)) a_.add(v); else failed_++; }
  if (mag_) { if (readMag(v)) m_.add(v); else failed_++; }
  if (++taken_ >= want_) busy_ = false;
}

std::string Sensors::report() const {
  char b[200];
  snprintf(b, sizeof b, "\"accel\":\"%s\",\"mag\":\"%s\",\"bus\":[%s],\"sample\":%u,\"busy\":%s", kAccelNames[accel_], kMagNames[mag_],
           addresses_.size() < 100 ? addresses_.c_str() : "", (unsigned)id_, busy_ ? "true" : "false");
  std::string s = b;
  if (busy_ || !id_) return s;
  snprintf(b, sizeof b, ",\"failed\":%d,\"clipped\":%s,\"moved\":%s", failed_, clipped_ ? "true" : "false", moved_ ? "true" : "false");
  s += b;
  if (a_.n) s += a_.json("a");
  if (m_.n) s += m_.json("m");
  return s;
}
