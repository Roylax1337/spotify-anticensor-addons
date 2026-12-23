#!/bin/sh
# Cross-build a standalone x64 executable with Zig 0.14.1 from the repo root.
# The generated binary is committed by build-windows-native.yml.
# Build jobs install the exact Zig version through mlugg/setup-zig.
# This branch build is intentionally rerunnable.
# Build source snapshot: final retry and player-status update.
set -eu
mkdir -p .tmp/win64
zig cc -target x86_64-windows-gnu -std=c11 -O2 -c native/EACSync.c -o .tmp/win64/eac.obj
zig c++ -target x86_64-windows-gnu -std=c++17 -O2 -Wall -Wextra -Inative \
  native/windows/main.cpp native/windows/Engine.cpp native/windows/tracks.cpp \
  native/StereoStream.cpp .tmp/win64/eac.obj -lole32 -lmfplat -lmfreadwrite -lmfuuid \
  -luuid -lshlwapi -lwinhttp -lws2_32 -lmmdevapi -Wl,--subsystem,windows -s \
  -o .tmp/win64/AntiCensorSync.exe
