#define _GNU_SOURCE
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <stdatomic.h>
#include <string.h>
#include <sys/mman.h>

// ILCE-7CM2 2.01. Keep Sony's playback sequence and its metadata/OSD
// callbacks. Run the still request on the SD worker in place of the missing
// imaging processor queue. The UI must remain free while the JPEG decodes.
static uintptr_t firmware;
static pthread_mutex_t request_lock = PTHREAD_MUTEX_INITIALIZER;
static uint32_t selection[4];
static int pending;
int sd_display_still(const char *path, unsigned *stars, unsigned sidb);

static uintptr_t queue_resume __attribute__((used));
extern long forward_request(void *, unsigned, const void *);
// Replay the displaced prologue for every other firmware sequence.
__asm__(".text\n.align 2\nforward_request:\n"
        "stp x29,x30,[sp,#-80]!\nmov x29,sp\n"
        "stp x21,x22,[sp,#32]\nmov x21,x0\n"
        "adrp x16,queue_resume\nldr x16,[x16,#:lo12:queue_resume]\nbr x16\n");

static long enqueue(void *manager, unsigned id, const void *params) {
    if (id != 0x30 || !params) return forward_request(manager, id, params);
    pthread_mutex_lock(&request_lock);
    memcpy(selection, params, 3 * sizeof(uint32_t));
    pending = 1;
    pthread_mutex_unlock(&request_lock);
    return 0;
}

// 2.01 index playback has two queues. The index sequence borrows the
// caller's completion pointer. Only the cache command may be deferred.
static _Atomic unsigned thumbnail_pending;
static long enqueue_index(void *manager, unsigned id, const void *params) {
    if (!params) return -1;
    if (id == 0x2e2) {
        thumbnail_pending = *(const uint32_t *)params + 1;
        return 0;
    }
    uint64_t obj[0xe0 / sizeof(uint64_t)] = {0};
    void (*construct)(void *, const void *) = (void *)(firmware + 0x3108a80);
    void (*run)(void *) = (void *)(firmware + 0x30f6e78);
    void (*destroy)(void *) = (void *)(firmware + 0x30f1524);
    construct(obj, params);
    run(obj);
    destroy(obj);
    return 0;
}

void wake_ui_redraw(void);
void sd_thumbnail_scope(int active);
void sd_decode_thumbnail(void *, const uint32_t *, unsigned, unsigned);

static void service_thumbnails(void) {
    unsigned task = atomic_exchange(&thumbnail_pending, 0);
    if (!task) return;
    uint32_t params[4] = {task - 1};
    void *cache = calloc(1, 0x137c40);
    if (!cache) return;
    void (*construct)(void *, const void *) = (void *)(firmware + 0x30f9d80);
    void (*run)(void *) = (void *)(firmware + 0x3100368);
    void (*destroy)(void *) = (void *)(firmware + 0x30f77c4);
    construct(cache, params);
    sd_thumbnail_scope(1);
    run(cache);
    sd_thumbnail_scope(0);
    destroy(cache);
    free(cache);
    if (task == 1) wake_ui_redraw();
}

// Run confirmed multi-image protection (0x55) and deletion (0x62) on the SD worker.
static _Atomic int protecting;
static int request_protect(void) {
    protecting = 1;
    return 1;
}

static _Atomic int deleting;
static int request_delete(void) {
    deleting = 1;
    return 1;
}

unsigned sd_edit_revision(int rating);
void sd_begin_format(unsigned revision);
void sd_end_format(unsigned revision);
void sd_begin_rating(unsigned rev, unsigned id, unsigned stars);

static _Atomic unsigned edit_revision;
static int edit_rating, edits_supported;
static _Thread_local unsigned char *restriction;
static _Thread_local unsigned char saved_restriction;

unsigned begin_media_edit(unsigned screen, int toggle) {
    int format = screen == 0x15d || screen == 0x15e;
    if (!edits_supported || edit_revision || (!format && screen != 0x36 &&
        screen != 0x3c && screen != 0x40)) return 0;
    unsigned rev = sd_edit_revision(!format);
    if (rev && screen != 0x40) {
        // Quick and complete formatting have separate slot capabilities.
        uintptr_t getter = format ? 0x28a5128 : 0x28a5b64;
        if (toggle || screen == 0x15e) {
            unsigned *(*slot)(void) = (void *)(firmware + 0x285f838);
            if (*slot()) return 0;
            getter = 0x28a5164;
        }
        unsigned char *(*flag)(void) = (void *)(firmware + getter);
        restriction = flag();
        if (!restriction) return 0;
        saved_restriction = *restriction;
        *restriction = 0;
    }
    return rev;
}

void end_media_edit(unsigned rev, unsigned before, unsigned after, long rc) {
    if (restriction) {
        *restriction = saved_restriction;
        restriction = NULL;
    }
    if (rc || !(((before == 0x15d && after == 0x29d) || (before == 0x15e && after == 0x26e)) ||
                (before == 0x40 && (after == 0x36 || after == 0x3c)))) return;
    edit_rating = before == 0x40;
    edit_revision = rev;
}

static void run_slot(void *obj, unsigned ctor, unsigned run, unsigned dtor) {
    uint64_t slot = 0;
    ((void (*)(void *, void *))(firmware + ctor))(obj, &slot);
    ((void (*)(void *))(firmware + run))(obj);
    ((void (*)(void *))(firmware + dtor))(obj);
}

static void service_edit(void) {
    unsigned rev = edit_revision;
    if (!rev) return;
    usleep(50000);
    if (rev == sd_edit_revision(edit_rating)) {
        if (edit_rating) {
            uint32_t *obj = calloc(1, 0x73808);
            if (obj) {
                // Use the native selection and submit a single MPR rating
                // request without asking the absent JPEG processor to edit EXIF.
                ((void (*)(void *))(firmware + 0x310b954))(obj);
                if (obj[8] <= 5) {
                    uint32_t request[] = {obj[4], obj[5], obj[10], obj[8], obj[6], obj[7]};
                    uint32_t result[8] = {0};
                    sd_begin_rating(rev, obj[5], obj[8]);
                    ((void (*)(void *, void *))(firmware + 0x34d48c8))(request, result);
                }
                ((void (*)(void *))(firmware + 0x340e704))(obj);
                free(obj);
            }
        } else {
            void *obj = calloc(1, 0x10c48);
            if (obj) {
                run_slot(obj, 0x320c4c4, 0x3386930, 0x33826e4);
                sd_begin_format(rev);
                memset(obj, 0, 0x10c48);
                run_slot(obj, 0x31a77e0, 0x33777b4, 0x3374e34);
                memset(obj, 0, 0x10c48);
                run_slot(obj, 0x320af08, 0x3381eb8, 0x31082d8);
                free(obj);
                sd_end_format(rev);
            }
        }
    }
    edit_revision = 0;
}

static int support_edits(uintptr_t base) {
    static const uint32_t signatures[][2] = {
        {0x31a77e0,0xa9b97bfd},{0x33777b4,0xa9bd7bfd},{0x3374e34,0x90013fc1},
        {0x320c4c4,0xa9bc7bfd},{0x3386930,0xa9bc7bfd},{0x33826e4,0xf0014121},
        {0x320af08,0xa9bb7bfd},{0x3381eb8,0xd13d83ff},{0x31082d8,0xa9be7bfd},
        {0x310b954,0xa9bc7bfd},{0x34d48c8,0xa9be7bfd},{0x340e704,0xd0013d41},
        {0x285f838,0xb002af80},{0x28a5164,0xf002ad40},
        {0x28a5128,0xf002ad40},{0x28a5b64,0xf002ad40},
    };
    for (unsigned i = 0; i < sizeof(signatures)/sizeof(signatures[0]); i++)
        if (*(uint32_t *)(base + signatures[i][0]) != signatures[i][1]) return 0;
    return 1;
}

void service_playback(void) {
    service_edit();
    service_thumbnails();
    if (atomic_exchange(&protecting, 0)) {
        usleep(50000);
        uint64_t protection[0x368 / sizeof(uint64_t)] = {0};
        void (*construct)(void *) = (void *)(firmware + 0x310a604);
        void (*run)(void *) = (void *)(firmware + 0x33f3f84);
        void (*destroy)(void *) = (void *)(firmware + 0x33f2f54);
        construct(protection);
        run(protection);
        destroy(protection);
    }
    if (atomic_exchange(&deleting, 0)) {
        // Allow the progress dialog to subscribe to the completion event.
        usleep(50000);
        uint64_t deletion[0x220 / sizeof(uint64_t)] = {0};
        void (*construct)(void *) = (void *)(firmware + 0x310e384);
        void (*run)(void *) = (void *)(firmware + 0x3093a20);
        void (*destroy)(void *) = (void *)(firmware + 0x30931d4);
        construct(deletion);
        run(deletion);
        destroy(deletion);
    }
    uint32_t params[4];
    pthread_mutex_lock(&request_lock);
    int ready = pending;
    if (ready) memcpy(params, selection, sizeof(params));
    pending = 0;
    pthread_mutex_unlock(&request_lock);
    if (!ready) return;

    void *sequence = calloc(1, 0x1bc8);
    if (!sequence) return;
    void (*construct)(void *, const void *) = (void *)(firmware + 0x33cd8fc);
    void (*run)(void *) = (void *)(firmware + 0x33d1b08);
    void (*destroy)(void *) = (void *)(firmware + 0x33cd894);
    construct(sequence, params);
    run(sequence);
    destroy(sequence);
    free(sequence);
}

static void start_still(unsigned char *sequence) {
    // SIDB has already resolved the selected record to a path here.
    // Prefer the processed companion. RAW-only records carry a third path.
    const char *path = (const char *)sequence + 0x193;
    if (!*path) path = (const char *)sequence + 0x39f;
    if (!*path) path = (const char *)sequence + 0x299;
    unsigned stars = 0;
    // All primary formats carry the selected SIDB ID in the still result.
    int decoded = sd_display_still(path, &stars, *(uint32_t *)(sequence + 0xf14));
    if (decoded && stars <= 5) {
        sequence[0xbd8 + 29] = stars != 0;
        sequence[0xbd8 + 30] = stars;
    }
    *(uint32_t *)(sequence + 120) = 6; // no recorded aspect marker
    *(uint32_t *)(sequence + 3024) = decoded ? 0 : 4; // playable / unavailable
    void (*finish)(void *, int) = (void *)(firmware + 0x33ce72c);
    finish(sequence, decoded);
}

static void redirect(uint32_t *code, void *target) {
    code[0] = 0x58000050; // ldr x16, #8
    code[1] = 0xd61f0200; // br x16
    memcpy(code + 2, &target, sizeof(target));
    __builtin___clear_cache((char *)code, (char *)(code + 4));
}

static void install_index(uintptr_t base, int rwx) {
    // Match the two dispatchers, JPEG decoders, constructors, run methods
    // and destructors as a unit before modifying the guest.
    static const uint32_t signatures[][2] = {
        {0x327e224, 0xa9bc7bfd}, {0x327e420, 0xa9bc7bfd},
        {0x3108a80, 0xa9bc7bfd}, {0x30f6e78, 0xa9be7bfd}, {0x30f1524, 0x90015541},
        {0x30f9d80, 0xa9b67bfd}, {0x3100368, 0xb9401001}, {0x30f77c4, 0xd00152c1},
        {0x30f7be0, 0xa9a87bfd}, {0x30f7f28, 0xd10883ff},
        {0x3100384, 0x97ffe028}, {0x31003b4, 0x97ffe1cd},
    };
    for (unsigned i = 0; i < sizeof(signatures)/sizeof(signatures[0]); i++)
        if (*(uint32_t *)(base + signatures[i][0]) != signatures[i][1]) return;
    if (mprotect((void *)(base + 0x327e000), 4096, rwx) ||
        mprotect((void *)(base + 0x30f7000), 4096, rwx) ||
        mprotect((void *)(base + 0x3100000), 4096, rwx)) return;
    // Even a JPEG-only page opens and closes a remote HEIF decoder.
    *(uint32_t *)(base + 0x3100384) = 0xd503201f;
    *(uint32_t *)(base + 0x31003b4) = 0xd503201f;
    __builtin___clear_cache((char *)(base + 0x3100384), (char *)(base + 0x31003b8));
    redirect((void *)(base + 0x30f7be0), sd_decode_thumbnail);
    redirect((void *)(base + 0x30f7f28), sd_decode_thumbnail);
    redirect((void *)(base + 0x327e224), enqueue_index);
    redirect((void *)(base + 0x327e420), enqueue_index);
}

void install_playback(uintptr_t base) {
    uint32_t *queue = (void *)(base + 0x3228ec0);
    uint32_t *start = (void *)(base + 0x33d1478);
    const uint32_t queue_entry[] = {0xa9bb7bfd, 0x910003fd, 0xa9025bf5, 0xaa0003f5};
    const uint32_t start_entry[] = {0xd112c3ff, 0xa9ba7bfd, 0x910003fd, 0xf9400001};
    if (memcmp(queue, queue_entry, sizeof(queue_entry)) ||
        memcmp(start, start_entry, sizeof(start_entry)) ||
        *(uint32_t *)(base + 0x33cd8fc) != 0xa9b97bfd ||
        *(uint32_t *)(base + 0x33d1b08) != 0xd14007ff ||
        *(uint32_t *)(base + 0x33cd894) != 0xd0013dc1 ||
        *(uint32_t *)(base + 0x33ce72c) != 0xd1400bff) return;
    int rwx = PROT_READ | PROT_WRITE | PROT_EXEC;
    if (mprotect((void *)((uintptr_t)queue & ~4095UL), 4096, rwx) ||
        mprotect((void *)((uintptr_t)start & ~4095UL), 4096, rwx)) return;
    firmware = base;
    edits_supported = support_edits(base);
    queue_resume = (uintptr_t)(queue + 4);
    redirect(start, start_still);
    redirect(queue, enqueue);
    install_index(base, rwx);

    uint32_t *del = (void *)(base + 0x24d1a44);
    const uint32_t delete_entry[] = {0xa9ba7bfd, 0x910003fd, 0xa90153f3, 0xaa0003f4};
    if (!memcmp(del, delete_entry, sizeof(delete_entry)) &&
        *(uint32_t *)(base + 0x310e384) == 0xa9bc7bfd &&
        *(uint32_t *)(base + 0x3093a20) == 0xd14057ff &&
        *(uint32_t *)(base + 0x30931d4) == 0xd0015901 &&
        !mprotect((void *)((uintptr_t)del & ~4095UL), 4096, rwx))
        redirect(del, request_delete);

    // sequence_protect_multipul shares the same request page as deletion.
    uint32_t *protect = (void *)(base + 0x24d1154);
    if (!memcmp(protect, delete_entry, sizeof(delete_entry)) &&
        *(uint32_t *)(base + 0x310a604) == 0xa9bc7bfd &&
        *(uint32_t *)(base + 0x33f3f84) == 0xa9b47bfd &&
        *(uint32_t *)(base + 0x33f2f54) == 0xf0013cc1 &&
        !mprotect((void *)(base + 0x24d1000), 4096, rwx))
        redirect(protect, request_protect);
}
