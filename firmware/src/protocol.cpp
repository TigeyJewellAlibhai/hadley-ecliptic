#include "protocol.h"

#include "sha256.h"

#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <cstring>

static std::string fmt(const char* f, ...) {
  char buf[640];
  va_list ap;
  va_start(ap, f);
  vsnprintf(buf, sizeof buf, f, ap);
  va_end(ap);
  return buf;
}

std::string jsonText(const std::string& s) {
  std::string o = "\"";
  for (unsigned char c : s) {
    if (c == '"' || c == '\\') { o += '\\'; o += (char)c; }
    else if (c < 32) o += fmt("\\u%04x", c);
    else o += (char)c;
  }
  return o + "\"";
}

static int hexDigit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  c |= 32;
  return c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
}

bool argText(const std::string& args, const char* key, std::string& out) {
  size_t n = strlen(key), i = 0;
  while (i < args.size()) {
    size_t end = args.find(' ', i);
    if (end == std::string::npos) end = args.size();
    if (end - i > n && args.compare(i, n, key) == 0 && args[i + n] == '=') {
      out.clear();
      for (size_t k = i + n + 1; k < end; k++) {
        int hi, lo;
        if (args[k] == '%' && k + 2 < end && (hi = hexDigit(args[k + 1])) >= 0 && (lo = hexDigit(args[k + 2])) >= 0) {
          out += (char)(hi * 16 + lo);
          k += 2;
        } else {
          out += args[k];
        }
      }
      return true;
    }
    i = end + 1;
  }
  return false;
}

bool argNumber(const std::string& args, const char* key, double& out) {
  std::string t;
  if (!argText(args, key, t) || t.empty()) return false;
  char* end;
  double v = strtod(t.c_str(), &end);
  if (*end || !std::isfinite(v)) return false;
  out = v;
  return true;
}

void Protocol::applyMotion() {
  core_.cfg.axis[0] = {set_.steps1, set_.rev1 != 0, set_.min1, set_.max1, set_.home1};
  core_.cfg.axis[1] = {set_.steps2, set_.rev2 != 0, set_.min2, set_.max2, set_.home2};
  core_.cfg.maxRate = set_.maxrate;
  core_.cfg.accel = set_.accel;
}

// Seconds without a connection before the mount stops. Tracking is slow, so it waits long enough for the app to
// reconnect. A goto is fast and nobody can stop it by hand, so it waits only for a hiccup. Hand moves stop by themselves.
static const double kTrackGrace = 30, kGotoGrace = 5;
void Protocol::watchLink() {
  double up = board_.uptime();
  if (linkUp || set_.hold) heardAt_ = up;
  MountState s = core_.state();
  if (s != MountState::Goto && s != MountState::Track) follow_ = 0;
  if (follow_ > 0 && up - followedAt_ > follow_) core_.stop(StopReason::LinkLost);  // also with "carries on" chosen
  if (s == MountState::Idle || s == MountState::Jog) return;
  if (up - heardAt_ > (s == MountState::Track ? kTrackGrace : kGotoGrace)) core_.stop(StopReason::LinkLost);
}

// The gearbox cannot be turned from the outside, so the position still counts afterwards.
void Protocol::restMotors() {
  double up = board_.uptime();
  if (core_.moving() || core_.state() != MountState::Idle || !board_.motorsOn()) stillSince_ = up;
  else if (set_.enuse && set_.idleoff > 0 && up - stillSince_ > set_.idleoff * 60.0) board_.setMotors(false);
}

std::string Protocol::hello(Access& who) {
  std::string lock = who.open ? "true" : "false";
  if (!who.open) {
    if (who.nonce.empty()) for (int i = 0; i < 4; i++) who.nonce += fmt("%08x", (unsigned)board_.random());
    lock += ",\"nonce\":\"" + who.nonce + "\"";
  }
  return "\"device\":\"hadley-ecliptic\",\"board\":\"" ECLIPTIC_BOARD "\",\"fw\":\"" ECLIPTIC_VERSION "\"," + fmt("\"proto\":%d,", ECLIPTIC_PROTOCOL) +
         "\"hwid\":" + jsonText(board_.deviceId()) + ",\"name\":" + jsonText(set_.name) +
         fmt(",\"mtu\":%d,\"open\":", who.mtu) + lock;
}

std::string Protocol::status() {
  static const char* states[] = {"idle", "jog", "slewing", "slewing", "tracking"};
  static const char* reasons[] = {"", "stopped", "limit", "link lost"};
  double p[2], ra = 0, dec = 0, now = board_.unixTime();
  long steps[2];
  board_.axisPosition(p);
  board_.axisSteps(steps);
  bool sky = core_.timeKnown && core_.model.quality > 0;
  if (sky) core_.axesToSky(p[0], p[1], now, ra, dec);
  std::string s = fmt("\"state\":\"%s\",\"reason\":\"%s\",\"moving\":%s,\"motors\":%s,\"a1\":%.5f,\"a2\":%.5f,"
                      "\"v1\":%.5f,\"v2\":%.5f,\"steps1\":%ld,\"steps2\":%ld,",
                      states[(int)core_.state()], reasons[(int)core_.stopReason()], core_.moving() ? "true" : "false",
                      board_.motorsOn() ? "true" : "false", p[0], p[1], core_.velocity(0), core_.velocity(1), steps[0], steps[1]);
  s += fmt("\"time\":%.3f,\"timeKnown\":%s,\"model\":%d,\"posKnown\":%s,\"uptime\":%.0f,\"timerFaults\":%u", core_.timeKnown ? now : 0.0,
           core_.timeKnown ? "true" : "false", core_.model.quality, positionKnown ? "true" : "false", board_.uptime(),
           (unsigned)board_.timerFaults());
  if (sky) s += fmt(",\"ra\":%.6f,\"dec\":%.6f", ra, dec);
  return s;
}

static const int kUsable[] = {ECLIPTIC_USABLE};

std::string Protocol::config(const Access& who) {
  const Settings& c = set_;
  std::string s = "\"config\":{\"name\":" + jsonText(c.name) + ",\"mount\":" + jsonText(c.mount);
  s += fmt(",\"steps1\":%.10g,\"steps2\":%.10g,\"rev1\":%d,\"rev2\":%d,\"min1\":%g,\"max1\":%g,\"home1\":%g,"
           "\"min2\":%g,\"max2\":%g,\"home2\":%g,\"maxrate\":%g,\"accel\":%g",
           c.steps1, c.steps2, c.rev1, c.rev2, c.min1, c.max1, c.home1, c.min2, c.max2, c.home2, c.maxrate, c.accel);
  s += fmt(",\"step1\":%d,\"dir1\":%d,\"en1\":%d,\"step2\":%d,\"dir2\":%d,\"en2\":%d,\"enlow\":%d,\"idleoff\":%d,\"hold\":%d", c.step1,
           c.dir1, c.en1, c.step2, c.dir2, c.en2, c.enlow, c.idleoff, c.hold);
  s += fmt(",\"enuse\":%d,\"stepinv\":%d,\"pulse\":%d,\"dirwait\":%d,\"wakewait\":%d", c.enuse, c.stepinv, c.pulse, c.dirwait, c.wakewait);
  s += fmt(",\"sda\":%d,\"scl\":%d", c.sda, c.scl);
  if (who.usb) s += ",\"code\":" + jsonText(c.code);  // only a cable shows the code
  s += "},\"pins\":[";
  for (int p : kUsable) s += fmt("%d,", p);
  s.back() = ']';
  s += ",\"modelData\":{\"r\":[";
  for (int i = 0; i < 9; i++) s += fmt(i ? ",%.10f" : "%.10f", core_.model.r[i]);
  s += fmt("],\"z\":%.6f,\"q\":%d}", core_.model.zero2, core_.model.quality);
  return s;
}

static bool usablePin(int p) {
  for (int v : kUsable) if (v == p) return true;
  return false;
}

const char* Protocol::applySettings(const std::string& args, bool& needReboot) {
  Settings n = set_;
  struct Num { const char* key; double* v; double lo, hi; } nums[] = {
      {"steps1", &n.steps1, 10, 1e6}, {"steps2", &n.steps2, 10, 1e6}, {"min1", &n.min1, -360, 360},
      {"max1", &n.max1, -360, 360},   {"home1", &n.home1, -360, 360}, {"min2", &n.min2, -360, 360},
      {"max2", &n.max2, -360, 360},   {"home2", &n.home2, -360, 360}, {"maxrate", &n.maxrate, 0.05, 10},
      {"accel", &n.accel, 0.05, 20}};
  struct Int { const char* key; int* v; int lo, hi; bool pin; } ints[] = {
      {"rev1", &n.rev1, 0, 1, false},   {"rev2", &n.rev2, 0, 1, false}, {"enlow", &n.enlow, 0, 1, false},
      {"idleoff", &n.idleoff, 0, 600, false}, {"hold", &n.hold, 0, 1, false},
      {"enuse", &n.enuse, 0, 1, false}, {"stepinv", &n.stepinv, 0, 1, false}, {"pulse", &n.pulse, 25, 200, false},
      {"dirwait", &n.dirwait, 25, 1000, false}, {"wakewait", &n.wakewait, 0, 2000, false},
      {"sda", &n.sda, 0, 48, true}, {"scl", &n.scl, 0, 48, true}, {"step1", &n.step1, 0, 48, true}, {"dir1", &n.dir1, 0, 48, true},
      {"en1", &n.en1, 0, 48, true},     {"step2", &n.step2, 0, 48, true}, {"dir2", &n.dir2, 0, 48, true},
      {"en2", &n.en2, 0, 48, true}};
  std::string t;
  for (auto& k : nums)
    if (argText(args, k.key, t) && (!argNumber(args, k.key, *k.v) || *k.v < k.lo || *k.v > k.hi)) return "a number is out of range";
  for (auto& k : ints) {
    double v;
    if (!argText(args, k.key, t)) continue;
    if (!argNumber(args, k.key, v) || v != floor(v) || v < k.lo || v > k.hi) return "a number is out of range";
    if (k.pin && !usablePin((int)v)) return "that pin cannot be used here";
    *k.v = (int)v;
  }
  if (argText(args, "name", t)) { if (t.empty() || t.size() > 24) return "name must be 1 to 24 characters"; n.name = t; }
  if (argText(args, "mount", t)) { if (t != "gem" && t != "fork" && t != "altaz") return "unknown mount type"; n.mount = t; }
  if (argText(args, "code", t)) { if (t.size() < 8 || t.size() > 32) return "the Bluetooth code must be 8 to 32 characters"; n.code = t; }

  struct Use { int pin; bool used; } pins[] = {{n.step1, true}, {n.dir1, true}, {n.en1, n.enuse != 0}, {n.step2, true}, {n.dir2, true},
                                               {n.en2, n.enuse != 0}};
  for (int i = 0; i < 6; i++)
    for (int j = 0; j < i; j++)
      if (pins[i].used && pins[j].used && pins[i].pin == pins[j].pin && !(i == 5 && j == 2)) return "two signals use the same pin";  // enable may be shared
  // A mount set up before sensors were looked for may have motors on their pins. It has to stay adjustable.
  if ((argText(args, "sda", t) || argText(args, "scl", t)) && !n.sensorPinsFree()) return "two signals use the same pin";
  if (n.pulse % 25 || n.dirwait % 25) return "pulse length and direction wait go in steps of 25 microseconds";
  if (n.min1 >= n.max1 || n.min2 >= n.max2) return "a minimum angle must be below its maximum";
  if (n.home1 < n.min1 || n.home1 > n.max1 || n.home2 < n.min2 || n.home2 > n.max2) return "start position is outside the limits";
  // The step timer tops out at 20000 steps per second, and longer pulses leave room for fewer.
  if (n.maxrate * fmax(n.steps1, n.steps2) > 18000 / (n.pulse / 25)) return "top speed is too high for this many steps per degree and this pulse length";

  bool motion = n.steps1 != set_.steps1 || n.steps2 != set_.steps2 || n.rev1 != set_.rev1 || n.rev2 != set_.rev2;
  if (motion && core_.moving()) return "stop the mount first";
  needReboot = n.step1 != set_.step1 || n.dir1 != set_.dir1 || n.en1 != set_.en1 || n.step2 != set_.step2 ||
               n.dir2 != set_.dir2 || n.en2 != set_.en2 || n.enlow != set_.enlow || n.enuse != set_.enuse || n.stepinv != set_.stepinv ||
               n.pulse != set_.pulse || n.dirwait != set_.dirwait || n.wakewait != set_.wakewait ||
               n.sda != set_.sda || n.scl != set_.scl;
  double p[2];
  board_.axisPosition(p);  // keep the angles the same when the gearing changes
  set_ = n;
  applyMotion();
  if (motion) board_.setAxisPosition(p);
  board_.saveSettings();
  return nullptr;
}

std::string Protocol::handle(const std::string& line, Access& who) {
  char* end;
  long id = strtol(line.c_str(), &end, 10);
  size_t at = end - line.c_str();
  if (at == 0 || at >= line.size() || line[at] != ' ') return "{\"id\":0,\"ok\":false,\"error\":\"bad request\"}";
  size_t sp = line.find(' ', ++at);
  std::string cmd = line.substr(at, sp == std::string::npos ? sp : sp - at);
  std::string args = sp == std::string::npos ? "" : line.substr(sp + 1);
  const char* err = nullptr;
  std::string body;
  double x = 0, y = 0, now = board_.unixTime();

  if (who.open) heardAt_ = board_.uptime();
  if (cmd == "hello") body = hello(who);
  else if (cmd == "auth") {
    std::string proof;
    if (!who.open) {
      if (who.nonce.empty() || !argText(args, "proof", proof) || proof != sha256Hex(who.nonce + ":" + set_.code)) err = "wrong Bluetooth code";
      else who.open = true;
      who.nonce.clear();  // one try per nonce
    }
  } else if (!who.open) err = "locked";
  else if (cmd == "status") body = status();
  else if (cmd == "get") body = config(who);
  else if (cmd == "set") {
    bool rb = false;
    err = applySettings(args, rb);
    if (!err) body = std::string("\"reboot\":") + (rb ? "true" : "false");
  } else if (cmd == "time") {
    if (!argNumber(args, "ms", x) || x < 1.5e12 || x > 5e12) err = "bad time";
    else { board_.setUnixTime(x / 1000.0); core_.timeKnown = true; }
  } else if (cmd == "goto") {
    SkyTarget t;
    if (!argNumber(args, "ra", t.raDeg) || !argNumber(args, "dec", t.decDeg) || fabs(t.decDeg) > 90) err = "bad target";
    else {
      argNumber(args, "dra", t.raRate);
      argNumber(args, "ddec", t.decRate);
      // ttl=seconds is for satellites: any speed, but the mount stops unless the next goto comes in time.
      // go=1 marks such a next goto. It never starts a movement, so one that crosses a STOP on its way does nothing.
      bool fast = argNumber(args, "ttl", x), next = argNumber(args, "go", y) && y != 0;
      double most = fast ? 1e5 : 5;
      if (fast && !(x >= 1 && x <= 10)) err = "bad value";
      else if (!(fabs(t.raRate) <= most) || !(fabs(t.decRate) <= most)) err = "bad target";
      else if (next && !(fast && follow_ > 0 && (core_.state() == MountState::Goto || core_.state() == MountState::Track))) err = "not following";
      t.epoch = now;
      if (!err) err = core_.gotoSky(t, now, next);
      if (!err) { board_.setMotors(true); follow_ = fast ? x : 0; followedAt_ = board_.uptime(); }
    }
  } else if (cmd == "axis") {
    if (!argNumber(args, "a1", x) || !argNumber(args, "a2", y)) err = "bad angle";
    else if (!(err = core_.gotoAxis(x, y))) board_.setMotors(true);
  } else if (cmd == "home") {
    if (!(err = core_.gotoAxis(set_.home1, set_.home2))) board_.setMotors(true);
  } else if (cmd == "jog") {
    if (!argNumber(args, "v1", x) || !argNumber(args, "v2", y)) err = "bad speed";
    else { if (x || y) board_.setMotors(true); err = core_.jog(x, y, board_.uptime()); }
  } else if (cmd == "track") {
    if (!argNumber(args, "on", x)) err = "bad value";
    else if (!x) core_.stop();
    else if (core_.moving() && core_.state() != MountState::Track) err = "stop the mount first";
    else if (!(err = core_.trackHere(now))) board_.setMotors(true);
  } else if (cmd == "stop") core_.stop();
  else if (cmd == "estop") core_.emergencyStop();
  else if (cmd == "setpos") {
    double p[2];
    std::string what;
    if (argText(args, "home", what)) { p[0] = set_.home1; p[1] = set_.home2; }
    else if (!argNumber(args, "a1", p[0]) || !argNumber(args, "a2", p[1]) || fabs(p[0]) > 720 || fabs(p[1]) > 720) err = "bad angle";
    if (!err && core_.moving() && core_.state() != MountState::Track) err = "stop the mount first";
    if (!err) {
      // A star sync happens while tracking: carry on from the corrected position.
      bool tracking = core_.state() == MountState::Track;
      board_.setAxisPosition(p);
      core_.setPosition(p);
      positionKnown = true;
      if (tracking) core_.trackHere(now);
    }
  } else if (cmd == "model") {
    PointingModel m;
    double q = 0;
    bool ok = argNumber(args, "z", m.zero2) && argNumber(args, "q", q) && q >= 0 && q <= 2 && fabs(m.zero2) <= 45;
    for (int i = 0; i < 9 && ok; i++) {
      char k[4];
      snprintf(k, sizeof k, "r%d", i);
      ok = argNumber(args, k, m.r[i]);
    }
    for (int i = 0; i < 3 && ok; i++)  // rows must be perpendicular unit vectors
      for (int j = 0; j <= i; j++) {
        double d = m.r[i * 3] * m.r[j * 3] + m.r[i * 3 + 1] * m.r[j * 3 + 1] + m.r[i * 3 + 2] * m.r[j * 3 + 2];
        if (fabs(d - (i == j ? 1 : 0)) > 1e-5) ok = false;
      }
    if (!ok) err = "bad model";
    else if (core_.moving() && core_.state() != MountState::Track) err = "stop the mount first";
    else {
      bool tracking = core_.state() == MountState::Track;
      m.quality = (int)q;
      core_.model = m;
      if (tracking && core_.trackHere(now)) core_.stop();
      board_.saveModel();
    }
  } else if (cmd == "motors") {
    if (!argNumber(args, "on", x)) err = "bad value";
    else if (!x && !set_.enuse) err = "the drivers have no enable wire, so switch off their power instead";
    else { if (!x) { core_.emergencyStop(); positionKnown = false; } board_.setMotors(x != 0); }
  } else if (cmd == "sense") {
    // Reads the tilt sensor and compass. start=N averages N readings; ask again without it for the result.
    // The motors rest meanwhile, because their current disturbs the compass. The gearbox holds the position.
    if (argNumber(args, "scan", x) && x) board_.findSensors();
    if (argNumber(args, "start", x)) {
      if (x < 1 || x > 500) err = "bad value";
      else if (!board_.sensors().any()) err = "no sensor found";
      else if (core_.moving() || core_.state() != MountState::Idle) err = "stop the mount first";
      else {
        if (!argNumber(args, "hold", y)) y = 0;
        board_.setMotors(y != 0);
        board_.sensors().start((int)x, (uint32_t)(int64_t)(board_.uptime() * 1000));
      }
    }
    // live=1 answers at once with the latest values, also while the mount moves. The motors rest whenever nothing needs them.
    bool live = !err && argNumber(args, "live", x) && x;
    if (live) {
      if (!core_.moving() && core_.state() == MountState::Idle && board_.motorsOn()) board_.setMotors(false);
      board_.sensors().live((uint32_t)(int64_t)(board_.uptime() * 1000));
    }
    if (!err) {
      double p[2];
      board_.axisPosition(p);
      body = (live ? board_.sensors().liveReport() : board_.sensors().report()) + fmt("%s,\"motors\":%s,\"a1\":%.5f,\"a2\":%.5f", set_.sensorPinsFree() ? "" : ",\"nopins\":true", board_.motorsOn() ? "true" : "false", p[0], p[1]);
    }
  } else if (cmd == "reboot") { core_.emergencyStop(); board_.reboot(); }
  else if (cmd == "factory") {
    if (!who.usb) err = "only available over USB";
    else { core_.emergencyStop(); board_.factoryReset(); }
  } else err = "unknown command";

  std::string out = fmt("{\"id\":%ld,\"ok\":%s", id, err ? "false" : "true");
  if (err) out += ",\"error\":" + jsonText(err);
  else if (!body.empty()) out += "," + body;
  return out + "}";
}
