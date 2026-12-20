#include "StereoStream.h"
#include <stdexcept>
#include <utility>

StereoStream::StereoStream(std::vector<int16_t> stereo, unsigned rate)
    : pcm(std::move(stereo)) {
    if ((rate != 44100 && rate != 48000) || pcm.size() % 2 || pcm.size() < 128)
        throw std::invalid_argument("Expected 44.1/48 kHz stereo S16 PCM");
    sync.rate = rate;
    sync.length = static_cast<int64_t>(pcm.size() / 2);
    marks.resize(sync.length / EACStride);
    EACIndex(pcm.data(), sync.length, marks.data());
    reset(0);
}

void StereoStream::reset(int64_t frame) noexcept {
    const auto rate = sync.rate;
    sync = {};
    sync.rate = rate;
    sync.length = static_cast<int64_t>(pcm.size() / 2);
    sync.pcm = pcm.data();
    sync.marks = marks.data();
    sync.cursor = frame >= 0 && frame < sync.length ? frame : -1;
}

bool StereoStream::process(float* audio, unsigned frames) noexcept {
    if (!audio || frames < 64 || frames > maxFrames) {
        reset(-1);
        return false;
    }
    for (unsigned i = 0; i < frames; ++i) {
        left[i] = audio[2*i];
        right[i] = audio[2*i+1];
    }
    if (!EACReplace(&sync, left, right, frames)) return false;
    for (unsigned i = 0; i < frames; ++i) {
        audio[2*i] = left[i];
        audio[2*i+1] = right[i];
    }
    return true;
}

bool StereoStream::advanceLocked(int64_t frames) noexcept {
    if (sync.hits!=4 || frames<0 || frames>=sync.length-sync.cursor) return false;
    sync.cursor+=frames;
    return true;
}
