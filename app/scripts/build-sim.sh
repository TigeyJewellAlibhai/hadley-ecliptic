#!/bin/sh
# Rebuilds the demo mount after a firmware change. Needs Zig (pip install ziglang).
cd "$(dirname "$0")/../../firmware" || exit 1
${ZIG:-python3 -m ziglang} c++ -target wasm32-wasi -mexec-model=reactor -std=c++17 -Os -fno-exceptions -Wl,--strip-all \
  sim/sim.cpp src/mount_core.cpp src/protocol.cpp src/sensors.cpp -o ../app/sim/mount.wasm
