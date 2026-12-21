#undef NDEBUG
#include "StereoStream.h"
#include <cassert>
#include <cmath>
#include <stdexcept>

static void check(unsigned rate) {
    constexpr unsigned n = 480;
    std::vector<int16_t> pcm(rate * 2);
    unsigned seed = 41;
    for (auto& sample : pcm) {
        seed = 1664525u * seed + 1013904223u;
        sample = static_cast<int16_t>(seed >> 16);
    }
    StereoStream stream(pcm, rate);
    std::vector<float> audio(2*n);
    const auto silence = audio;
    assert(!stream.process(audio.data(), n) && audio == silence);
    stream.reset(0);
    assert(!stream.advanceLocked(300));
    // The replacement starts 317 frames earlier than the player estimate.
    unsigned start = 317;
    for (int block = 0; block < 4; ++block, start += n) {
        for (unsigned i = 0; i < audio.size(); ++i)
            audio[i] = pcm[2*start+i] / 65536.f;
        const auto original = audio;
        assert(stream.process(audio.data(), n) == (block == 3));
        if (block < 3) assert(audio == original);
    }
    assert(stream.position() == start);
    // The muted acknowledgement arrives 30 ms later on the same timeline.
    const auto handoff = rate * 30 / 1000;
    assert(stream.advanceLocked(handoff));
    start += handoff;
    assert(stream.position() == start);
    // A censored section differs after lock. Verify both channels and gain.
    audio = silence;
    assert(stream.process(audio.data(), n));
    for (unsigned i = 0; i < audio.size(); ++i)
        assert(std::fabs(audio[i] - pcm[2*start+i] / 65536.f) < 1e-5f);
    assert(!stream.process(nullptr, 0));
    audio = silence;
    assert(!stream.process(audio.data(), n) && audio == silence);
    stream.reset(rate / 2);
    assert(!stream.process(audio.data(), n) && audio == silence);
    assert(!stream.process(audio.data(), StereoStream::maxFrames + 1));

    // A soft Windows volume is below the short verifier's gain threshold.
    stream.reset(0);
    const int delta=16133;
    for (int k=0;k<24;++k) {
        for (unsigned i=0;i<2*n;++i)
            audio[i]=pcm[2*(delta+k*n)+i]/32768.f*.008f;
        assert(stream.matchCapture(audio.data(),n)==(k==23));
    }
    assert(stream.position()==delta+24*n);
    audio=silence;
    assert(stream.process(audio.data(),n));
    assert(std::fabs(audio[0]-pcm[2*(delta+24*n)]/32768.f*.008f)<1e-5f);

    // The device still had a buffer queued at pause. The first matching
    // stereo buffer after resume is attenuated by Spotify's fade-in.
    auto input=[&](unsigned at,float gain) {
        for (unsigned i=0;i<2*n;++i) audio[i]=pcm[2*at+i]/32768.f*gain;
    };
    stream.reset(0,{},true);
    input(317,.5f);
    assert(stream.matchCapture(audio.data(),n));
    assert(stream.renderLocked(audio.data(),n)==n);
    const auto resume=stream.bookmark(n);
    assert(resume.frame==317+n);
    stream.reset(resume.frame,resume,true);
    audio=silence;
    assert(!stream.matchCapture(audio.data(),n));
    assert(!stream.renderLocked(audio.data(),n));
    stream.reset(resume.frame,resume,true);
    input(resume.frame,.125f);
    assert(stream.matchCapture(audio.data(),n));
    assert(std::fabs(stream.bookmark().gain-.5f)<1e-5f);
    assert(stream.advanceLocked(stream.length()-stream.position()-23));
    assert(stream.renderLocked(audio.data(),n)==23);
    assert(!stream.renderLocked(audio.data(),n));

    // A cached opening may have padding longer than a local search band.
    std::fill_n(pcm.begin(),2*2400,0);
    pcm[2*2200]=2;
    StereoStream padded(pcm,rate);
    padded.reset(0,{},true);
    input(2400,.6f);
    assert(padded.matchCapture(audio.data(),n));
    assert(padded.position()==2400+n);

}

int main() {
    check(44100);
    check(48000);
    try {
        StereoStream invalid(std::vector<int16_t>(480), 96000);
        assert(false);
    } catch (const std::invalid_argument&) {}
}
