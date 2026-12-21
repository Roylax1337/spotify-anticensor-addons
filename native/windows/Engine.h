#pragma once
#include "tracks.h"
#include <cstdint>
#include <functional>

// A command belongs to one track and continuous playback interval. Only the
// renderer may advance the source cursor. The bridge never transports audio.
struct Command {
    uint64_t serial = 0;
    uint64_t epoch = 0;
    uint64_t received = 0;
    std::string source, next;
    unsigned positionMs = 0;
    bool muted = false;
    float level = 1;
    // One random-access playback generation survives pause/seek only.
    uint64_t session = 0;
    float reference = 0;
    bool warm = false, transientPair = false, diskCache = false;
};

enum class Status { idle, loading, searching, ready, live, unavailable, ended, error, noSession, noSamples, silent, captureError, deviceError, decodeError, handoffError, outputChanged };
using Poll = std::function<bool(Command&, Status)>;
// Single playback worker owns this. No samples, disk state or Spotify IDs.
struct ResumeState {
    uint64_t session = 0;
    std::string source;
    std::wstring endpoint;
    float reference = 0;
    EACResume point{};
};
void render(StereoStream& stream, Command command, const Poll& poll, ResumeState& saved);
