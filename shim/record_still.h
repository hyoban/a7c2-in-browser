#ifndef RECORD_STILL_H
#define RECORD_STILL_H
#include <stdint.h>
#include <stdio.h>
struct exposure {
    uint32_t width, height, type, preview_bytes, shutter[2], iso;
    int32_t bias;
    uint32_t aperture, focal, equivalent;
    char date[20], lens[68];
    uint8_t size, quality, heif, reserved;
    uint16_t image_width, image_height;
    uint32_t available;
    uint32_t number, image_bytes, mode, thumb_bytes;
};
_Static_assert(sizeof(struct exposure) == 160, "RAW sensor ABI");
struct area { uint32_t handle, offset, bytes, unit; };
struct raw_info { struct area area[21]; };
struct still_result {
    unsigned length, companion, callbacks, finished, shares, releases, refs;
};
int native_record(const struct exposure *, FILE *, FILE *, unsigned, unsigned, struct still_result *);
#endif
