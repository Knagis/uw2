/* WebAssembly wrapper around Nuked-OPL3 (opl3.c and opl3.h beside it, unmodified). It is compiled into the library, and
 * like it under the LGPL, version 2.1 or later. How to build: ../README.md.
 *
 * One chip instance per wasm instance, statically allocated: no malloc, no libc, no imports. The host (Node script or
 * AudioWorkletProcessor) calls the exports below and reads samples out of the exported linear memory.
 * OPL3 in OPL2-compatible mode (NEW bit clear): every channel goes to both outputs; we return the LEFT output only. */
#include <stddef.h>
#include <stdint.h>
#include "opl3.h"

#define EXPORT(name) __attribute__((export_name(#name)))
#define MAX_FRAMES 4096

static opl3_chip chip;
static int16_t pcm16[MAX_FRAMES];
static float pcm32[MAX_FRAMES];

/* The two libc functions clang may call. no_builtin keeps the optimiser from turning the loops back into calls to
 * memset/memcpy (which would recurse). */
__attribute__((no_builtin("memset"))) void *memset(void *dst, int c, size_t n) {
    unsigned char *d = dst;
    while (n--) *d++ = (unsigned char)c;
    return dst;
}
__attribute__((no_builtin("memcpy"))) void *memcpy(void *dst, const void *src, size_t n) {
    unsigned char *d = dst;
    const unsigned char *s = src;
    while (n--) *d++ = *s++;
    return dst;
}

EXPORT(uw2_max_frames) uint32_t uw2_max_frames(void) { return MAX_FRAMES; }
EXPORT(uw2_pcm16) int16_t *uw2_pcm16(void) { return pcm16; }
EXPORT(uw2_pcm32) float *uw2_pcm32(void) { return pcm32; }
EXPORT(uw2_chip_size) uint32_t uw2_chip_size(void) { return sizeof(opl3_chip); }

/* rate: output rate for the *_resampled functions (49716 = native, no interpolation). */
EXPORT(uw2_reset) void uw2_reset(uint32_t rate) { OPL3_Reset(&chip, rate); }
EXPORT(uw2_write) void uw2_write(uint32_t reg, uint32_t v) { OPL3_WriteReg(&chip, (uint16_t)(reg & 0x1FF), (uint8_t)v); }

/* n frames at the native 49716 Hz into pcm16 (left channel). Returns frames written. */
EXPORT(uw2_generate) uint32_t uw2_generate(uint32_t n) {
    int16_t buf[4];
    if (n > MAX_FRAMES) n = MAX_FRAMES;
    for (uint32_t i = 0; i < n; i++) { OPL3_Generate(&chip, buf); pcm16[i] = buf[0]; }
    return n;
}

/* n frames at the rate given to uw2_reset, through Nuked's linear-interpolating resampler, into pcm16. */
EXPORT(uw2_generate_resampled) uint32_t uw2_generate_resampled(uint32_t n) {
    int16_t buf[4];
    if (n > MAX_FRAMES) n = MAX_FRAMES;
    for (uint32_t i = 0; i < n; i++) { OPL3_GenerateResampled(&chip, buf); pcm16[i] = buf[0]; }
    return n;
}

/* Float output for the AudioWorklet: n frames written to pcm32 starting at frame `off` (so one 128-frame render
 * quantum can be filled in pieces split at register-write timestamps). resampled=0: native rate; 1: Nuked resampler. */
EXPORT(uw2_render_f32) uint32_t uw2_render_f32(uint32_t off, uint32_t n, uint32_t resampled) {
    int16_t buf[4];
    if (off > MAX_FRAMES) return 0;
    if (n > MAX_FRAMES - off) n = MAX_FRAMES - off;
    float *o = pcm32 + off;
    if (resampled)
        for (uint32_t i = 0; i < n; i++) { OPL3_GenerateResampled(&chip, buf); o[i] = buf[0] * (1.0f / 32768.0f); }
    else
        for (uint32_t i = 0; i < n; i++) { OPL3_Generate(&chip, buf); o[i] = buf[0] * (1.0f / 32768.0f); }
    return n;
}
