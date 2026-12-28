// The deck's sound output: a CoreAudio callback that reads the loaded record at platter speed.
// The UI thread writes the controls below; the audio thread owns the motion and publishes it.
#include <AudioToolbox/AudioToolbox.h>
#include <math.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define RATE 48000.0
#define SLOTS 3
#define LOOPS 5 // each side is the rendered loop, five times over
#define REV_FRAMES (RATE * 1.8) // one turn at 33 1/3 rpm
#define TAU 6.283185307179586

static float *g_rec[SLOTS];
static uint64_t g_frames[SLOTS];

static _Atomic uint32_t c_slot, c_motor, c_needle, c_hand;
static _Atomic float c_rate = 1.0f;
static _Atomic float c_seek = -1.0f;  // 0..1 along the side, or -1 for none
static _Atomic int64_t c_push;        // hand movement in 1/256 frames
static _Atomic float o_pos, o_angle, o_speed, o_level;

static double s_pos, s_turn, s_speed, s_pending;
static float s_gain, s_thump, s_thump_phase, s_dust, s_hiss;
static uint32_t s_seed = 0x1234567;

static float noise(void) {
    s_seed ^= s_seed << 13; s_seed ^= s_seed >> 17; s_seed ^= s_seed << 5;
    return (float)(int32_t)s_seed / 2147483648.0f;
}

// Windowed sinc. Narrow the passband as the stylus speeds up in either
// direction. Tables are initialized before the audio thread starts.
#define RADIUS 16
#define RESOLUTION 1024
static float kernel[RADIUS * RESOLUTION + 1];

static void prepare_kernel(void) {
    kernel[0] = 1;
    for (int i = 1; i <= RADIUS * RESOLUTION; ++i) {
        double x = (TAU / 2) * i / RESOLUTION;
        kernel[i] = (float)(sin(x) / x);
    }
}

static void read_stereo(const float *rec, uint64_t len, double pos, double speed,
                        float *left, float *right) {
    uint64_t k = (uint64_t)pos;
    float frac = (float)(pos - k);
    float cutoff = (float)(1.0 / fmax(1.0, fabs(speed)));
    uint64_t j = (k % len + len - (RADIUS - 1) % len) % len;
    float a = 0, b = 0, sum = 0;
    for (int i = 1 - RADIUS; i <= RADIUS; ++i) {
        float dist = fabsf(i - frac);
        float x = dist * (RESOLUTION * cutoff);
        int bin = (int)x;
        if (bin >= RADIUS * RESOLUTION) bin = RADIUS * RESOLUTION - 1;
        float sinc = kernel[bin] + (x - bin) * (kernel[bin + 1] - kernel[bin]);
        float u = dist / RADIUS;
        float window = 1 - u * u;
        float w = sinc * window * window * window;
        a += rec[j * 2] * w;
        b += rec[j * 2 + 1] * w;
        sum += w;
        if (++j == len) j = 0;
    }
    *left = a / sum;
    *right = b / sum;
}

static OSStatus render(void *ctx, AudioUnitRenderActionFlags *fl, const AudioTimeStamp *ts,
                       UInt32 bus, UInt32 n, AudioBufferList *io) {
    (void)ctx; (void)fl; (void)ts; (void)bus;
    float *l = io->mBuffers[0].mData, *r = io->mBuffers[1].mData;
    uint32_t slot = c_slot, needle = c_needle, hand = c_hand;
    const float *rec = g_rec[slot];
    uint64_t len = g_frames[slot];
    double side = (double)len * LOOPS;
    double motor = c_motor ? (double)c_rate : 0.0;
    double power = 0;
    float seek = atomic_exchange(&c_seek, -1.0f);
    static float last_l, last_r, old_l, old_r, fade;
    static uint32_t previous_slot;
    if (seek >= 0.0f || slot != previous_slot) {
        old_l = last_l;
        old_r = last_r;
        fade = 1;
        previous_slot = slot;
        s_gain = 0;
        s_pos = seek >= 0.0f ? seek * side : 0;
        s_thump = seek >= 0.0f ? 0.056f : 0;
        s_thump_phase = 0;
    }
    s_pending += (double)atomic_exchange(&c_push, 0) / 256.0;
    if (!hand) s_pending = 0;

    for (UInt32 i = 0; i < n; i++) {
        if (hand) {
            s_speed += (s_pending / 960.0 - s_speed) * 0.005;
            s_pending -= s_speed;
        } else {
            s_speed += (motor - s_speed) * 0.00009;
        }
        s_turn = fmod(s_turn + s_speed / REV_FRAMES, 1.0);
        s_gain += ((needle ? 1.0f : 0.0f) - s_gain) * 0.004f;
        float a = 0, b = 0;
        if (needle || s_gain > 0.00001f) s_pos = fmax(0, fmin(side, s_pos + s_speed));
        if (rec && len > 1 && s_pos < side && s_gain > 0.00001f) {
            read_stereo(rec, len, s_pos, s_speed, &a, &b);
        }
        float v = (float)fmin(1.0, fabs(s_speed)); // a stopped record is silent
        s_hiss += (noise() - s_hiss) * 0.2f;
        if (noise() > 0.99992f) s_dust = noise() * 0.018f;
        s_dust *= 0.86f;
        float grit = (s_hiss * 0.0025f + s_dust) * v;
        if (s_thump > 0.000001f) s_thump_phase += (float)(TAU * 64.0 / RATE);
        s_thump *= 0.9988f;
        if (s_thump < 0.000001f) s_thump = 0;
        float th = s_thump ? sinf(s_thump_phase) * s_thump : 0;
        float m = fminf(1.0f, v * 4.0f);
        // Ease into the runout and silence a hand pushing beyond the lead-in.
        m *= (float)fmin(1.0, (side - s_pos) / 480.0);
        if (s_speed < 0) m *= (float)fmin(1.0, s_pos / 480.0);
        float gain = m * s_gain;
        power += (double)(a * a + b * b) * gain * gain;
        fade = fmaxf(0, fade - 1.0f / 192.0f);
        last_l = l[i] = old_l * fade + (a * m * 0.9f + grit) * s_gain + th;
        last_r = r[i] = old_r * fade + (b * m * 0.9f + grit) * s_gain + th;
    }
    if (!hand && motor == 0.0 && s_speed < 0.0005 && s_speed > -0.0005) s_speed = 0;
    o_pos = side > 0 ? (float)(s_pos / side) : 0;
    o_angle = (float)(s_turn * TAU);
    o_speed = (float)s_speed;
    float rms = n ? (float)sqrt(power / (2.0 * n)) : 0;
    o_level = rms > o_level ? rms : o_level * 0.93f + rms * 0.07f; // fast attack, slow release
    return noErr;
}

int32_t tt_load(uint32_t slot, const float *samples, size_t count) {
    if (slot >= SLOTS) return -1;
    g_rec[slot] = malloc(count * sizeof(float));
    if (!g_rec[slot]) return -1;
    memcpy(g_rec[slot], samples, count * sizeof(float));
    g_frames[slot] = count / 2;
    return 0;
}

// Call once, after every record is loaded.
int32_t tt_open(void) {
    prepare_kernel();
    AudioComponentDescription d = {kAudioUnitType_Output, kAudioUnitSubType_DefaultOutput,
                                   kAudioUnitManufacturer_Apple, 0, 0};
    AudioComponent comp = AudioComponentFindNext(NULL, &d);
    AudioUnit unit;
    OSStatus e;
    if (!comp) return -1;
    if ((e = AudioComponentInstanceNew(comp, &unit))) return e;
    AudioStreamBasicDescription f = {
        RATE, kAudioFormatLinearPCM,
        kAudioFormatFlagsNativeFloatPacked | kAudioFormatFlagIsNonInterleaved, 4, 1, 4, 2, 32, 0};
    AURenderCallbackStruct cb = {render, NULL};
    if ((e = AudioUnitSetProperty(unit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &f, sizeof f))) return e;
    if ((e = AudioUnitSetProperty(unit, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &cb, sizeof cb))) return e;
    if ((e = AudioUnitInitialize(unit))) return e;
    return AudioOutputUnitStart(unit);
}

void tt_select(uint32_t slot) { if (slot < SLOTS) c_slot = slot; }
void tt_motor(uint32_t on) { c_motor = on; }
void tt_rate(float rate) { c_rate = rate; }
void tt_drop(float pos) { c_seek = pos; c_needle = 1; }
void tt_lift(void) { c_needle = 0; }
void tt_hand(uint32_t on) { c_hand = on; }
void tt_push(float rad) { atomic_fetch_add(&c_push, (int64_t)(rad / TAU * REV_FRAMES * 256.0)); }
float tt_pos(void) { return o_pos; }
float tt_angle(void) { return o_angle; }
float tt_speed(void) { return o_speed; }
float tt_level(void) { return o_level; }
