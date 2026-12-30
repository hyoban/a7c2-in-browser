#ifndef RAW_CODEC_H
#define RAW_CODEC_H
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// Software model of the RAW pixel producer upstream of RecordStill.
// Inputs are little-endian 14-bit GRBG samples in 16-bit containers.
static const uint16_t tone_curve[] = {1026*4, 2048*4, 3072*4, 3964*4};

static void make_curve(uint16_t *lut) {
    unsigned value = 0, segment = 0, index = 0;
    for (unsigned code = 0; code < 2048; code++) {
        if (segment < 4 && code * 8 == tone_curve[segment]) segment++;
        unsigned end = value + (1u << segment);
        while (index < end && index < 16384) lut[index++] = code;
        value += 2u << segment;
    }
}

// A 32-pixel run holds two independent 128-bit same-colour blocks.
static void arw2(const uint16_t *row, unsigned samples, const uint16_t *lut, uint8_t *out) {
    for (unsigned x = 0; x < samples; x += 32) {
        for (unsigned parity = 0; parity < 2; parity++) {
            unsigned lo = 2048, hi = 0, min = 0, max = 0;
            uint16_t codes[16];
            for (unsigned i = 0; i < 16; i++) {
                unsigned v = lut[row[x + parity + i*2] & 16383];
                codes[i] = v;
                if (v < lo) { lo = v; min = i; }
                if (v > hi) { hi = v; max = i; }
            }
            if (min == max) min = 1;
            unsigned shift = 0;
            while ((128u << shift) <= hi - lo) shift++;
            unsigned bits = hi | lo << 11 | max << 22 | min << 26;
            for (unsigned i = 0; i < 3; i++, bits >>= 8) *out++ = bits;
            unsigned used = 6;
            for (unsigned i = 0; i < 16; i++) {
                if (i == min || i == max) continue;
                unsigned delta = (codes[i] - lo + ((1u << shift) >> 1)) >> shift;
                bits |= (delta > 127 ? 127 : delta) << used;
                used += 7;
                if (used >= 8) { *out++ = bits; bits >>= 8; used -= 8; }
            }
        }
    }
}

struct predictor { int above[4]; unsigned bits, used; };
static inline void emit(uint8_t **out, uint8_t byte) {
    *(*out)++ = byte;
    if (byte == 255) *(*out)++ = 0;
}

// SOF3, predictor 1, one component per position in a GRBG cell.
// Category zero takes one bit. Categories 1..14 have five-bit codes.
static uint8_t *lossless(struct predictor *p, const uint16_t *rows, unsigned width, uint8_t *out) {
    int prev[4];
    memcpy(prev, p->above, sizeof(prev));
    unsigned bits = p->bits, used = p->used;
    for (unsigned x = 0; x < width; x += 2) {
        for (unsigned c = 0; c < 4; c++) {
            int v = rows[x + (c & 1) + (c >= 2 ? width : 0)] & 16383;
            int diff = v - prev[c];
            prev[c] = v;
            if (!x) p->above[c] = v;
            if (!diff) { bits <<= 1; used++; }
            else {
                unsigned n = 32 - __builtin_clz((unsigned)abs(diff));
                unsigned amplitude = diff > 0 ? (unsigned)diff : (1u << n) + diff - 1;
                bits = (bits << (5+n)) | ((15+n) << n) | amplitude;
                used += 5+n;
            }
            while (used >= 8) { used -= 8; emit(&out, bits >> used); }
        }
    }
    p->bits = bits;
    p->used = used;
    return out;
}

static int raw_strip(FILE *src, FILE *dst, unsigned width, unsigned height, unsigned type) {
    if (!width || !height || width > 7008 || height > 4672 || (width|height)&1 ||
        (type == 5 && width % 32) || type == 1 || type > 5) return -1;
    unsigned w = width/2, h = height/2;
    uint8_t sof[] = {
        255,216, 255,195,0,20,14, h>>8,h,w>>8,w,4,
        1,17,0, 2,17,0, 3,17,0, 4,17,0,
        255,196,0,34,0, 1,0,0,0,14,0,0,0,0,0,0,0,0,0,0,0,
        0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,
        255,218,0,14,4, 1,0,2,0,3,0,4,0,1,0,0
    };
    struct predictor p = {{8192,8192,8192,8192},0,0};
    int rc = -1;
    // A difference takes at most 19 bits before byte stuffing.
    uint8_t *buf = malloc(16*width + 32768 + 16);
    if (!buf) return -1;
    uint16_t *pair = (void *)buf, *lut = pair + 2*width;
    uint8_t *encoded = (void *)(lut + 16384);
    if (type == 5) make_curve(lut);
    else if (type && fwrite(sof,1,sizeof(sof),dst) != sizeof(sof)) goto done;
    for (unsigned y = 0; y < height; y += 2) {
        if (fread(pair,1,width*4,src) != width*4) goto done;
        if (type == 5) {
            arw2(pair, width*2, lut, encoded);
            if (fwrite(encoded,1,width*2,dst) != width*2) goto done;
        } else if (type) {
            uint8_t *end = lossless(&p, pair, width, encoded);
            if (y+2 == height) {
                if (p.used) emit(&end, (p.bits << (8-p.used)) | ((1u << (8-p.used))-1));
                *end++ = 255;
                *end++ = 217;
            }
            size_t n = end - encoded;
            if (fwrite(encoded,1,n,dst) != n) goto done;
        } else if (fwrite(pair,1,width*4,dst) != width*4) goto done;
    }
    if (fgetc(src) == EOF && !ferror(src)) rc = 0;
done:
    free(buf);
    return rc;
}
#endif
