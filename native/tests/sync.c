// Ported from Roylax1337/EeveeAntiCensor (a269461). See ../README.md.
#undef NDEBUG
#include "EACSync.h"
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { N = 480, Frames = 48000 * 20 };
static int16_t pcm[Frames * 2];
static uint32_t marks[Frames / EACStride];
static float left[4096], right[4096];

static void fillBuffer(unsigned at, unsigned n) {
    for (unsigned i = 0; i < n; ++i) {
        left[i] = pcm[2 * (at + i)] / 65536.f;
        right[i] = pcm[2 * (at + i) + 1] / 65536.f;
    }
}

static void fill(unsigned at) {
    fillBuffer(at, N);
}

// Keep the transients but mix in different low-frequency content. The
// stereo waveform alone no longer provides enough evidence for a lock.
static void mixBuffer(unsigned at, unsigned n) {
    fillBuffer(at, n);
    for (unsigned j = 0; j < n; ++j) {
        float angle = (at+j)*.012f;
        left[j] = .6f*left[j] + .38f*sinf(angle);
        right[j] = .6f*right[j] + .38f*cosf(angle);
    }
}

static void checkTransientSync(void) {
    const unsigned sizes[] = {64, 128, 480, 1024, 4096};
    EACIndex(pcm, Frames, marks);
    for (unsigned rate = 44100; rate <= 48000; rate += 3900) {
        unsigned base = 2*rate;
        EACSync initial = {.pcm=pcm, .marks=marks, .length=Frames, .rate=rate, .cursor=base};
        for (unsigned k = 0; k < sizeof sizes / sizeof *sizes; ++k) {
            unsigned n = sizes[k];
            for (int sign = -1; sign <= 1; sign += 2) {
                EACSync s = initial;
                s.transients = true;
                int shift = sign*(int)(rate*95/100);
                s.cursor += shift;
                for (unsigned i = 0; i < 2*rate; i += n) {
                    mixBuffer(base+i, n);
                    float a = left[0], b = right[n-1];
                    if (EACReplace(&s, left, right, n)) {
                        assert(i+n >= 6*1024 && s.hits == 4 && s.cursor == base+i+n);
                        assert(s.gain > .4f && s.gain < .8f);
                        assert(fabsf(left[0] - pcm[2*(base+i)]*s.gain/32768.f) < 1e-5f);
                        break;
                    }
                    assert(left[0] == a && right[n-1] == b);
                    assert(s.cursor == (int64_t)base+i+n+shift);
                }
                assert(s.hits == 4);
            }
        }

        // A single repeated beat (~100 ms) followed by different audio
        // must never confirm the wrong position. Also check the opt-in.
        for (int enabled = 0; enabled <= 1; ++enabled) {
            EACSync s = initial;
            s.transients = enabled;
            for (unsigned i = 0; i < 16; ++i) {
                mixBuffer(base+i*N + (enabled && i >= 10 ? rate*12 : 0), N);
                float before = left[0];
                assert(!EACReplace(&s, left, right, N) && left[0] == before);
                if (enabled && i == 9) assert(s.mix.windows >= 4);
            }
            assert(s.cursor == base+16*N && s.mix.windows == 0);
        }
    }
}

// The Kaifograd pair can be several seconds away from the Spotify clock.
// The alternate matcher must search the same eight-second recovery range as
// the indexed path, while keeping the original buffer untouched until lock.
static void checkTransientLongOffset(void) {
    const unsigned sizes[] = {480, 1024, 4096};
    EACIndex(pcm, Frames, marks);
    for (unsigned rate = 44100; rate <= 48000; rate += 3900) {
        const unsigned base = 10*rate;
        for (unsigned k = 0; k < sizeof sizes / sizeof *sizes; ++k) {
            unsigned n = sizes[k];
            for (int sign = -1; sign <= 1; sign += 2) {
                int shift = sign*(int)(6*rate);
                EACSync s = {.pcm=pcm, .marks=marks, .length=Frames,
                             .cursor=base+shift, .rate=rate, .transients=true};
                bool locked = false;
                for (unsigned i = 0; i < 4*rate; i += n) {
                    mixBuffer(base+i, n);
                    float a = left[0], b = right[n-1];
                    if (EACReplace(&s, left, right, n)) {
                        assert(s.hits == 4 && s.cursor == base+i+n);
                        assert(fabsf(left[0]-pcm[2*(base+i)]*s.gain/32768.f)<1e-5f);
                        locked = true;
                        break;
                    }
                    assert(left[0] == a && right[n-1] == b);
                    assert(s.cursor == (int64_t)base+i+n+shift);
                }
                assert(locked);
            }
        }
    }
}

// A repeated half-second phrase can look convincing at the wrong offset.
// It must be rejected before the matcher commits the output cursor.
static void checkTransientRepeatedExcerpt(void) {
    const unsigned n = 480;
    int16_t backup[48000];
    for (unsigned rate = 44100; rate <= 48000; rate += 3900) {
        const unsigned base = 2*rate, decoy = base+rate/2, span = rate/2;
        memcpy(backup, pcm+2*decoy, 2*span*sizeof(*pcm));
        memcpy(pcm+2*decoy, pcm+2*base, 2*span*sizeof(*pcm));
        EACIndex(pcm, Frames, marks);
        EACSync s = {.pcm=pcm, .marks=marks, .length=Frames,
                     .cursor=base+45*rate/100, .rate=rate, .transients=true};
        bool locked = false;
        for (unsigned i = 0; i < 3*rate; i += n) {
            mixBuffer(base+i, n);
            float a = left[0], b = right[n-1];
            if (EACReplace(&s, left, right, n)) {
                assert(s.hits == 4 && s.cursor == base+i+n);
                assert(fabsf(left[0]-pcm[2*(base+i)]*s.gain/32768.f)<1e-5f);
                locked = true;
                break;
            }
            assert(left[0] == a && right[n-1] == b);
        }
        assert(locked);
        memcpy(pcm+2*decoy, backup, 2*span*sizeof(*pcm));
        EACIndex(pcm, Frames, marks);
    }
}

// Isolated matching sounds from later in the recording must not add up
// to a permanent clock jump. The actual matching stream starts at block 4.
static void checkFalseStarts(void) {
    const unsigned sizes[] = {128, 256, 480, 1024, 4096};
    EACIndex(pcm, Frames, marks);
    for (unsigned rate = 44100; rate <= 48000; rate += 3900) {
        for (unsigned i = 0; i < sizeof sizes / sizeof *sizes; ++i) {
            unsigned n = sizes[i];
            EACSync state = {.pcm=pcm, .marks=marks, .length=Frames, .rate=rate};
            for (unsigned k = 0; k < 4; ++k) {
                if (k % 2 == 0) fillBuffer((k ? 12 : 6)*rate + k*n, n);
                else {
                    memset(left, 0, n*sizeof(float));
                    memset(right, 0, n*sizeof(float));
                }
                assert(!EACReplace(&state, left, right, n));
                if (!k) assert(state.hits == 1);
                assert(state.cursor == (int64_t)(k+1)*n);
            }
            for (unsigned k = 4; k < 8; ++k) {
                fillBuffer(k*n, n);
                bool ok = EACReplace(&state, left, right, n);
                if (k == 7 && !ok)
                    fprintf(stderr, "Missed real start at %u Hz, %u frames, clock error %.3f s\n",
                        rate, n, (state.cursor - (int64_t)(8*n)) / (double)rate);
                assert(ok == (k == 7));
            }
            assert(state.cursor == 8*n && state.hits == 4);
        }
    }
}

static void checkLevels(void) {
    const unsigned sizes[] = {128, 256, 480, 1024, 4096};
    for (unsigned rate = 44100; rate <= 48000; rate += 3900) {
        for (unsigned k = 0; k < sizeof sizes / sizeof *sizes; ++k) {
            unsigned n = sizes[k];
            // Start, resume, seek, resume after a large drop, fresh output
            // fading in, then a different song with a quieter steady level.
            const float opening[] = {.72f, .58f, .76f, .22f, .60f, .31f};
            float prior = 0;
            for (unsigned run = 0; run < sizeof opening / sizeof *opening; ++run) {
                unsigned base = (run+1)*rate;
                float normal = run == 5 ? .31f : .72f;
                EACSync s = {.pcm=pcm, .length=Frames, .rate=rate, .cursor=base,
                             .resume={.gain=run < 4 ? prior : 0}};
                float last = -1;
                for (unsigned pos = 0; pos < rate; pos += n) {
                    for (unsigned i = 0; i < n; ++i) {
                        float fade = fminf(1, (pos+i)/(.12f*rate));
                        float level = opening[run] + (normal-opening[run])*fade;
                        left[i] = pcm[2*(base+pos+i)]*(level/32768);
                        right[i] = pcm[2*(base+pos+i)+1]*(level/32768);
                    }
                    float a = left[0], b = right[n-1];
                    if (!EACReplace(&s, left, right, n)) {
                        assert(left[0] == a && right[n-1] == b && pos < rate/4);
                        continue;
                    }
                    assert(pos >= 3*n && s.cursor == base+pos+n);
                    // Even a seek with no usable position hint must use
                    // the saved mix on the very first replacement sample.
                    if (run > 0 && run < 4) {
                        assert(s.gain == prior && !s.level.ramp && !s.level.probe);
                        assert(left[0] == pcm[2*(base+pos)]*(prior/32768));
                    }
                    for (unsigned i = 0; i < n; ++i) {
                        const int16_t *p = pcm + 2*(base+pos+i);
                        if (abs(p[0]) < 1024) continue;
                        float level = left[i]*32768/p[0];
                        assert(level > 0 && level <= 1);
                        assert(fabsf(right[i]-p[1]*(level/32768)) < 1e-5f);
                        if (last > 0) assert(fabsf(level-last) < .002f);
                        last = level;
                    }
                }
                assert(s.hits == 4 && !s.level.ramp && !s.level.probe);
                assert(fabsf(s.gain-normal) < .0001f && fabsf(last-normal) < .0001f);
                prior = s.level.target;
            }
        }

        // Neither one loud block nor unrelated audio is evidence of a fade.
        // Once the opening has passed, even a sustained change is ignored.
        EACSync s = {.pcm=pcm, .length=Frames, .rate=rate};
        for (unsigned k = 0; k < 120; ++k) {
            fill((k > 8 && k < 50 ? k+200 : k)*N);
            if (k >= 8) {
                for (unsigned j = 0; j < N; ++j) { left[j] *= 1.8f; right[j] *= 1.8f; }
            }
            assert(EACReplace(&s, left, right, N) == (k >= 3));
            if (k >= 3) assert(fabsf(s.gain-.5f) < .00001f);
        }
    }
}

static void checkResume(void) {
    EACIndex(pcm, Frames, marks);
    const unsigned sizes[] = {64, 128, 256, 480, 1024, 4096};
    for (unsigned rate = 44100; rate <= 48000; rate += 3900) {
        for (unsigned k = 0; k < sizeof sizes / sizeof *sizes; ++k) {
            unsigned n = sizes[k], at = rate;
            // Pause while the initial measurement is still running.
            EACSync s = {.pcm=pcm, .length=Frames, .rate=rate, .cursor=at};
            for (unsigned i = 0; i < 4; ++i, at += n) {
                fillBuffer(at, n);
                assert(EACReplace(&s, left, right, n) == (i == 3));
            }
            assert(s.level.probe && s.gain == .5f);
            for (int run = 0; run < 3; ++run) {
                EACResume saved = EACSaveResume(&s);
                assert(saved.gain == .5f && saved.frame == at);
                // Repeated pause reports, a stale player clock, and a
                // partial buffer consumed by Spotify after pausing.
                s = (EACSync){.resume=saved};
                if (run == 2 && n >= 128) at += 1003;
                s = (EACSync){.pcm=pcm, .marks=marks, .length=Frames, .rate=rate, .cursor=at-rate/5,
                              .resume=EACSaveResume(&s)};
                for (unsigned i = 0; i < rate; i += n, at += n) {
                    fillBuffer(at, n);
                    float fade = run == 0 ? .8f : run == 1 ? .3f : 1.5f;
                    if (i < 7*rate/10) {
                        for (unsigned j = 0; j < n; ++j) {
                            left[j] *= fade;
                            right[j] *= fade;
                        }
                    }
                    assert(EACReplace(&s, left, right, n));
                    assert(s.gain == .5f && s.cursor == at+n && !s.level.ramp && !s.level.probe);
                    for (unsigned j = 0; j < n; ++j) {
                        assert(left[j] == pcm[2*(at+j)]/65536.f);
                        assert(right[j] == pcm[2*(at+j)+1]/65536.f);
                    }
                }
            }

            // Silence cannot prove position. Seeking while paused must
            // discard the old offset without discarding the playback level.
            s = (EACSync){.pcm=pcm, .length=Frames, .rate=rate, .cursor=at+rate/4,
                          .resume=EACSaveResume(&s)};
            memset(left, 0, sizeof left);
            memset(right, 0, sizeof right);
            assert(!EACReplace(&s, left, right, n) && left[0] == 0);
            at += rate/4+n;
            for (unsigned j = 0; j < 4; ++j, at += n) {
                fillBuffer(at, n);
                if (EACReplace(&s, left, right, n))
                    assert(s.cursor == at+n && left[0] == pcm[2*at]/65536.f);
            }
            assert(s.hits == 4 && s.cursor == at);
        }
    }
}

static void checkIntro(void) {
    for (unsigned rate = 44100; rate <= 48000; rate += 3900) {
        // A silent output callback before a cached intro is not evidence.
        // Keep the fast stereo check for the first audible buffer.
        EACSync state = {.pcm=pcm, .length=Frames, .rate=rate, .warmStart=true};
        memset(left, 0, sizeof left);
        memset(right, 0, sizeof right);
        assert(!EACReplace(&state, left, right, N));
        fill(N);
        assert(EACReplace(&state, left, right, N));
        assert(state.hits == 4 && state.cursor == 2*N);

        // Mid-sweep the true stream can resume on the player clock. Even
        // without the seek index it must be confirmed in four buffers.
        for (unsigned sweep = 1; sweep < 49; ++sweep) {
            state = (EACSync){.pcm=pcm, .length=Frames, .rate=rate, .sweep=sweep};
            for (int k = 0; k < 4; ++k) {
                fill(k*N);
                left[0] += .001f;
                float input = left[0];
                assert(EACReplace(&state, left, right, N) == (k == 3));
                if (k < 3) assert(left[0] == input);
            }
            assert(state.cursor == 4*N);
        }

        // Reject one false offset and recover on the next clean block.
        state = (EACSync){.pcm=pcm, .length=Frames, .rate=rate, .marks=marks};
        fill(rate*5);
        assert(!EACReplace(&state, left, right, N) && state.hits == 1);
        for (unsigned k = 1; k < 6; ++k) {
            fill(k*N);
            assert(EACReplace(&state, left, right, N) == (k == 5));
        }
        assert(state.cursor == 6*N);
    }
}

static void checkSeeks(void) {
    EACIndex(pcm, Frames, marks);
    for (unsigned rate = 44100; rate <= 48000; rate += 3900) {
        for (int direction = -1; direction <= 1; direction += 2) {
            for (int k = 0; k < EACStride; ++k) {
                int at = Frames/2 + k;
                int shift = direction * (int)rate * (k % 2 ? 5 : 8);
                EACSync state = {.pcm=pcm, .marks=marks, .length=Frames,
                                 .cursor=at+shift, .rate=rate};
                unsigned n = k % 3 ? N : 128;
                // Gain change, small noise and a clock offset in either direction.
                for (int j = 0; j < 10 && state.hits < 4; ++j) {
                    fill(at);
                    left[7] += .001f;
                    bool ok = EACReplace(&state, left, right, n);
                    at += n;
                    if (ok) assert(state.cursor == at && j >= 3);
                    else assert(state.hits < 4);
                }
                assert(state.hits == 4 && state.cursor == at);
            }
        }
    }
    // Two equally convincing excerpts must not start a distant replacement.
    int from = 5*48000, duplicate = 15*48000;
    memcpy(pcm+2*duplicate, pcm+2*from, 2*N*sizeof(*pcm));
    EACIndex(pcm, Frames, marks);
    EACSync state = {.pcm=pcm, .marks=marks, .length=Frames, .cursor=10*48000, .rate=48000};
    fill(from);
    assert(!EACReplace(&state, left, right, N) && !state.hits);
}

int main(void) {
    unsigned seed = 12;
    for (int i = 0; i < 2 * Frames; ++i) {
        seed = 1664525u * seed + 1013904223u;
        pcm[i] = (int16_t)(seed >> 16);
    }
    checkTransientSync();
    checkTransientLongOffset();
    checkTransientRepeatedExcerpt();
    checkFalseStarts();
    checkLevels();
    checkResume();
    checkIntro();
    checkSeeks();
    for (int delay = -24000; delay <= 24000; delay += 1000) {
        EACSync s = {.pcm=pcm, .length=Frames, .cursor=25000+delay+(delay%2000 != 0), .rate=48000};
        int at = 25000;
        for (int j = 0; j < 52; ++j, at += N) {
            fill(at);
            bool ok = EACReplace(&s, left, right, N);
            if (j >= 51) assert(ok);
            if (ok) assert(s.cursor == at + N);
        }
        for (int j = 0; j < 126; ++j, at += N) {
            memset(left, 0, sizeof left);
            memset(right, 0, sizeof right);
            bool ok = EACReplace(&s, left, right, N);
            assert(ok);
            if (ok) assert(fabsf(left[2] - pcm[2*(at+2)] / 65536.f) < 1e-5f);
        }
        assert(s.hits == 4);
        s.cursor = Frames - N + 1;
        assert(!EACReplace(&s, left, right, N));
    }
    EACSync s = {.pcm=pcm, .length=Frames, .rate=48000};
    for (int i = 0; i < 6; ++i) {
        fill(i*N);
        assert(EACReplace(&s, left, right, N) == (i >= 3));
    }
    // Force 3 seconds of a completely different edit across 0:12–0:13.
    // The output cursor and locked level should be unaffected.
    for (int i = 6; i < 1500; ++i) {
        if (i < 1100) fill(i*N);
        else if (i < 1400) fill(40000);
        else fill(i*N);
        if (i >= 700 && i < 1100) {
            for (int j = 0; j < N; ++j) { left[j] *= .2f; right[j] *= .2f; }
        }
        assert(EACReplace(&s, left, right, N));
        assert(s.cursor == (i+1)*N && fabsf(s.gain-.5f) < 1e-5f);
        assert(fabsf(left[2]-pcm[2*(i*N+2)]/65536.f) < 1e-5f);
        assert(fabsf(right[2]-pcm[2*(i*N+2)+1]/65536.f) < 1e-5f);
    }
    // A player seek installs fresh state. Do not copy until re-confirmed.
    s = (EACSync){.pcm=pcm, .length=Frames, .rate=48000, .cursor=40000};
    for (int i = 0; i < 4; ++i) {
        fill(40000+i*N);
        assert(EACReplace(&s, left, right, N) == (i == 3));
    }
    assert(!EACReplace(&s, NULL, right, N));
    for (unsigned rate = 44100; rate <= 48000; rate += 3900) {
        EACSync warm = {.pcm=pcm, .length=Frames, .rate=rate, .warmStart=true};
        for (int offset = 0; offset <= 1500; offset += 375) {
            s = warm;
            fill(offset);
            left[3] += .001f;
            assert(EACReplace(&s, left, right, N));
            assert(s.cursor == offset + N && s.hits == 4);
            assert(fabsf(left[3] - pcm[2*(offset+3)] / 65536.f) < 1e-5f);
        }
        s = warm;
        fill(0);
        for (int i = 0; i < N/4; ++i) right[i] = -right[i];
        assert(!EACReplace(&s, left, right, N));
        s = warm;
        memset(left, 0, sizeof left);
        memset(right, 0, sizeof right);
        assert(!EACReplace(&s, left, right, N));
        s = warm;
        fill(0);
        assert(!EACReplace(&s, left, right, 128));
    }
    memcpy(pcm + 2*N, pcm, 2*N*sizeof(*pcm));
    s = (EACSync){.pcm=pcm, .length=Frames, .rate=48000, .warmStart=true};
    fill(0);
    assert(!EACReplace(&s, left, right, N));
    puts("First-frame resumes, playback levels, mix differences, repeated beats, false starts, 96 interrupted sweeps, 256 seek cases, 49 local offsets, warm starts, ambiguity, silence and end checks passed");
}
