#ifndef STILL_DMM_H
#define STILL_DMM_H
#include <stdint.h>
#include <string.h>

// Capture-local handle namespace. The owner pins memory until all borrowed
// references AND both native completion functions have returned.
enum role { COMMON=1, CONTROL, PREVIEW, PIXELS, THUMB, RAW_HEADER, RAW_AUX,
            IMG_META, IMG_MAIN, IMG_THUMB, IMG_HEADER, IMG_AUX, IMG_EXTRA, HIF_AUX, HIF_PREVIEW, ROLES };
_Static_assert(ROLES <= 16, "DMM token reserves four role bits");
struct span { uint8_t *cpu; uint32_t capacity, unit, refs; };
struct pool {
    struct span spans[ROLES];
    uint64_t mapbase;
    unsigned generation, shares, releases, allocations;
};
static unsigned token(const struct pool *p, unsigned role) {
    return 0x69000000u | (p->generation << 4) | role;
}
static unsigned outstanding(const struct pool *p) {
    unsigned n = 0;
    for (unsigned i=1; i<ROLES; i++) n += p->spans[i].refs;
    return n;
}
static int reserve(struct pool *p, unsigned op, unsigned unit, unsigned handle,
                   unsigned option, uint8_t *reply) {
    unsigned i = handle & 15;
    if (op == 0x20) {
        if (handle || option != 1) return -1;
        for (i=1; i<ROLES; ++i)
            if (unit != 1 && p->spans[i].unit == unit && p->spans[i].cpu) break;
        if (i == ROLES || p->spans[i].refs) return -1;
        handle = token(p, i);
    } else if (!i || i >= ROLES || token(p,i) != handle || !p->spans[i].refs) return -1;
    struct span *s = &p->spans[i];
    switch (op) {
    case 0x20: s->refs++; p->allocations++; break;
    case 0x21:
        if (unit != s->unit || option != 1 || s->refs >= 255) return -1;
        s->refs++; p->shares++; break;
    case 0x23:
        if (option != 2) return -1;
        s->refs--; p->releases++; break;
    case 0x28: case 0x2a:
        if (option) return -1;
        break;
    default: return -1;
    }
    memcpy(reply+12, &handle, 4);
    if (op != 0x23) {
        uint64_t alias = (uintptr_t)s->cpu - p->mapbase;
        reply[8] = 1;
        memcpy(reply+16, &s->unit, 4);
        memcpy(reply+24, &alias, 8);
        memcpy(reply+32, &s->capacity, 4);
    }
    return 0;
}
static void *resolve_alias(struct pool *p, uintptr_t address, unsigned bytes) {
    for (unsigned i=1; i<ROLES; i++) {
        struct span *s = &p->spans[i];
        uintptr_t offset = address - ((uintptr_t)s->cpu - p->mapbase);
        if (s->refs && offset <= s->capacity && bytes <= s->capacity-offset)
            return s->cpu + offset;
    }
    return NULL;
}
#endif
