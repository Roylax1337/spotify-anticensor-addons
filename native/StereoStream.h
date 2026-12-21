#pragma once
#include "EACSync.h"
#include <vector>

// Single audio thread. Construct and index the replacement off the render path.
class StereoStream {
public:
    static constexpr unsigned maxFrames = 8192;
    StereoStream(std::vector<int16_t> stereo, unsigned rate);
    StereoStream(const StereoStream&) = delete;
    StereoStream& operator=(const StereoStream&) = delete;

    // Reset on seek, pause, discontinuity or when returning from bypass.
    void reset(int64_t frame, EACResume resume = {}, bool warm = false, bool transients = false) noexcept;
    // A saved position is a search hint, never permission to output samples.
    EACResume bookmark(unsigned queued = 0) const noexcept;
    int64_t length() const noexcept { return static_cast<int64_t>(pcm.size()/2); }
    unsigned renderLocked(float* output, unsigned frames) noexcept;
    // Interleaved float stereo at the constructor rate. On false, leave the
    // input untouched. The host supplies a fresh position after invalid input.
    bool process(float* audio, unsigned frames) noexcept;
    // Capture thread only. In addition to EACSync's short probes, compare
    // longer windows to tolerate quiet mixes and codec/resampler differences.
    bool matchCapture(float* audio, unsigned frames) noexcept;
    // Compensate only for handoff latency after a positive signal match.
    bool advanceLocked(int64_t frames) noexcept;
    int64_t position() const noexcept { return sync.cursor; }

private:
    const std::vector<int16_t> pcm;
    std::vector<uint32_t> marks;
    EACSync sync{};
    static constexpr int stride = 48, blocks = 240, window = stride*blocks;
    std::vector<float> envelope, history;
    unsigned filled = 0, leading = 0, quiet = 0;
    bool matchWindow() noexcept;
    float left[maxFrames], right[maxFrames];
};
