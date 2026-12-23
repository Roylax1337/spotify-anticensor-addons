// Ported from Roylax1337/EeveeAntiCensor (a269461). See README.md.
#include "EACSync.h"
#include <math.h>

enum { Points = 48, Band = 2048 };

// Off the audio thread, store the direction of local changes, independent
// of output volume. For 3 minutes at 48 kHz this occupies about 528 KiB.
void EACIndex(const int16_t *pcm, int64_t frames, uint32_t *marks) {
    if (!pcm || !marks) return;
    for (int64_t j = 0; j < frames / EACStride; ++j) {
        const int16_t *p = pcm + 2 * j * EACStride;
        uint32_t bits = 0;
        for (int k = 0; k < 64; k += 2)
            bits = (bits << 1) | (p[k] + p[k+1] > p[k+10] + p[k+11]);
        marks[j] = bits;
    }
}

// Worker only. Consider exact stereo zeros up to 100 ms as possible padding.
// The render path still requires a match with the incoming audio.
unsigned EACLeadingSilence(const int16_t *pcm, int64_t frames, unsigned rate) {
    if (!pcm || (rate != 44100 && rate != 48000)) return 0;
    for (unsigned i = 0; i < frames && i <= rate / 10; ++i)
        if (pcm[2*i] || pcm[2*i+1]) return i;
    return 0;
}

// A second candidate for low-level codec noise below roughly -72 dBFS.
// Keep the full signal available until the incoming audio confirms the cut.
unsigned EACQuietIntro(const int16_t *pcm, int64_t frames, unsigned rate) {
    if (!pcm || (rate != 44100 && rate != 48000)) return 0;
    for (unsigned i = 0; i < frames && i <= rate / 10; ++i) {
        int l = pcm[2*i], r = pcm[2*i+1];
        if (l > 8 || l < -8 || r > 8 || r < -8) return i;
    }
    return 0;
}

static float score(const EACSync *s, int64_t at, const unsigned *indices,
                   const float *input, float energy, float *gain) {
    float xy = 0, yy = 0;
    const int16_t *p = s->pcm + 2 * at;
    for (unsigned i = 0; i < Points; ++i) {
        float y = p[indices[i]] * (1.f / 32768);
        xy += input[i] * y;
        yy += y * y;
    }
    if (xy <= 0 || yy < 1e-6f || energy < 1e-6f) return 0;
    *gain = xy / yy;
    return xy / sqrtf(yy * energy);
}

// A seek or a different cut can put the right audio outside the local scan.
// Try every possible phase of the 64-frame grid. A shared byte proposes a
// candidate, never authorizes a replacement. Reject ties and excessive work.
static int64_t recover(const EACSync *s, int64_t at, const float *left, const float *right,
                       unsigned n, const unsigned *indices, const float *input, float energy) {
    if (!s->marks || n < EACStride + 36) return -1;
    unsigned char phase[4][256] = {{0}};
    uint32_t bits = 0, patterns[EACStride];
    for (int i = 0; i < EACStride + 31; ++i) {
        bits = (bits << 1) | (left[i]+right[i] > left[i+5]+right[i+5]);
        if (i < 31) continue;
        int pos = i - 31;
        patterns[pos] = bits;
        for (unsigned b = 0; b < 4; ++b) {
            unsigned char *slot = &phase[b][(bits >> (8*b)) & 255];
            *slot = *slot ? 255 : (unsigned char)(pos+1);
        }
    }
    int64_t span = 8 * s->rate;
    int64_t begin = at > span ? (at - span) / EACStride : 0;
    int64_t end = (at + span) / EACStride + 2;
    if (end > s->length / EACStride) end = s->length / EACStride;
    unsigned tested = 0;
    int64_t found = -1;
    float best = 0;
    for (int64_t block = begin; block < end; ++block) {
        uint32_t mark = s->marks[block];
        unsigned previous = 0;
        for (unsigned b = 0; b < 4; ++b) {
            unsigned pos = phase[b][(mark >> (8*b)) & 255];
            if (!pos || pos == 255 || pos == previous) continue;
            previous = pos;
            uint32_t diff = mark ^ patterns[pos-1];
            for (int k = 0; k < 5 && diff; ++k) diff &= diff - 1;
            if (diff) continue;
            int64_t j = block * EACStride - (pos-1);
            if (j < 0 || j > s->length - n || j < at-span || j > at+span) continue;
            if (++tested > 128) return -1;
            float gain = 0;
            float v = score(s, j, indices, input, energy, &gain);
            if (v < .91f || gain <= .05f || gain >= 4.f) continue;
            if (found >= 0 && (j < found-4 || j > found+4)) return -1;
            if (v > best) { found = j; best = v; }
        }
    }
    return found;
}

// A cached start can lock in one callback only if four disjoint windows
// agree on offset and level. Check both channels, not just the search points.
static bool alignedStart(const int16_t *p, const float *left, const float *right,
                         unsigned n, float gain) {
    for (unsigned part = 0; part < 4; ++part) {
        float error = 0, energy = 0;
        for (unsigned i = part * n / 4; i < (part + 1) * n / 4; ++i) {
            float l = left[i], r = right[i];
            float dl = l - p[2*i] * (gain / 32768);
            float dr = r - p[2*i+1] * (gain / 32768);
            error += dl*dl + dr*dr;
            energy += l*l + r*r;
        }
        if (!(energy > 1e-4f && error < .04f * energy)) return false;
    }
    return true;
}

static float verifiedGain(const int16_t *p, const float *l, const float *r, unsigned n) {
    float xy = 0, yy = 0, variation = 0;
    for (unsigned i = 0; i < n; ++i) {
        float a = p[2*i] / 32768.f, b = p[2*i+1] / 32768.f;
        xy += a*l[i] + b*r[i];
        yy += a*a + b*b;
        if (i) variation += fabsf(l[i]-l[i-1]) + fabsf(r[i]-r[i-1]);
    }
    float gain = yy > 1e-5f ? xy / yy : 0;
    return gain > .05f && gain <= 1.f && variation > .01f &&
           alignedStart(p, l, r, n, gain) ? gain : 0;
}

// Until the player confirms the new ID, require fresh stereo evidence in
// every buffer. The next item has not acquired its own lock yet.
static bool boundary(EACSync *s, float *l, float *r, unsigned n) {
    unsigned tail = s->cursor < s->length ? (unsigned)(s->length - s->cursor) : 0;
    unsigned head = n - tail;
    int64_t offset = tail ? 0 : s->cursor - s->length;
    if (offset > s->nextFrames || head > s->nextFrames - offset ||
        (tail >= 64 && !alignedStart(s->pcm + 2*s->cursor, l, r, tail, s->gain))) {
        s->hits = 0;
        return false;
    }
    const int16_t *p = s->next + 2*offset;
    float gain = 0;
    if (head >= 64) {
        gain = verifiedGain(p, l+tail, r+tail, head);
        unsigned skip = s->nextTrim;
        s->nextTrim = 0;
        if (!gain && skip && skip <= s->nextFrames - offset - head) {
            gain = verifiedGain(p + 2*skip, l+tail, r+tail, head);
            if (gain) {
                s->next += 2*skip;
                s->nextFrames -= skip;
                p += 2*skip;
            }
        }
        if (!gain) {
            s->hits = 0;
            return false;
        }
    }
    // Validate before writing either side. Leave very short slices untouched.
    if (tail >= 64) {
        const int16_t *old = s->pcm + 2*s->cursor;
        for (unsigned i = 0; i < tail; ++i) {
            l[i] = old[2*i] * (s->gain / 32768);
            r[i] = old[2*i+1] * (s->gain / 32768);
        }
    }
    if (head >= 64) {
        for (unsigned i = 0; i < head; ++i) {
            l[tail+i] = p[2*i] * (gain / 32768);
            r[tail+i] = p[2*i+1] * (gain / 32768);
        }
    }
    s->cursor += n;
    return tail >= 64 || head >= 64;
}

EACResume EACSaveResume(const EACSync *s) {
    // Repeated pause reports and aborted searches may not replace an
    // audible level with a candidate or with an unfinished ramp's target.
    if (s->hits != 4) return s->resume;
    if (!(s->gain > 0 && s->gain <= 1) || s->cursor >= s->length) return (EACResume){0};
    return (EACResume){.gain=s->gain, .frame=s->cursor};
}

static void beginLevel(EACSync *s) {
    // Fade-in buffers are evidence of timing only. Resume at the exact
    // level last written, regardless of the incoming fade's depth or length.
    bool resume = s->resume.gain > 0 && s->resume.gain <= 1;
    if (resume) s->gain = s->resume.gain;
    s->level = (EACLevel){.target=s->gain, .probe=!resume && s->gain < 1 ? s->rate/2 : 0};
}

// Without a usable reference, allow one correction during the first half
// second. Require a sustained, proportional stereo signal, so an edit,
// silence or a single loud beat cannot set the level for the whole song.
static void checkOpening(EACSync *s, const int16_t *p, const float *l,
                         const float *r, unsigned n) {
    EACLevel *g = &s->level;
    if (n > g->probe) n = g->probe;
    g->probe -= n;
    float xx = 0, yy = 0, xy = 0;
    for (unsigned i = 0; i < n; ++i) {
        float a = p[2*i]/32768.f, b = p[2*i+1]/32768.f;
        xx += l[i]*l[i] + r[i]*r[i];
        yy += a*a + b*b;
        xy += l[i]*a + r[i]*b;
    }
    if (!(xx > n*1e-5f && yy > n*1e-5f && xy > .985f*sqrtf(xx*yy) &&
          xy > g->target*1.025f*yy && xy < 4*yy)) {
        g->steady = g->blocks = 0;
        return;
    }
    float gain = fminf(1, xy/yy);
    if (!g->steady || fabsf(gain-g->candidate) > .02f*g->candidate) {
        g->candidate = gain;
        g->steady = g->blocks = 0;
    }
    g->steady += n;
    ++g->blocks;
    if (g->blocks >= 3 && g->steady >= s->rate/10) {
        g->target = gain;
        g->ramp = s->rate/10;
        g->probe = 0;
    }
}

static bool copyLocked(EACSync *s, int64_t at, float *left, float *right, unsigned n) {
    const int16_t *p = s->pcm + 2 * at;
    EACLevel *g = &s->level;
    if (g->probe) checkOpening(s, p, left, right, n);
    unsigned i = 0;
    if (g->ramp) {
        float start = s->gain, step = (g->target - start)/g->ramp;
        unsigned count = n < g->ramp ? n : g->ramp;
        for (; i < count; ++i) {
            float scale = (start + step*(i+1)) / 32768;
            left[i] = p[2*i] * scale;
            right[i] = p[2*i+1] * scale;
        }
        s->gain = count == g->ramp ? g->target : start + step*count;
        g->ramp -= count;
    }
    float scale = s->gain / 32768;
    for (; i < n; ++i) {
        left[i] = p[2 * i] * scale;
        right[i] = p[2 * i + 1] * scale;
    }
    return true;
}

// Alternate verifier for editions with different bass/phase. A short
// difference of the summed channels emphasizes timing of attacks.
static inline float attack(const int16_t *p) {
    return (p[6]+p[7]-p[0]-p[1]) * (1.f/32768);
}

static int64_t findAttack(const EACSync *s, int64_t clock, const float *l,
                          const float *r, unsigned n, unsigned sweep) {
    enum { Samples = 64 };
    float x[Samples], energy = 0;
    unsigned idx[Samples];
    for (unsigned i = 0; i < Samples; ++i) {
        unsigned j = i * (n-4)/(Samples-1);
        idx[i] = 2*j;
        x[i] = (l[j+3]+r[j+3])-(l[j]+r[j]);
        energy += x[i]*x[i];
    }
    if (!(energy > 1e-6f)) return -1;
    // Search the same eight-second recovery range as the indexed matcher,
    // one bounded slice per callback, including on short Bluetooth buffers.
    int band = n < 4096 ? 8*(int)n : 32768;
    int64_t span = 8LL * s->rate;
    int count = 1 + (int)(span / band);
    unsigned order = sweep % (2*count+1);
    int offset = (int)(order+1)/2 * (order%2 ? 1 : -1);
    int64_t start = clock + offset*band - band/2;
    int64_t end = start+band;
    if (start < clock-span) start = clock-span;
    if (end > clock+span+1) end = clock+span+1;
    int64_t best = -1;
    float peak = 0, runner = 0;
    for (int64_t j = start; j < end; ++j) {
        if (j < 0 || j > s->length - n) continue;
        const int16_t *p = s->pcm + 2*j;
        float xy = 0, yy = 0;
        for (unsigned i = 0; i < Samples; ++i) {
            float y = attack(p+idx[i]);
            xy += x[i]*y;
            yy += y*y;
        }
        if (xy <= 0 || yy < 1e-6f) continue;
        float v = xy/sqrtf(energy*yy);
        if (v > peak) {
            if (j > best+5) runner = peak;
            peak = v;
            best = j;
        } else if (j > best+5 && v > runner) runner = v;
    }
    // A peak is only a proposal. Reject competing peaks in this band.
    float threshold = n < 128 ? .65f : .52f;
    return peak >= threshold && peak-runner > .01f ? best : -1;
}

// Validate 32 consecutive windows at the proposed offset. This is about
// 0.68 s of attack evidence, long enough to reject short repeated phrases.
// Estimate the level on the original stereo audio, not the filtered signal.
static int64_t verifyAttacks(EACSync *s, int64_t clock, const float *l,
                             const float *r, unsigned n) {
    enum { Window = 1024, Required = 32 };
    EACTransientMatch *m = &s->mix;
    int64_t at = m->next;
    if (!m->count && !m->windows)
        at = findAttack(s, clock, l, r, n, m->sweep++);
    if (at < 0 || at > s->length - n) goto reject;

    const int16_t *p = s->pcm + at*2;
    for (unsigned i = 6; i+9 < n; ++i) {
        const int16_t *q = p + i*2;
        float x = (l[i+3]+r[i+3])-(l[i]+r[i]), y = attack(q);
        float u = (l[i+1]-l[i])+(r[i+1]-r[i]);
        float v = (q[2]+q[3]-q[0]-q[1])*(1.f/32768);
        m->du += u*u;
        m->dv += v*v;
        m->dprod += u*v;
        m->xx += x*x;
        m->yy += y*y;
        m->xy += x*y;
        m->early += x*attack(q-12);
        m->late += x*attack(q+12);
        float a = q[0]/32768.f, b = q[1]/32768.f;
        m->sourcePower += a*a + b*b;
        m->playerPower += l[i]*l[i] + r[i]*r[i];
        // Short callbacks often match a few cycles of a different beat.
        // Discard a weak proposal early so it does not stall the sweep.
        ++m->count;
        if (!m->windows && m->count == 128 && !(m->xy > .2f*sqrtf(m->xx*m->yy))) goto reject;
        if (m->count < Window) continue;
        float norm = sqrtf(m->xx*m->yy);
        if (!(norm > 1e-4f && m->xy >= .35f*norm)) goto reject;
        m->sum += m->xy/norm;
        m->gap += (m->xy-fmaxf(m->early,m->late))/norm;
        m->xx = m->yy = m->xy = m->early = m->late = 0;
        m->count = 0;
        if (++m->windows < Required) continue;
        if (!(m->sum >= Required*.60f && m->gap >= Required*.20f &&
              m->dprod > .46f*sqrtf(m->du*m->dv) && m->sourcePower > 1e-4f)) goto reject;
        float level = sqrtf(m->playerPower/m->sourcePower);
        if (!(level > .05f && level < 4.f)) goto reject;
        s->gain = fminf(1, level);
        return at;
    }
    m->next = at+n;
    return -1;

reject:
    *m = (EACTransientMatch){.sweep=m->sweep};
    return -1;
}

bool EACReplace(EACSync *s, float *left, float *right, unsigned n) {
    if (!s || !s->pcm || !left || !right || n < 64 || n > 8192 ||
        (s->rate != 44100 && s->rate != 48000) || s->length < n ||
        s->cursor < 0) return false;
    // A confirmed track advances on rendered frames. Vocals, bass, edits
    // and gain differences must not punch holes in the replacement.
    if (s->hits == 4) {
        if (s->cursor > s->length - n)
            return s->next && boundary(s, left, right, n);
        int64_t from = s->cursor;
        s->cursor += n;
        return copyLocked(s, from, left, right, n);
    }
    if (!s->hits && s->cursor > s->length &&
        (!s->marks || s->cursor - s->length > 8 * s->rate)) return false;
    // Keep the host estimate advancing independently. One matching drum hit
    // must not move the search center for the rest of the track.
    int64_t at = s->hits ? s->candidate : s->cursor;
    bool fast = s->warmStart && n >= 256 && at < s->rate / 2 && !s->hits;
    s->cursor += n;
    float input[Points], energy = 0, gain = 0;
    unsigned indices[Points];
    for (unsigned i = 0; i < Points; ++i) {
        unsigned frame = i * (n - 1) / (Points - 1);
        indices[i] = 2 * frame + i % 2;
        float x = i % 2 ? right[frame] : left[frame];
        input[i] = x;
        energy += x * x;
    }
    if (!isfinite(energy)) {
        s->hits = 0;
        s->mix = (EACTransientMatch){0};
        return false;
    }
    // At a normal resume the very next rendered frame often continues
    // exactly where the previous callback ended. Check that location
    // before waiting for a full search. Never infer alignment from time.
    if (!s->hits && s->resume.frame > 0 && energy >= 1e-5f) {
        int64_t frame = s->resume.frame;
        s->resume.frame = 0;
        int64_t delta = frame - at;
        if (delta >= -(int64_t)s->rate/2 && delta <= s->rate/2 &&
            frame <= s->length - n && s->resume.gain > 0 && s->resume.gain <= 1) {
            float match = score(s, frame, indices, input, energy, &gain);
            // The player can consume a few more buffers while pausing.
            // Try its unique indexed offset now instead of waiting for a
            // later sweep. Keep the same strict full-buffer verification.
            if (match < .99f && n >= 128 && !s->transients) {
                int64_t found = recover(s, at, left, right, n, indices, input, energy);
                if (found >= 0 && found >= at-s->rate/2 && found <= at+s->rate/2) {
                    frame = found;
                    match = score(s, frame, indices, input, energy, &gain);
                }
            }
            if (match >= .99f && verifiedGain(s->pcm + 2*frame, left, right, n) > 0) {
                s->cursor = frame+n;
                s->hits = 4;
                beginLevel(s);
                return copyLocked(s, frame, left, right, n);
            }
            // Small clock discrepancies still require a unique peak and
            // the same four stereo checks as a cached track start.
            if (n >= 256 && !s->transients) fast = true;
        }
    }
    // The catalog enables this second verifier only for tested ID pairs.
    // It never moves the main search clock or writes audio before lock.
    if (s->transients) {
        int64_t where = verifyAttacks(s, s->cursor-n, left, right, n);
        if (where >= 0) {
            s->mix = (EACTransientMatch){0};
            s->cursor = where+n;
            s->hits = 4;
            beginLevel(s);
            return copyLocked(s, where, left, right, n);
        }
        // On this mix four short buffers can fit inside a single bass
        // cycle. Wait for the longer verification across callbacks.
        if (n < 256) {
            s->hits = 0;
            return false;
        }
    }
    if (!s->hits) {
        if (energy < 1e-5f) return false;
        s->warmStart = false;
        // Search alternating bands around the advancing player clock, spreading
        // the work over callbacks. Reject ambiguous peaks for fast start.
        int offset = (int)(s->sweep + 1) / 2 * (s->sweep % 2 ? 1 : -1);
        s->sweep = (s->sweep + 1) % 49;
        int64_t start = at + offset * Band - Band / 2;
        if (fast && start < 0) start = 0;
        float best = 0, runner = 0;
        int64_t found = at;
        // While scanning distant bands, keep checking the player clock.
        // Otherwise a clean intro after a mismatch can wait a full sweep.
        if (offset && at <= s->length - n) {
            float direct = score(s, at, indices, input, energy, &gain);
            if (direct >= .98f && gain > .05f && gain < 4.f) best = direct;
        }
        int64_t end = best > 0 ? start : start + Band;
        for (int64_t j = start; j < end; ++j) {
            if (j < 0 || j > s->length - n) continue;
            float v = score(s, j, indices, input, energy, &gain);
            if (v > best) { runner = best; best = v; found = j; }
            else if (v > runner) runner = v;
        }
        if (best < .91f) {
            if (s->sweep % 3 != 1) return false;
            found = recover(s, at, left, right, n, indices, input, energy);
            if (found < 0) return false;
        }
        fast = fast && best > .98f && best - runner > .003f;
        at = found;
    }
    if (at < 0 || at > s->length - n) { s->hits = 0; return false; }
    float confidence = score(s, at, indices, input, energy, &gain);
    if (confidence >= .91f && gain > .05f && gain < 4.f) {
        fast = fast && gain <= 1 && alignedStart(s->pcm + 2 * at, left, right, n, gain);
        s->candidate = at + n;
        gain = fminf(1, gain);
        s->gain = s->hits ? s->gain + (gain - s->gain) / (s->hits + 1) : gain;
        s->hits = fast ? 4 : s->hits + 1;
        if (s->hits < 4) return false;
        if (s->transients) s->mix = (EACTransientMatch){0};
        s->cursor = s->candidate;
        s->sweep = 0;
        beginLevel(s);
        return copyLocked(s, at, left, right, n);
    }
    s->hits = 0;
    return false;
}
