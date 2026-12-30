#define _GNU_SOURCE
#include <dlfcn.h>
#include <pthread.h>
#include <stdint.h>
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

// Let MediaMount select the drive. Never claim success for a failed mount.
static unsigned char sd_drive;
static int mounted(unsigned char drive) {
    unsigned (*mask)(void) = dlsym(RTLD_NEXT, "Fsys_GetMountDrives");
    return drive >= 'A' && drive <= 'Z' && mask && (mask() & (1u << (drive - 'A')));
}

int Fsys_Mount(const char *path, unsigned flags, char *drive, const void *extra) {
    int (*mount)(const char *, unsigned, char *, const void *) = dlsym(RTLD_NEXT, "Fsys_Mount");
    int rc = mount(path, flags, drive, extra);
    if (!strcmp(path, "/nondev/rm2") || !strcmp(path, "/dev/mmca")) {
        if (!rc && drive && mounted(*drive)) {
            __atomic_store_n(&sd_drive, *drive, __ATOMIC_RELEASE);
        }
        fprintf(stderr, "[sd] mount %s rc=%x drive=%d\n", path, rc, __atomic_load_n(&sd_drive, __ATOMIC_ACQUIRE));
    }
    return rc;
}

int Fsys_Unmount(unsigned char drive, unsigned flags) {
    int (*unmount)(unsigned char, unsigned) = dlsym(RTLD_NEXT, "Fsys_Unmount");
    int rc = unmount(drive, flags);
    if (!rc && !mounted(drive)) __atomic_compare_exchange_n(&sd_drive, &drive, 0, 0, __ATOMIC_RELEASE, __ATOMIC_RELAXED);
    fprintf(stderr, "[sd] unmount rc=%x\n", rc);
    return rc;
}

static int (*mk)(const char *);
static int (*remove_file)(const char *);
static int (*open_file)(const char *, uint64_t *, unsigned);
static int (*write_file)(uint64_t, const void *, int);
static int (*read_file)(uint64_t, void *, int);
static int (*close_file)(uint64_t);

static int (*set_attrs)(const char *, unsigned);
static int (*set_time)(uint64_t, const uint16_t *);

static unsigned still_number(const char *path);
static void invalidate_thumbnail(unsigned number);

static int sync_file(char drive, const char *action, const char *path, unsigned date, unsigned time) {
    const char *name = strrchr(path, '/');
    if (!name || !name[1] || strstr(path, "..") ||
        strspn(name + 1, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-") != strlen(name + 1))
        return -1;
    char target[128], source[144];
    snprintf(target, sizeof(target), "%c:%s", drive, path);
    snprintf(source, sizeof(source), "/tmp/sdcard%s", path);
    char dir[64];
    snprintf(dir, sizeof(dir), "%c:%.*s", drive, (int)(name - path), path);
    if (strcmp(dir + 2, "/DCIM/100MSDCF") && strcmp(dir + 2, "/PRIVATE/M4ROOT/CLIP")) return -1;
    // Replacing a JPEG can preserve both its filename and byte length.
    unsigned number = still_number(target);
    if (number) invalidate_thumbnail(number);
    if (!strcmp(action, "del")) return remove_file(target);
    int protect = !strcmp(action, "putro");
    if (strcmp(action, "put") && !protect) return -1;
    FILE *src = fopen(source, "rb");
    if (!src) return -1;
    for (char *p = dir + 3; *p; ++p) {
        if (*p != '/') continue;
        *p = 0;
        mk(dir);
        *p = '/';
    }
    mk(dir);
    uint64_t h = 0;
    int rc = open_file(target, &h, 0xf);
    unsigned char buf[65536], header[4] = {0};
    size_t total = 0;
    if (!rc) {
        size_t n;
        while ((n = fread(buf, 1, sizeof(buf), src))) {
            if (!total) memcpy(header, buf, n < 4 ? n : 4);
            if (write_file(h, buf, n) != (int)n) { rc = -1; break; }
            total += n;
        }
        if (!rc && set_time && date && date <= UINT16_MAX && time <= UINT16_MAX) {
            // Fsys creation, modification and access stamps for SIDB.
            uint16_t stamp[11] = {date, time, date, time, date, 0xffff, 0, 0xffff, 0, 0xffff, 0xffff};
            if (set_time(h, stamp)) fprintf(stderr, "[sd] cannot set timestamp for %s\n", target);
        }
        if (close_file(h) || ferror(src) || !total) rc = -1;
        if (rc) remove_file(target);
    }
    fclose(src);
    if (rc) return rc;
    // Reopen through Sony's FAT driver before acknowledging the copy.
    if (open_file(target, &h, 1)) return -1;
    int n = total < 4 ? total : 4;
    if (read_file(h, buf, n) != n || memcmp(header, buf, n)) rc = -1;
    if (close_file(h)) rc = -1;
    if (!rc && protect) rc = set_attrs ? set_attrs(target, 0x21) : -1;
    fprintf(stderr, "[sd] readback %s bytes=%zu header=%02x%02x rc=%x\n", target, total, header[0], header[1], rc);
    return rc;
}

// Firmware 2.01 MPR repairInParam. The cancellation flag outlives the
// asynchronous operation. Use a separate request ID from the startup scan.
#define SD_RESCAN 0x7c200001u
static _Atomic int index_ready;
static _Atomic int scan_pending;
static _Atomic unsigned scan_seq;
void sd_index_completed(void);

int _ZN3mpr13SetIssueEventENS_5EVTIDEPvm(unsigned event, void *data, size_t size) {
    int (*send)(unsigned, void *, size_t) = dlsym(RTLD_NEXT, "_ZN3mpr13SetIssueEventENS_5EVTIDEPvm");
    const uint32_t *p = data;
    int sd = data && size >= 16 && p[3] == 0x1000;
    int completion = sd && event == 0x1028;
    unsigned request = completion ? p[1] : 0;
    unsigned error = completion ? p[2] : 0;
    if (sd && event == 0x1026) index_ready = 0;
    int rc = send(event, data, size);
    if (completion) {
        fprintf(stderr, "[sd] index request=%x result=%x dispatch=%x\n", request, error, rc);
        if (request == SD_RESCAN) {
            FILE *ack = fopen("/tmp/keybus/sd_indexed", "w");
            if (ack) {
                fprintf(ack, "%u %s\n", (unsigned)scan_seq, error || rc ? "error" : "ok");
                fclose(ack);
            }
            scan_pending = 0;
        }
        else if (!error) {
            index_ready = 1;
            sd_index_completed();
        }
    }
    return rc;
}

static int refresh_index(void) {
    static unsigned char cancel;
    const struct {
        uint32_t command, request, media, mode, mask;
        unsigned char *cancel;
    } params = { 0x5a, SD_RESCAN, 0x1000, 0, UINT32_MAX, &cancel };
    int (*repair)(const void *) = dlsym(RTLD_DEFAULT, "_ZN3mpr6RepairERKNS_13repairInParamE");
    if (!repair) return -1;
    cancel = 0;
    scan_pending = 1;
    int rc = repair(&params);
    if (rc) scan_pending = 0;
    return rc;
}

void service_playback(void);

// Use disjoint JPEG, HIF and ARW cache keys for each DCF number.
static unsigned still_number(const char *path) {
    char drive = __atomic_load_n(&sd_drive, __ATOMIC_ACQUIRE);
    unsigned number;
    char expected[48];
    if (!drive || !path || sscanf(path, "%*c:/DCIM/100MSDCF/DSC%5u", &number) != 1) return 0;
    if (!number) return 0;
    snprintf(expected, sizeof(expected), "%c:/DCIM/100MSDCF/DSC%05u.JPG", drive, number);
    if (!strcmp(path, expected)) return number;
    snprintf(expected, sizeof(expected), "%c:/DCIM/100MSDCF/DSC%05u.HIF", drive, number);
    if (!strcmp(path, expected)) return number + 100000;
    snprintf(expected, sizeof(expected), "%c:/DCIM/100MSDCF/DSC%05u.ARW", drive, number);
    return !strcmp(path, expected) ? number + 200000 : 0;
}

static _Atomic unsigned displayed, displayed_id;
static _Atomic unsigned format_revision, formatted;
static _Atomic unsigned rating_revision, rating_id, rating_key, rating_stars;

static unsigned host_revision(void) {
    FILE *f = fopen("/tmp/keybus/sd_ready", "r");
    if (!f) return 0;
    unsigned n = 0;
    if (fscanf(f, "%u", &n) != 1) n = 0;
    fclose(f);
    return n;
}

unsigned sd_edit_revision(int rating) {
    if (scan_pending || !index_ready || !mounted(__atomic_load_n(&sd_drive, __ATOMIC_ACQUIRE))) return 0;
    if (rating && !displayed) return 0;
    return host_revision();
}

void sd_begin_format(unsigned revision) {
    formatted = 0;
    format_revision = revision;
}

// The virtual slot lacks the hardware device-name provider. Only supply
// our device to the confirmed slot-zero sequence after its real unmount.
int Fsys_FormatV2(char *params, void *extra) {
    int (*fn)(char *, void *) = dlsym(RTLD_NEXT, "Fsys_FormatV2");
    unsigned rev = format_revision;
    if (!fn) return -1;
    if (!rev) return fn(params, extra);
    if (!params || *params || __atomic_load_n(&sd_drive, __ATOMIC_ACQUIRE)
        || rev != host_revision()) return -1;
    memcpy(params, "/nondev/rm2", sizeof("/nondev/rm2"));
    int complete = params[24];
    int rc = fn(params, extra);
    fprintf(stderr, "[sd] format complete=%d rc=%x\n", complete, rc);
    if (!rc) formatted = rev;
    return rc;
}

void sd_end_format(unsigned rev) {
    format_revision = 0;
    int ok = rev == formatted && rev == host_revision() &&
        mounted(__atomic_load_n(&sd_drive, __ATOMIC_ACQUIRE));
    if (formatted) {
        displayed = 0;
        invalidate_thumbnail(0);
    }
    FILE *f = fopen("/tmp/keybus/sd_format", "w");
    if (f) {
        fprintf(f, "%u %s\n", rev, ok ? "ok" : "failed");
        fclose(f);
    }
}

void sd_begin_rating(unsigned rev, unsigned id, unsigned stars) {
    rating_revision = 0;
    if (!id || id != displayed_id) return;
    rating_id = id;
    rating_stars = stars;
    rating_key = displayed;
    rating_revision = rev;
}

static int set_rating(unsigned id, unsigned stars) {
    int (*set)(unsigned,unsigned,unsigned,int,int,int) =
        dlsym(RTLD_DEFAULT, "_ZN4sidb13PartialUpdateIaEEijjNS_6COL_IDET_bb");
    if (!id || stars > 5 || !set) return -1;
    return set(~0u, id, 11, stars, 0, 1);
}

// Browser JPEGs lack the maker metadata required by mpr's in-file
// editor. Keep the native SIDB rating column and a host metadata copy.
int _ZN3mpr11RatingStillEjjiRN4sidb10recordInfoEb(unsigned media, unsigned id, int stars,
                                                 unsigned char *record, int direct) {
    unsigned rev = rating_revision;
    if (!rev || media != 0x1000 || id != rating_id || (unsigned)stars != rating_stars) {
        int (*fn)(unsigned,unsigned,int,unsigned char *,int) = dlsym(RTLD_NEXT, __func__);
        return fn ? fn(media, id, stars, record, direct) : 4;
    }
    // MPR omits the path for HEIF. Resolve it through the SIDB ID
    // captured by the last successful Fsys read and decode.
    unsigned key = rating_key >= 100000 ? rating_key : still_number((char *)record + 193);
    if (!key || key != rating_key || rev != host_revision() ||
        !atomic_compare_exchange_strong(&rating_revision, &rev, 0)) return 4;
    if (set_rating(id, stars)) return 4;
    FILE *f = fopen("/tmp/keybus/sd_rating", "w");
    if (!f) return 4;
    fprintf(f, "%u %u %d\n", rev, key, stars);
    return fclose(f) ? 4 : 0;
}

// Virtual ARW files store a bounded JPEG in IFD0. Read it through the
// selected Fsys handle without copying the Bayer strip into the VM mailbox.
static int raw_preview(uint64_t h, FILE *dst, unsigned char *buf, unsigned *bytes) {
    const unsigned char tiff[] = {'I', 'I', 42, 0, 8, 0, 0, 0};
    const unsigned char one_long[] = {4, 0, 1, 0, 0, 0};
    if (read_file(h, buf, 2048) != 2048 || memcmp(buf, tiff, sizeof(tiff))) return -1;
    unsigned count = buf[8] | buf[9] << 8;
    if (count > (2048 - 14) / 12) return -1;
    uint32_t start = 0, length = 0;
    for (unsigned i = 0; i < count; i++) {
        const unsigned char *entry = buf + 10 + i * 12;
        if (memcmp(entry + 2, one_long, sizeof(one_long))) continue;
        unsigned tag = entry[0] | entry[1] << 8;
        if (tag == 513) memcpy(&start, entry + 8, 4);
        if (tag == 514) memcpy(&length, entry + 8, 4);
    }
    if (start < 2048 || start > 4*1024*1024 || length < 4 || length > 2 * 1024 * 1024) return -1;
    for (unsigned skip=start-2048; skip;) {
        unsigned n=skip<65536 ? skip : 65536;
        if (read_file(h,buf,n)!=(int)n) return -1;
        skip-=n;
    }
    while (length) {
        unsigned chunk = length < 65536 ? length : 65536;
        if (read_file(h, buf, chunk) != (int)chunk || fwrite(buf, 1, chunk, dst) != chunk) return -1;
        *bytes += chunk;
        length -= chunk;
    }
    return 0;
}

// Read the exact file selected by the native playback sequence.
int sd_display_still(const char *path, unsigned *stars, unsigned sidb) {
    displayed = 0;
    static unsigned serial;
    unsigned number = still_number(path);
    if (!number) return 0;
    uint64_t h = 0;
    if (open_file(path, &h, 1)) return 0;
    FILE *dst = fopen("/tmp/keybus/sd_frame.jpg", "wb");
    unsigned char buf[65536];
    int n = 0;
    unsigned bytes = 0;
    if (dst && number >= 200000) {
        n = raw_preview(h, dst, buf, &bytes);
        if (fclose(dst)) n = -1;
    } else if (dst) {
        while ((n = read_file(h, buf, sizeof(buf))) > 0) {
            if (fwrite(buf, 1, n, dst) != (size_t)n) break;
            bytes += n;
        }
        if (fclose(dst)) n = -1;
    }
    if (close_file(h) || n || !bytes) return 0;
    FILE *ready = fopen("/tmp/keybus/sd_frame_id", "w");
    if (!ready) return 0;
    fprintf(ready, "%u %u\n", ++serial, number);
    if (fclose(ready)) return 0;
    // Never tell the playback model that a failed decode succeeded.
    for (int i = 0; i < 150; ++i) {
        usleep(10000);
        FILE *ack = fopen("/tmp/keybus/sd_decoded", "r");
        if (!ack) continue;
        unsigned token, ok;
        unsigned revision = 0;
        int fields = fscanf(ack, "%u %u %u %u", &token, &ok, stars, &revision);
        fclose(ack);
        if (fields >= 2 && token == serial) {
            fprintf(stderr, "[sd] playback %s bytes=%u decoded=%u\n", path, bytes, ok);
            if (ok == 1) {
                displayed_id = sidb;
                displayed = number;
                // A rebuilt volume assigns fresh SIDB IDs. Restore explicit
                // ratings only for the file just resolved and decoded by MPR.
                if (fields == 4 && revision && revision == sd_edit_revision(1)) {
                    int rc = set_rating(sidb, *stars);
                    fprintf(stderr, "[sd] rating restore key=%u sidb=%u stars=%u rc=%d\n",
                            number, sidb, *stars, rc);
                }
            }
            return ok == 1;
        }
    }
    return 0;
}

// Keep two 30-image pages of decoded pixels (~2.2 MiB). Only the SD
// worker populates entries. Fsys still selects and opens every file.
#define THUMB_SLOTS 60
static struct {
    _Atomic unsigned number;
    unsigned bytes;
    uint64_t used;
    uint16_t pixels[160 * 120];
} thumbs[THUMB_SLOTS];

static void invalidate_thumbnail(unsigned number) {
    for (unsigned i = 0; i < THUMB_SLOTS; ++i) {
        if (!number || thumbs[i].number == number) thumbs[i].number = 0;
    }
}

void arw_record(unsigned seq);
static void *sd_worker(void *arg) {
    void (*update)(int) = dlsym(RTLD_DEFAULT, "sd_update_port");
    mk = dlsym(RTLD_DEFAULT, "Fsys_Mkdir");
    remove_file = dlsym(RTLD_NEXT, "Fsys_Remove");
    open_file = dlsym(RTLD_NEXT, "Fsys_Open");
    write_file = dlsym(RTLD_DEFAULT, "Fsys_Write");
    read_file = dlsym(RTLD_DEFAULT, "Fsys_Read");
    set_attrs = dlsym(RTLD_NEXT, "Fsys_Chmod");
    set_time = dlsym(RTLD_DEFAULT, "Fsys_SetFileTime");
    close_file = dlsym(RTLD_DEFAULT, "Fsys_Close");
    if (!update || !mk || !remove_file || !open_file || !write_file || !read_file || !close_file) {
        fprintf(stderr, "[sd] incomplete media service\n");
        return NULL;
    }
    unsigned last = 0;
    char last_drive = 0;
    int inserted = -1, dirty = 0;
    for (;;) {
        usleep(150000);
        FILE *cmd = fopen("/tmp/keybus/sd_cmd", "r");
        if (!cmd) continue;
        unsigned seq, date = 0, time = 0;
        char action[8], path[120];
        int fields = fscanf(cmd, "%u %7s %119s %u %u", &seq, action, path, &date, &time);
        fclose(cmd);
        if (fields < 2) continue;
        if (!strcmp(action, "arw")) {
            if (seq && seq != last) { arw_record(seq); last = seq; }
            continue;
        }
        int present = strcmp(action, "out") != 0;
        if (inserted != present) {
            fprintf(stderr, "[sd] inserted=%d\n", present);
            update(present);
            invalidate_thumbnail(0);
            inserted = present;
        }
        char drive = __atomic_load_n(&sd_drive, __ATOMIC_ACQUIRE);
        service_playback();
        if (drive != __atomic_load_n(&sd_drive, __ATOMIC_ACQUIRE)) continue;
        if (!drive || !present || scan_pending) continue;
        // Let the startup playback query finish on the empty volume. If
        // it sees an open file, SIDB can cache its pre-close timestamp.
        if (last_drive != drive) {
            last_drive = drive;
            continue;
        }
        // One SIDB scan after the last file of a gallery update.
        if (dirty && index_ready && !strcmp(action, "in")) {
            scan_seq = last;
            if (refresh_index()) fprintf(stderr, "[sd] could not queue index refresh\n");
            dirty = 0;
        }
        if ((fields != 3 && fields != 5) || !seq || last == seq) continue;
        int rc = sync_file(drive, action, path, date, time);
        if (!rc) dirty = 1;
        fprintf(stderr, "[sd] %s %s rc=%x\n", action, path, rc);
        FILE *ack = fopen("/tmp/keybus/sd_ack", "w");
        if (ack) {
            fprintf(ack, "%u %s\n", seq, rc ? "error" : "ok");
            if (!fclose(ack)) last = seq;
        }
    }
}

static void launch_sd_worker(void) {
    pthread_t thread;
    if (!pthread_create(&thread, NULL, sd_worker, NULL)) pthread_detach(thread);
}

void start_sd_worker(void) {
    static pthread_once_t once = PTHREAD_ONCE_INIT;
    pthread_once(&once, launch_sd_worker);
}

// Only mirror successful still removals from Sony's deletion sequence.
// Host-initiated gallery sync uses RTLD_NEXT directly and cannot echo back.
int Fsys_Remove(const char *path) {
    int (*remove)(const char *) = dlsym(RTLD_NEXT, "Fsys_Remove");
    int rc = remove(path);
    unsigned number = rc ? 0 : still_number(path);
    if (!number) return rc;
    invalidate_thumbnail(number);
    FILE *notice = fopen("/tmp/keybus/sd_removed", "w");
    if (notice) {
        fprintf(notice, "%u\n", number);
        fclose(notice);
    }
    fprintf(stderr, "[sd] removed %s rc=%x\n", path, rc);
    return rc;
}

// MPR opens the JPEG for each native cache miss. Track only reads inside
// this sequence; the bridge's own file copies use RTLD_NEXT.
static _Atomic unsigned thumbnail_file;
static _Atomic int caching;
static const uint16_t *thumbnail;
static _Atomic int thumbnail_ready;
static unsigned dense_tiles;
void wake_ui_redraw(void);

void sd_thumbnail_scope(int active) {
    thumbnail_ready = 0;
    thumbnail_file = 0;
    dense_tiles = 0;
    caching = active;
}

int Fsys_Open(const char *path, uint64_t *h, unsigned flags) {
    int (*open)(const char *, uint64_t *, unsigned) = dlsym(RTLD_NEXT, "Fsys_Open");
    int rc = open(path, h, flags);
    if (!rc && caching) {
        unsigned number = still_number(path);
        if (number) thumbnail_file = number;
    }
    return rc;
}

// Replace the imaging processor only. Sony allocates the destination bitmap
// and issues its normal format-3 conversion immediately after this callback.
void sd_decode_thumbnail(void *cache, const uint32_t *mem, unsigned flag, unsigned index) {
    static unsigned serial;
    unsigned number = atomic_exchange(&thumbnail_file, 0);
    thumbnail_ready = 0;
    if (!number || !mem) return;
    static uint64_t tick;
    unsigned slot = 0;
    for (unsigned i = 0; i < THUMB_SLOTS; ++i) {
        if (thumbs[i].number == number && thumbs[i].bytes == mem[4]) {
            thumbs[i].used = ++tick;
            thumbnail = thumbs[i].pixels;
            thumbnail_ready = 1;
            return;
        }
        if (!thumbs[i].number || (thumbs[slot].number && thumbs[i].used < thumbs[slot].used)) slot = i;
    }
    // Publish partial rows only when we need to wait for another decode.
    // service_thumbnails refreshes the finished page even on all-cache hits.
    if (dense_tiles >= 6) {
        dense_tiles = 0;
        wake_ui_redraw();
    }
    FILE *req = fopen("/tmp/keybus/thumb_request", "w");
    if (!req) return;
    fprintf(req, "%u %u %u\n", ++serial, number, mem[4]);
    if (fclose(req)) return;
    for (int i = 0; i < 350; i++) {
        if (i) usleep(i < 6 ? 2000 : 10000);
        FILE *reply = fopen("/tmp/keybus/thumb_reply", "rb");
        if (!reply) continue;
        uint32_t token;
        if (fread(&token, sizeof(token), 1, reply) == 1 && token == serial) {
            thumbs[slot].number = 0;
            if (fread(thumbs[slot].pixels, sizeof(thumbs[slot].pixels), 1, reply) == 1) {
                thumbs[slot].bytes = mem[4];
                thumbs[slot].used = ++tick;
                thumbs[slot].number = number;
                thumbnail = thumbs[slot].pixels;
                thumbnail_ready = 1;
            }
            fclose(reply);
            if (!thumbnail_ready) fprintf(stderr, "[sd] thumbnail %u unavailable\n", number);
            return;
        }
        fclose(reply);
    }
    fprintf(stderr, "[sd] thumbnail %u timed out\n", number);
}

int sd_copy_thumbnail(uint16_t *dst, unsigned stride, unsigned width, unsigned height) {
    if (!caching) return 0;
    int valid = atomic_exchange(&thumbnail_ready, 0);
    if (width == 94) dense_tiles++;
    // Fit the 4:3 decoder surface without stretching portraits or calendar tiles.
    unsigned rows = (width * 3 + 2) / 4;
    if (rows > height) rows = height;
    unsigned top = (height - rows) / 2;
    for (unsigned y = 0; y < height; y++, dst += stride) {
        if (!valid || y < top || y >= top + rows) {
            memset(dst, 0, width * sizeof(*dst));
        } else if (width == 160) {
            memcpy(dst, thumbnail + y * 160, 160 * sizeof(*dst));
        } else {
            unsigned sy = ((y - top) * 2 + 1) * 60 / rows;
            for (unsigned x = 0; x < width; x++)
                dst[x] = thumbnail[sy * 160 + (2 * x + 1) * 80 / width];
        }
    }
    return 1;
}

// Only acknowledge changes to the FAT read-only bit after Fsys accepts
// them. The boot-time mirror uses RTLD_NEXT to avoid echoing its own writes.
int Fsys_Chmod(const char *path, unsigned attrs) {
    int (*original)(const char *, unsigned) = dlsym(RTLD_NEXT, "Fsys_Chmod");
    int rc = original(path, attrs);
    unsigned number = rc ? 0 : still_number(path);
    if (number) {
        FILE *notice = fopen("/tmp/keybus/sd_attr", "w");
        if (notice) {
            fprintf(notice, "%u %u\n", number, attrs & 1);
            fclose(notice);
        }
    }
    fprintf(stderr, "[sd] chmod %u attrs=%x rc=%x\n", number, attrs, rc);
    return rc;
}
