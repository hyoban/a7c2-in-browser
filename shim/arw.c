#define _GNU_SOURCE
#include <dlfcn.h>
#include "raw_codec.h"

#include "record_still.h"

struct field { uint32_t tag, type, count, reserved; const void *value; };
_Static_assert(sizeof(struct field) == 24, "libmpr ABI");

#define LONG(id, v) {id,4,1,0,&(uint32_t){v}}
#define SHORT(id, v) {id,3,1,0,&(uint16_t){v}}
#define TEXT(id, s) {id,2,strlen(s)+1,0,s}
#define ARRAY(id, t, a) {id,t,sizeof(a)/sizeof((a)[0]),0,a}
#define RATIONAL(id, n, d) {id,5,1,0,(unsigned[]){n,d}}

// RecordStill calls _check_error before handing the job to its workers.
// Describe real spans in the open staging file. These handles are local to
// this synchronous check, never passed to the asynchronous DMM services.
static int check_record(const struct raw_info *raw) {
    int (*check)(void *, const void *) = dlsym(RTLD_DEFAULT,
        "_ZN3mpr11stillrecord12_check_errorEPNS_18recordStillParam_tERKNS_18recordStillInParamE");
    Dl_info info;
    if (!check || !dladdr((void *)check, &info) ||
        (void *)check != (unsigned char *)info.dli_fbase + 0xe3938) return -1;
    // Two 0x588-byte output slots. Only slot zero records RAW (type 2).
    uint32_t params[0xd04/4] = {0};
    params[0x1f4/4] = 2;
    params[(0x20c+0x588)/4] = UINT32_MAX;
    const void *input[0x150/8] = {0};
    input[0x18/8] = raw;
    return check(params, input);
}

// The directory writer and offset setter used by ILCE-7CM2 2.01 libarw.
static int serialize(const struct exposure *e, const struct raw_info *raw_info, uint8_t *out) {
    Dl_info info;
    void *get = dlsym(RTLD_DEFAULT, "_ZN6libarw3getEPN5still8get_if_tEN3mpr10StillImageE");
    if (!get || !dladdr(get, &info)) return -1;
    unsigned char *base = info.dli_fbase;
    if (get != base + 0x2679d0 ||
        memcmp(base + 0x26b86c, "\xfd\x7b\xbb\xa9\xfd\x03\x00\x91", 8) ||
        memcmp(base + 0x26b904, "\xfd\x7b\xbe\xa9\xfd\x03\x00\x91", 8) ||
        memcmp(base + 0x26c260, "\xfd\x7b\xb7\xa9\x42\x3c\x00\x53", 8) ||
        memcmp(base + 0xc4d9c, "\x07\x00\x40\x39\x63\x74\x7e\xd3", 8) ||
        memcmp(base + 0xc7808, "\xfd\x7b\xbd\xa9\xfd\x03\x00\x91", 8)) return -2;
    void (*init)(void *, int, void *, void *, int, int, int, int) = (void *)(base + 0x26b86c);
    int (*write_dir)(void *, struct field *, unsigned) = (void *)(base + 0x26c260);
    void (*set_long)(void *, unsigned, unsigned, unsigned) = (void *)(base + 0xc7808);
    void (*destroy)(void *) = (void *)(base + 0x26b904);

    void (*put_long)(void *, void *, unsigned, unsigned) = (void *)(base + 0xc4d9c);
    const unsigned offsets[] = {8, 512, 1024, 1536, 2048};
    unsigned lossy = e->type == 5;
    uint32_t dims[] = {e->width,e->height};
    uint16_t black[4] = {0}, white[] = {1024,1024,1024,1024}, repeat[] = {2,2};
    uint8_t grbg[] = {1,0,2,1};
    struct field preview[] = {
        LONG(254,1), LONG(256,960), LONG(257,640), SHORT(259,6), SHORT(262,6),
        TEXT(270,"Virtual sensor / sony-a7c2-web"), TEXT(271,"SONY"), TEXT(272,"ILCE-7CM2"),
        SHORT(274,1), SHORT(277,3), TEXT(305,"sony-a7c2-web"), TEXT(306,e->date),
        LONG(330,offsets[1]), LONG(513,0), LONG(514,0), LONG(0x8769,offsets[2])
    };
    struct field raw[] = {
        LONG(254,0), LONG(256,e->width), LONG(257,e->height), SHORT(258,14),
        SHORT(259,lossy ? 32767 : e->type ? 7 : 1), SHORT(262,32803),
        LONG(273,0), SHORT(277,1), LONG(278,e->height), LONG(279,0), SHORT(284,1),
        SHORT(0x7000,lossy ? 2 : e->type ? 4 : 0),
        {0x7010,3,lossy ? 4 : 0,0,tone_curve}, ARRAY(0x7038,4,dims),
        ARRAY(0x7310,3,black), ARRAY(0x7313,3,white), ARRAY(33421,3,repeat), ARRAY(33422,1,grbg)
    };
    struct field exif[] = {
        {0x829a,5,1,0,e->shutter}, RATIONAL(0x829d,e->aperture,100),
        SHORT(0x8827,e->iso > 65535 ? 65535 : e->iso), SHORT(0x8830,3), LONG(0x8833,e->iso),
        TEXT(0x9003,e->date), {0x9204,10,1,0,(int[]){e->bias,6}}, RATIONAL(0x920a,e->focal,1),
        LONG(0xa002,e->width), LONG(0xa003,e->height), SHORT(0xa405,e->equivalent), TEXT(0xa434,e->lens)
    };
    if (!e->lens[0]) exif[1].count = exif[7].count = exif[10].count = exif[11].count = 0;
    struct field thumb[] = {
        LONG(254,1), LONG(256,160), LONG(257,106), SHORT(259,6), SHORT(262,6),
        SHORT(277,3), LONG(513,0), LONG(514,0)
    };
    struct field *dirs[] = {preview, raw, exif, thumb};
    unsigned counts[] = {sizeof(preview)/sizeof(*preview), sizeof(raw)/sizeof(*raw),
                         sizeof(exif)/sizeof(*exif), sizeof(thumb)/sizeof(*thumb)};
    memcpy(out, "II\x2a\0\x08\0\0\0", 8);
    for (unsigned d = 0; d < 4; d++) {
        uint64_t context[64] = {0};
        init(context, 1, out, out + offsets[d], 2, 1, 0, 0);
        int n = write_dir(context, dirs[d], counts[d]);
        if (n > 0 && (d == 0 || d == 3)) {
            const struct area *jpeg = &raw_info->area[d ? 9 : 17];
            set_long(context, 513, 0, jpeg->offset);
            set_long(context, 514, 0, jpeg->bytes);
            // Link the embedded thumbnail as IFD1 after the preview.
            if (!d && context[8]) put_long((void *)context[5], (void *)context[8], offsets[3], 0);
        } else if (n > 0 && d == 1) {
            set_long(context, 273, 0, raw_info->area[18].offset);
            set_long(context, 279, 0, raw_info->area[18].bytes);
        }
        destroy(context);
        if (n <= 0 || (unsigned)n > offsets[d+1] - offsets[d]) return -7;
    }
    return 0;
}

static int record_raw(FILE *src, FILE *dst, struct still_result *out) {
    struct exposure e;
    if (fread(&e,1,sizeof(e),src) != sizeof(e) || !e.width || !e.height ||
        e.date[19] || e.lens[67] || e.thumb_bytes > 65536 || !e.shutter[1] ||
        (e.mode != 2 && e.preview_bytes < 4) || e.preview_bytes > 2*1024*1024) return -3;
    if (e.mode == 2) {
        if (e.preview_bytes || !e.image_bytes || e.thumb_bytes < 4) return -3;
        return native_record(&e,src,dst,0,0,out);
    }
    unsigned strip = (2048 + e.preview_bytes + e.thumb_bytes + 4095) & ~4095u;
    uint8_t buf[4096] = {0};
    if (fwrite(buf,1,2048,dst) != 2048) return -4;
    for (unsigned remaining = e.preview_bytes + e.thumb_bytes; remaining;) {
        unsigned n = remaining > sizeof(buf) ? sizeof(buf) : remaining;
        if (fread(buf,1,n,src) != n || fwrite(buf,1,n,dst) != n) return -4;
        remaining -= n;
    }
    memset(buf,0,sizeof(buf));
    unsigned pad = strip - 2048 - e.preview_bytes - e.thumb_bytes;
    if (fwrite(buf,1,pad,dst) != pad || raw_strip(src,dst,e.width,e.height,e.type)) return -5;
    long end = ftell(dst);
    if (end <= strip || end > 160*1024*1024) return -6;
    if (fflush(dst)) return -9;
    unsigned handle = fileno(dst);
    const struct raw_info raw = {.area = {
        [9] = {handle, 2048+e.preview_bytes, e.thumb_bytes, 1},
        [17] = {handle, 2048, e.preview_bytes, 1},
        [18] = {handle, strip, end-strip, 1}
    }};
    int check = check_record(&raw);
    if (check) return -100 + check;
    // Reserve room for native headers, padding and two FAT chains. Near
    // capacity, stage the compact file for the usual exact space check.
    if (e.mode == 1 && (uint64_t)end + e.image_bytes + 1024*1024 <= e.available) {
        int status = native_record(&e,dst,dst,strip,end-strip,out);
        // A filename conflict consumes the reservation before any submission.
        // Never retry after handing buffers to the asynchronous writer.
        if (status != -25) return status;
    }
    int rc = serialize(&e,&raw,buf);
    if (rc) return rc;
    if (fseek(dst,0,SEEK_SET) || fwrite(buf,1,2048,dst) != 2048) return -9;
    out->length = end;
    return 0;
}

void arw_record(unsigned seq) {
    FILE *src = fopen("/tmp/keybus/arw_request", "rb");
    FILE *dst = fopen("/tmp/keybus/arw_output", "r+b");
    struct still_result out = {0};
    int rc = src && dst ? record_raw(src,dst,&out) : -8;
    if (src) fclose(src);
    if (dst && fclose(dst)) rc = -11;
    FILE *ack = fopen("/tmp/keybus/arw_ack", "w");
    if (ack) {
        fprintf(ack, "%u %d %u %u %u %u %u %u %u\n", seq, rc, out.length, out.companion,
                out.callbacks, out.finished, out.shares, out.releases, out.refs);
        fclose(ack);
    }
}
