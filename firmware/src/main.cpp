// Hadley Ecliptic: hardware layer for the ESP32 and ESP32-S3. Pointing logic lives in mount_core, commands in protocol.
#include <Arduino.h>
#include <BLEDevice.h>
#ifdef CONFIG_BLUEDROID_ENABLED
#include <BLE2902.h>
#endif
#include <Preferences.h>
#include <Wire.h>
#include <Update.h>
#include <bootloader_random.h>
#include <driver/gpio.h>
#include <esp_mac.h>
#include <esp_random.h>
#include <esp_timer.h>
#include <freertos/stream_buffer.h>
#include <soc/gpio_struct.h>

#include "mount_core.h"
#include "protocol.h"

// Nordic UART layout, which generic Bluetooth terminal apps also understand.
#define ECLIPTIC_SERVICE "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
#define ECLIPTIC_RX "6e400002-b5a3-f393-e0a9-e50e24dcca9e"  // app to mount
#define ECLIPTIC_TX "6e400003-b5a3-f393-e0a9-e50e24dcca9e"  // mount to app
#ifndef ECLIPTIC_TICK_HZ
#define ECLIPTIC_TICK_HZ 40000
#endif
// Step timer. A pulse and a direction change each last one tick (25 us), comfortable for TB6600 modules.
static const uint32_t kTickHz = ECLIPTIC_TICK_HZ;

// ---------------------------------------------------------------- step generation
struct StepAxis {
  uint32_t stepMask[2], dirMask[2];  // for GPIO 0-31 and 32-39
  volatile uint32_t inc = 0;         // step rate as a fraction of 2^32 per tick
  volatile bool wantForward = true;
  bool forward = true;
  uint8_t high = 0, wait = 0;  // ticks left of the step pulse, and of the pause after a direction change
  volatile bool invert = false;
  volatile uint32_t phase = 0x80000000u;
  volatile int32_t count = 0;
};
static StepAxis axes[2];
static portMUX_TYPE stepMux = portMUX_INITIALIZER_UNLOCKED;
// Set once at start-up from the settings, in timer ticks.
static uint8_t pulseTicks = 1, dirTicks = 1;
static bool stepIdle = false;  // level of the step pins between pulses
static hw_timer_t* stepTimer = nullptr;
static volatile uint32_t ticks = 0;
static uint32_t timerRestarts = 0;

static inline void IRAM_ATTR pinWrite(const uint32_t m[2], bool on) {
  if (on) {
    if (m[0]) GPIO.out_w1ts = m[0];
    if (m[1]) GPIO.out1_w1ts.val = m[1];
  } else {
    if (m[0]) GPIO.out_w1tc = m[0];
    if (m[1]) GPIO.out1_w1tc.val = m[1];
  }
}

static void IRAM_ATTR onStepTick() {
  portENTER_CRITICAL_ISR(&stepMux);
  ticks = ticks + 1;
  for (auto& a : axes) {
    if (a.high && --a.high == 0) pinWrite(a.stepMask, stepIdle);
    if (a.wait) { a.wait--; continue; }
    if (a.forward != a.wantForward) {
      if (a.high) continue;
      // Change direction on a tick of its own so the driver sees it well before the next step.
      a.forward = a.wantForward;
      pinWrite(a.dirMask, a.forward != a.invert);
      a.phase = 0x80000000u;
      a.wait = dirTicks - 1;
      continue;
    }
    uint32_t before = a.phase;
    a.phase = before + a.inc;
    if (a.phase < before) {
      pinWrite(a.stepMask, !stepIdle);
      a.high = pulseTicks;
      a.count = a.count + (a.forward ? 1 : -1);
    }
  }
  portEXIT_CRITICAL_ISR(&stepMux);
}

// The timer must be stopped. The alarm is set before counting starts, or a short one is already in the past.
static void armStepTimer() {
  timerWrite(stepTimer, 0);
  timerAlarm(stepTimer, 1000000 / kTickHz, true, 0);
  timerStart(stepTimer);
}

// ---------------------------------------------------------------- state
static MountCore core;
static Settings settings;
static Settings wired;  // as they were at start-up: new pins and signal options count only after a restart
static Preferences nvs;
static SemaphoreHandle_t coreLock;
static double timeOffset = 0;  // unix time minus uptime
static bool motorsEnabled = false;
static double motorsReadyAt = 0;  // uptime from which the drivers accept steps
static uint32_t rebootAt = 0;

static void setEnablePins(bool on) {
  if (wired.enuse) {
    int level = (on == (wired.enlow != 0)) ? LOW : HIGH;
    digitalWrite(wired.en1, level);
    digitalWrite(wired.en2, level);
  }
  motorsEnabled = on || !wired.enuse;
  motorsReadyAt = esp_timer_get_time() / 1e6 + wired.wakewait / 1e3;
}

class WireBus : public I2cBus {
 public:
  // An address without a chip answers "no" within a millisecond. Waiting out the time limit means that a line is stuck,
  // and then asking all the others would only hold everything up.
  int slow = 0;
  bool present(uint8_t at) override {
    if (slow >= 3) return false;
    uint32_t from = millis();
    Wire.beginTransmission(at);
    bool yes = Wire.endTransmission() == 0;
    if (!yes && millis() - from > 10) slow++;
    return yes;
  }
  bool write(uint8_t at, uint8_t reg, uint8_t v) override { Wire.beginTransmission(at); Wire.write(reg); Wire.write(v); return Wire.endTransmission() == 0; }
  bool read(uint8_t at, uint8_t reg, uint8_t* to, int n) override {
    Wire.beginTransmission(at);
    Wire.write(reg);
    if (Wire.endTransmission(false) != 0 || Wire.requestFrom(at, (size_t)n) != (size_t)n) return false;
    for (int i = 0; i < n; i++) to[i] = Wire.read();
    return true;
  }
};
static WireBus wireBus;
static Sensors sensorSet;

class Esp32Board : public Board {
 public:
  double uptime() override { return esp_timer_get_time() / 1e6; }
  double unixTime() override { return uptime() + timeOffset; }
  void setUnixTime(double t) override { timeOffset = t - uptime(); }
  void axisPosition(double deg[2]) override {
    for (int i = 0; i < 2; i++) {
      portENTER_CRITICAL(&stepMux);
      int32_t n = axes[i].count;
      double f = axes[i].phase / 4294967296.0 - 0.5;
      bool fwd = axes[i].forward;
      portEXIT_CRITICAL(&stepMux);
      deg[i] = (n + (fwd ? f : -f)) / core.cfg.axis[i].stepsPerDeg;
    }
  }
  void setAxisPosition(const double deg[2]) override {
    for (int i = 0; i < 2; i++) {
      int32_t n = lround(deg[i] * core.cfg.axis[i].stepsPerDeg);
      bool inv = core.cfg.axis[i].reverse;
      portENTER_CRITICAL(&stepMux);
      axes[i].count = n;
      axes[i].phase = 0x80000000u;
      if (axes[i].invert != inv) {
        axes[i].invert = inv;
        pinWrite(axes[i].dirMask, axes[i].forward != inv);
      }
      portEXIT_CRITICAL(&stepMux);
    }
  }
  uint32_t timerFaults() override { return timerRestarts; }
  void axisSteps(long s[2]) override { s[0] = axes[0].count; s[1] = axes[1].count; }
  bool motorsOn() override { return motorsEnabled; }
  void setMotors(bool on) override { if (on != motorsEnabled) setEnablePins(on); }
  void saveSettings() override;
  void saveModel() override { nvs.putBytes("model", &core.model, sizeof core.model); }
  void reboot() override { rebootAt = millis() + 300; }
  void factoryReset() override;
  std::string deviceId() override {
    uint8_t m[6];
    char b[8];
    esp_read_mac(m, ESP_MAC_BT);
    snprintf(b, sizeof b, "%02X%02X", m[4], m[5]);
    return b;
  }
  uint32_t random() override { return esp_random(); }
  Sensors& sensors() override { return sensorSet; }
  void findSensors() override;
};
static Esp32Board board;
void Esp32Board::factoryReset() {
  Preferences old;
  if (old.begin("astra")) { old.clear(); old.end(); }  // or the next start would bring the old settings back
  nvs.clear();
  reboot();
}
void Esp32Board::findSensors() {
  if (!wired.sensorPinsFree()) return;
  Wire.end();
  Wire.begin(wired.sda, wired.scl, 100000);
  Wire.setTimeOut(20);
  wireBus.slow = 0;
  sensorSet.begin(&wireBus);
}
static Protocol protocol(core, settings, board);

// ---------------------------------------------------------------- saved settings
template <class D, class I, class S>
static void eachSetting(D num, I integer, S text) {
  Settings& s = settings;
  num("steps1", s.steps1); num("steps2", s.steps2); num("min1", s.min1); num("max1", s.max1); num("home1", s.home1);
  num("min2", s.min2); num("max2", s.max2); num("home2", s.home2); num("maxrate", s.maxrate); num("accel", s.accel);
  integer("rev1", s.rev1); integer("rev2", s.rev2); integer("step1", s.step1); integer("dir1", s.dir1); integer("en1", s.en1);
  integer("step2", s.step2); integer("dir2", s.dir2); integer("en2", s.en2); integer("enlow", s.enlow); integer("idleoff", s.idleoff); integer("hold", s.hold);
  integer("enuse", s.enuse); integer("stepinv", s.stepinv); integer("pulse", s.pulse); integer("dirwait", s.dirwait); integer("wakewait", s.wakewait);
  integer("sda", s.sda); integer("scl", s.scl);
  text("name", s.name); text("mount", s.mount); text("code", s.code);
}

// Settings are kept as one record, so a power cut can never leave half of them saved.
void Esp32Board::saveSettings() {
  std::string out;
  char b[48];
  eachSetting([&](const char* k, double& v) { snprintf(b, sizeof b, "%s=%.12g ", k, v); out += b; },
              [&](const char* k, int& v) { snprintf(b, sizeof b, "%s=%d ", k, v); out += b; },
              [&](const char* k, std::string& v) {
                out += std::string(k) + "=";
                for (unsigned char c : v) { snprintf(b, sizeof b, "%%%02x", c); out += b; }
                out += " ";
              });
  nvs.putBytes("settings", out.data(), out.size());
}

// Before version 1.0 everything was saved under another name. The old copy stays, for going back to older firmware.
static const char* kOldArea = "astra";
static void moveOldSettings() {
  Preferences old;
  if (nvs.isKey("settings") || !old.begin(kOldArea, true)) return;
  for (const char* key : {"model", "settings"}) {  // the settings last, because they mark the move as complete
    if (!old.isKey(key)) continue;
    std::string data(old.getBytesLength(key), ' ');
    old.getBytes(key, &data[0], data.size());
    nvs.putBytes(key, data.data(), data.size());
  }
  old.end();
}

static void loadSettings() {
  nvs.begin("ecliptic");
  moveOldSettings();
  if (nvs.isKey("settings")) {
    std::string in(nvs.getBytesLength("settings"), ' ');
    nvs.getBytes("settings", &in[0], in.size());
    double d;
    eachSetting([&](const char* k, double& v) { argNumber(in, k, v); },
                [&](const char* k, int& v) { if (argNumber(in, k, d)) v = (int)d; },
                [&](const char* k, std::string& v) { argText(in, k, v); });
  }
  if (settings.code.size() < 8) {
    // Every mount gets its own Bluetooth code on first start. The app reads it over USB.
    static const char chars[] = "abcdefghjkmnpqrstuvwxyz23456789";
    settings.code.clear();
    bootloader_random_enable();  // real randomness while the radio is still off
    for (int i = 0; i < 10; i++) settings.code += chars[esp_random() % (sizeof chars - 1)];
    bootloader_random_disable();
    board.saveSettings();
  }
  if (nvs.isKey("model") && nvs.getBytesLength("model") == sizeof core.model) nvs.getBytes("model", &core.model, sizeof core.model);
}

// ---------------------------------------------------------------- control loop
static void controlTask(void*) {
  const double dt = 0.01;
  uint32_t seen = ticks;
  TickType_t wake = xTaskGetTickCount();
  for (;;) {
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(10));
    if (ticks == seen) {  // the step timer has stalled, which would freeze the motors without a word
      timerStop(stepTimer);
      armStepTimer();
      timerRestarts++;
    }
    seen = ticks;
    xSemaphoreTake(coreLock, portMAX_DELAY);
    double p[2], up = board.uptime();
    board.axisPosition(p);
    if (up >= motorsReadyAt) core.update(dt, board.unixTime(), up, p);
    for (int i = 0; i < 2; i++) {
      double v = core.velocity(i);
      double inc = fabs(v) * core.cfg.axis[i].stepsPerDeg * (4294967296.0 / kTickHz);
      portENTER_CRITICAL(&stepMux);
      axes[i].inc = inc > 2147483647.0 ? 2147483647u : (uint32_t)inc;
      if (v != 0) axes[i].wantForward = v > 0;
      portEXIT_CRITICAL(&stepMux);
    }
    protocol.watchLink();
    protocol.restMotors();
    xSemaphoreGive(coreLock);
  }
}

// ---------------------------------------------------------------- links
struct Link {
  Stream* io = nullptr;
  String line;
  Access who;
  size_t window = 0;  // most update bytes the app may have on the way at once
};
static Link usb, ble;

static void reply(Link& l, const std::string& s) { l.io->print((s + "\n").c_str()); }

// Bluetooth LE as a plain stream. The Bluetooth task fills rx, loop() empties it and sends the answers.
static const size_t kBleWindow = 12288;
class BleStream : public Stream, public BLEServerCallbacks, public BLECharacteristicCallbacks {
 public:
  void begin(const char* name) {
    rx_ = xStreamBufferCreate(kBleWindow + 4096, 1);
    BLEDevice::init(name);
    BLEDevice::setMTU(517);
    BLEDevice::setPower(ESP_PWR_LVL_P9);
    server_ = BLEDevice::createServer();
    server_->setCallbacks(this);
    server_->advertiseOnDisconnect(true);
    BLEService* s = server_->createService(ECLIPTIC_SERVICE);
    tx_ = s->createCharacteristic(ECLIPTIC_TX, BLECharacteristic::PROPERTY_NOTIFY);
#ifdef CONFIG_BLUEDROID_ENABLED
    tx_->addDescriptor(new BLE2902());  // lets the computer subscribe to answers. NimBLE, on the S3, adds it by itself.
#endif
    tx_->setCallbacks(this);
    BLECharacteristic* in = s->createCharacteristic(ECLIPTIC_RX, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
    in->setCallbacks(this);
    s->start();
    BLEAdvertising* a = BLEDevice::getAdvertising();
    a->addServiceUUID(ECLIPTIC_SERVICE);
    a->setScanResponse(true);  // the name does not fit beside the service id
    a->setMinInterval(160);    // 100 to 150 ms between calls, in units of 0.625 ms, to save power while nobody is connected
    a->setMaxInterval(240);
    BLEDevice::startAdvertising();
  }
  uint32_t session() const { return session_; }  // changes whenever a computer connects or leaves
  bool connected() const { return up_; }
  int mtu() { return max((int)server_->getPeerMTU(conn_), 23); }
  void drop() { if (up_) server_->disconnect(conn_); }

  int available() override { return xStreamBufferBytesAvailable(rx_); }
  int read() override { uint8_t c; return xStreamBufferReceive(rx_, &c, 1, 0) ? c : -1; }
  int peek() override { return -1; }
  size_t readBytes(char* b, size_t n) override { return xStreamBufferReceive(rx_, b, n, 0); }
  size_t write(uint8_t c) override { return write(&c, 1); }
  size_t write(const uint8_t* b, size_t n) override {
    uint32_t s = session_, start = millis();
    for (size_t at = 0; at < n;) {
      size_t k = min(n - at, (size_t)min(mtu() - 3, 512));
      tx_->setValue(b + at, k);
      sent_ = false;
      tx_->notify();
      if (sent_) { at += k; continue; }
      if (s != session_ || !up_ || millis() - start > 3000) return at;  // gone, or not listening
      delay(5);  // the radio is busy
    }
    return n;
  }

  // Time between radio slots, in units of 1.25 ms. The computer's radio is shared with its mouse and keyboard,
  // so the slots are 45 to 60 ms apart, and 7.5 to 15 ms only while an update is coming in.
  void hurry(bool on) {
    if (!up_) return;
#ifdef CONFIG_BLUEDROID_ENABLED
    server_->requestConnParams(peer_, on ? 6 : 36, on ? 12 : 48, 0, 400);
#else
    server_->requestConnParams(conn_, on ? 6 : 36, on ? 12 : 48, 0, 400);
#endif
  }
  // The two chips use different Bluetooth stacks.
#ifdef CONFIG_BLUEDROID_ENABLED
  void onConnect(BLEServer*, esp_ble_gatts_cb_param_t* p) override {
    memcpy(peer_, p->connect.remote_bda, sizeof peer_);
    joined(p->connect.conn_id);
  }
#else
  void onConnect(BLEServer*, ble_gap_conn_desc* d) override {
    joined(d->conn_handle);
  }
#endif
  void onDisconnect(BLEServer*) override { up_ = false; session_ = session_ + 1; }
  void onWrite(BLECharacteristic* c) override { xStreamBufferSend(rx_, c->getData(), c->getLength(), 0); }
  void onStatus(BLECharacteristic*, Status s, uint32_t) override { sent_ = s == SUCCESS_NOTIFY; }

 private:
  void joined(uint16_t conn) { conn_ = conn; up_ = true; session_ = session_ + 1; hurry(false); }
  StreamBufferHandle_t rx_ = nullptr;
  BLEServer* server_ = nullptr;
  BLECharacteristic* tx_ = nullptr;
  volatile bool up_ = false, sent_ = false;
  volatile uint32_t session_ = 0;
  volatile uint16_t conn_ = 0;
#ifdef CONFIG_BLUEDROID_ENABLED
  esp_bd_addr_t peer_ = {};
#endif
};
static BleStream radio;

// Firmware update: "<id> ota size=N md5=HEX", then after the ok reply the raw image bytes.
// The app keeps at most "window" bytes unconfirmed. {"otaBytes":N} confirms what has been written.
static void receiveUpdate(Link& l, long id, const std::string& args) {
  double size = 0;
  std::string md5;
  String head = "{\"id\":" + String(id) + ",\"ok\":";
  auto fail = [&](const char* e) { reply(l, (head + "false,\"error\":\"" + e + "\"}").c_str()); };
  if (!argNumber(args, "size", size) || size < 100000 || size > 4000000 || !argText(args, "md5", md5) || md5.size() != 32)
    return fail("bad update request");
  xSemaphoreTake(coreLock, portMAX_DELAY);
  bool busy = core.moving() && core.state() != MountState::Track;
  if (!busy) core.emergencyStop();
  xSemaphoreGive(coreLock);
  if (busy) return fail("stop the mount first");
  delay(50);
  if (!Update.begin((size_t)size, U_FLASH)) return fail("the image does not fit");
  Update.setMD5(md5.c_str());
  reply(l, (head + "true,\"window\":" + String(l.window) + "}").c_str());

  static uint8_t buf[4096];
  size_t got = 0, total = (size_t)size, shown = 0;
  uint32_t last = millis(), session = radio.session();
  while (got < total) {
    if (&l == &ble && session != radio.session()) { Update.abort(); return; }
    size_t n = l.io->available();
    if (!n) {
      if (millis() - last > 10000) { Update.abort(); return fail("the transfer stalled"); }
      delay(2);
      continue;
    }
    n = l.io->readBytes((char*)buf, min(n, min(sizeof buf, total - got)));
    if (Update.write(buf, n) != n) { Update.abort(); return fail("writing to flash failed"); }
    got += n;
    last = millis();
    if (got - shown >= l.window / 3) { shown = got; reply(l, ("{\"otaBytes\":" + String(got) + "}").c_str()); }
  }
  if (!Update.end()) return fail("the image is damaged or not for this board");
  reply(l, (head + "true,\"done\":true}").c_str());
  board.reboot();
}

static void service(Link& l) {
  while (l.io && l.io->available()) {
    char c = l.io->read();
    if (c == '\r') continue;
    if (c != '\n') {
      if (l.line.length() < 1000) l.line += c;
      continue;
    }
    String line = l.line;
    l.line = "";
    if (!line.length()) continue;
    int sp = line.indexOf(' ');
    if (l.who.open && sp > 0 && line.startsWith("ota ", sp + 1)) {
      if (&l == &ble) radio.hurry(true);
      receiveUpdate(l, line.toInt(), line.substring(sp + 5).c_str());
      if (&l == &ble) radio.hurry(false);
      continue;
    }
    xSemaphoreTake(coreLock, portMAX_DELAY);
    std::string out = protocol.handle(line.c_str(), l.who);
    xSemaphoreGive(coreLock);
    reply(l, out);
  }
}

#ifndef ECLIPTIC_NO_RADIO
static void serviceBle() {
  static uint32_t seen = 0, since = 0;
  if (seen != radio.session()) {  // someone connected or left: start clean and locked
    seen = radio.session();
    since = millis();
    while (radio.available()) radio.read();
    ble.line = "";
    ble.who = Access();
  }
  if (!radio.connected()) return;
  ble.who.mtu = radio.mtu();
  service(ble);
  if (!ble.who.open && millis() - since > 180000) { since = millis(); radio.drop(); }  // do not let a stranger keep the only seat
}
#endif

// ---------------------------------------------------------------- start-up
static void pinMask(int pin, uint32_t m[2]) {
  m[0] = pin < 32 ? 1u << pin : 0;
  m[1] = pin >= 32 ? 1u << (pin - 32) : 0;
}

void setup() {
  loadSettings();
  wired = settings;
  auto inTicks = [](int us) { return (uint8_t)max(1, (int)(us * (uint64_t)kTickHz / 1000000)); };
  pulseTicks = inTicks(settings.pulse);
  dirTicks = inTicks(settings.dirwait);
  stepIdle = settings.stepinv != 0;
  motorsEnabled = !settings.enuse;
  int off = settings.enlow ? HIGH : LOW;
  for (int p : {settings.en1, settings.en2}) {
    if (!settings.enuse) break;
    gpio_set_level((gpio_num_t)p, off);  // set the level first so the drivers never see a stray enable
    pinMode(p, OUTPUT);
    digitalWrite(p, off);
  }
  const int step[2] = {settings.step1, settings.step2}, dir[2] = {settings.dir1, settings.dir2};
  for (int i = 0; i < 2; i++) {
    gpio_set_level((gpio_num_t)step[i], stepIdle);
    pinMode(step[i], OUTPUT);
    digitalWrite(step[i], stepIdle ? HIGH : LOW);
    pinMode(dir[i], OUTPUT);
    pinMask(step[i], axes[i].stepMask);
    pinMask(dir[i], axes[i].dirMask);
  }
  protocol.applyMotion();
  for (int i = 0; i < 2; i++) {
    axes[i].invert = core.cfg.axis[i].reverse;
    digitalWrite(dir[i], axes[i].forward != axes[i].invert ? HIGH : LOW);
  }
  double home[2] = {settings.home1, settings.home2};
  board.setAxisPosition(home);
  core.setPosition(home);

  Serial.setRxBufferSize(4096);
  Serial.begin(115200);
  usb.io = &Serial;
  usb.who.usb = usb.who.open = true;
  usb.window = 3072;

  board.findSensors();

  coreLock = xSemaphoreCreateMutex();
  stepTimer = timerBegin(1000000);
  timerAttachInterrupt(stepTimer, onStepTick);
  timerStop(stepTimer);
  armStepTimer();
  xTaskCreatePinnedToCore(controlTask, "control", 8192, nullptr, 10, nullptr, 1);
#ifndef ECLIPTIC_NO_RADIO
  ble.io = &radio;
  ble.window = kBleWindow;
  radio.begin(("Hadley-" + board.deviceId()).c_str());
#endif
}

void loop() {
  service(usb);
#ifndef ECLIPTIC_NO_RADIO
  serviceBle();
  protocol.linkUp = radio.connected() && ble.who.open;
#endif
  sensorSet.tick(millis(), !core.moving());
  if (rebootAt && (int32_t)(millis() - rebootAt) >= 0) ESP.restart();
  delay(2);
}
