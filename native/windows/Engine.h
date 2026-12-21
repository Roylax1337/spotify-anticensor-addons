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
};

enum class Status { idle, loading, searching, ready, live, unavailable, ended, error, noSession, noSamples, silent, captureError, deviceError, decodeError, handoffError };
using Poll = std::function<bool(Command&, Status)>;
void render(StereoStream& stream, Command command, const Poll& poll);
