#pragma once
#include <stdbool.h>
#include <stdint.h>

enum { EACStride = 64 };
// Independent evidence collected at one fixed offset across callbacks.
// Contains no audio, allocations or pointers into a previous input buffer.
typedef struct {
    int64_t next;
    unsigned sweep, count, windows;
    float xx, yy, xy, early, late;
    float du, dv, dprod, sum, gap, sourcePower, playerPower;
} EACTransientMatch;

// Gain is relative to decoded PCM, before the device volume control.
// The old position is only a hint. It must match incoming stereo again.
typedef struct {
    float gain;
    int64_t frame;
} EACResume;

// Initial measurement only, never carried across a pause.
typedef struct {
    float target, candidate;
    unsigned ramp, probe, steady, blocks;
} EACLevel;

// One immutable decoded track, stereo interleaved S16 at the device rate.
// Only the render thread mutates the cursor. No files or allocations there.
typedef struct {
    const int16_t *pcm;
    const uint32_t *marks; // optional, one per complete EACStride frames
    int64_t length, cursor;
    int64_t candidate; // next source position for a provisional match (hits 1–3)
    unsigned rate, sweep, hits; // four verified windows lock until the host resets the cursor
    float gain;
    EACLevel level;
    EACResume resume;
    bool warmStart, transients;
    EACTransientMatch mix;
    const int16_t *next;
    unsigned nextFrames, nextTrim, revision;
} EACSync;

#ifdef __cplusplus
extern "C" {
#endif
EACResume EACSaveResume(const EACSync *s);
unsigned EACLeadingSilence(const int16_t *pcm, int64_t frames, unsigned rate);
unsigned EACQuietIntro(const int16_t *pcm, int64_t frames, unsigned rate);
void EACIndex(const int16_t *pcm, int64_t frames, uint32_t *marks);
bool EACReplace(EACSync *s, float *left, float *right, unsigned frames);
#ifdef __cplusplus
}
#endif
