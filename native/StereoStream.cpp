#include "StereoStream.h"
#include <stdexcept>
#include <utility>
#include <algorithm>
#include <cmath>

StereoStream::StereoStream(std::vector<int16_t> stereo, unsigned rate)
    : pcm(std::move(stereo)) {
    if ((rate != 44100 && rate != 48000) || pcm.size() % 2 || pcm.size() < 128)
        throw std::invalid_argument("Expected 44.1/48 kHz stereo S16 PCM");
    sync.rate = rate;
    sync.length = static_cast<int64_t>(pcm.size() / 2);
    // Precompute both candidate starts on the decoder thread. Keep the
    // uncut PCM: a quiet intro may be music rather than codec padding.
    leading = EACLeadingSilence(pcm.data(),sync.length,rate);
    quiet = EACQuietIntro(pcm.data(),sync.length,rate);
    marks.resize(sync.length / EACStride);
    EACIndex(pcm.data(), sync.length, marks.data());
    history.resize(window*2);
    envelope.resize(sync.length/stride);
    for (size_t j=0; j<envelope.size(); ++j) {
        float sum=0;
        for (int i=0; i<stride*2; ++i) sum+=pcm[j*stride*2+i];
        envelope[j]=sum/32768.f;
    }
    reset(0);
}

void StereoStream::reset(int64_t frame, EACResume resume, bool warm, bool transients) noexcept {
    const auto rate = sync.rate;
    sync = {};
    filled = 0;
    sync.rate = rate;
    sync.length = static_cast<int64_t>(pcm.size() / 2);
    sync.warmStart = warm;
    sync.transients = transients;
    if (resume.frame>0 && resume.frame<sync.length && resume.gain>0 && resume.gain<=1)
        sync.resume=resume;
    sync.pcm = pcm.data();
    sync.marks = marks.data();
    sync.cursor = frame >= 0 && frame < sync.length ? frame : -1;
}

EACResume StereoStream::bookmark(unsigned queued) const noexcept {
    auto point=EACSaveResume(&sync);
    if (sync.hits==4 && point.frame>0)
        point.frame=std::max<int64_t>(1,point.frame-queued);
    return point;
}

// The WASAPI sink gets only a confirmed track. Drain the final partial
// packet instead of releasing Spotify up to a device buffer too early.
unsigned StereoStream::renderLocked(float* output, unsigned frames) noexcept {
    if (!output || !frames || frames>maxFrames || sync.hits!=4 || sync.cursor<0 ||
        sync.cursor>=sync.length) return 0;
    frames=static_cast<unsigned>(std::min<int64_t>(frames,sync.length-sync.cursor));
    if (frames<64) {
        for (unsigned i=0;i<frames*2;++i)
            output[i]=pcm[2*sync.cursor+i]*(sync.gain/32768.f);
        sync.cursor+=frames;
        return frames;
    }
    std::fill_n(output,frames*2,0.f);
    return process(output,frames)?frames:0;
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
    // With process loopback the new ID is known before we hear its head.
    // Retry a padded opening only in the first 250 ms, using the same
    // stereo verifier as an untrimmed warm start. Never play a prediction.
    const bool opening=sync.warmStart && !sync.hits && !sync.transients &&
        !sync.resume.frame && sync.cursor>=0 && sync.cursor<sync.rate/4 && frames>=256;
    bool replaced=false;
    if (opening) {
        for (unsigned skip : {leading,quiet}) {
            if (!skip || sync.cursor+skip+frames>sync.length) continue;
            EACSync trial=sync;
            trial.cursor+=skip;
            if (EACReplace(&trial,left,right,frames)) {
                sync=trial;
                replaced=true;
                break;
            }
            if (leading==quiet) break;
        }
    }
    if (!replaced && !EACReplace(&sync,left,right,frames)) return false;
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

// Search a coarse mono projection for a unique peak, then verify both channels
// at sample resolution. The clock proposes a region, never a match.
bool StereoStream::matchWindow() noexcept {
    if (sync.cursor<0 || envelope.size()<blocks) return false;
    float input[blocks], energy=0;
    for (int b=0;b<blocks;++b) {
        float sum=0;
        for (int i=0;i<2*stride;++i) sum+=history[b*2*stride+i];
        input[b]=sum;
        energy+=sum*sum;
    }
    if (!(energy>1e-6f)) return false;
    const auto center=(sync.cursor-window)/stride;
    const auto radius=4*sync.rate/stride;
    const auto lo=std::max<int64_t>(0,center-radius);
    const auto hi=std::min<int64_t>(envelope.size()-blocks,center+radius);
    float best=0, runner=0;
    int64_t peak=-1;
    for (auto k=lo;k<=hi;++k) {
        float yy=0,xy=0;
        for (int b=0;b<blocks;++b) {
            const float y=envelope[k+b];
            yy+=y*y;
            xy+=input[b]*y;
        }
        if (yy<1e-5f || xy<=0) continue;
        const float score=xy/std::sqrt(energy*yy);
        if (score>best) {
            if (k-peak>2) runner=best;
            peak=k;
            best=score;
        } else if (k-peak>2) runner=std::max(score,runner);
    }
    if (best<.66f || best-runner<.035f) return false;

    const auto begin=std::max<int64_t>(0,peak*stride-stride);
    const auto end=std::min<int64_t>(sync.length-window,peak*stride+stride);
    float confidence=0, gain=0;
    int64_t offset=-1;
    for (auto k=begin;k<=end;++k) {
        float xx=0,yy=0,xy=0;
        int verified=0;
        for (int part=0;part<6;++part) {
            float a=0,b=0,c=0;
            for (int i=part*window/3;i<(part+1)*window/3;i+=8) {
                for (int channel=0;channel<2;++channel) {
                    const float x=history[i+channel], y=pcm[2*k+i+channel]/32768.f;
                    a+=x*x; b+=y*y; c+=x*y;
                }
            }
            if (a>1e-8f && b>1e-5f && c>.73f*std::sqrt(a*b)) ++verified;
            xx+=a; yy+=b; xy+=c;
        }
        if (verified<5) continue;
        const float score=xy/std::sqrt(xx*yy);
        if (score>confidence) { confidence=score; offset=k; gain=xy/yy; }
    }
    if (confidence<.84f || !(gain>.0005f && gain<4.f)) return false;
    sync.cursor=offset+window;
    sync.gain=sync.resume.gain>0 ? sync.resume.gain : std::min(1.f,gain);
    sync.level={};
    sync.level.target=sync.gain;
    sync.hits=4;
    return true;
}

bool StereoStream::matchCapture(float* audio, unsigned frames) noexcept {
    if (!audio || frames<64 || frames>maxFrames || sync.cursor<0) return false;
    if (process(audio,frames)) return true;
    if (filled+frames>window) {
        const auto keep=window-frames;
        std::move(history.begin()+2*(filled-keep),history.begin()+2*filled,history.begin());
        filled=keep;
    }
    std::copy_n(audio,2*frames,history.begin()+2*filled);
    filled+=frames;
    if (filled<window) return false;
    filled=0;
    return matchWindow();
}
