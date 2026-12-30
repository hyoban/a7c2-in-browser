#define _GNU_SOURCE
#include <dirent.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <link.h>
#include <pthread.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/syscall.h>
#include <unistd.h>

#include "gpe-copy.h"
#include "gpe-sprite.h"
#include "sony-lz77.h"
#include "device-models/virtual-lens-hud.h"

extern int gpe_uniform_fill(unsigned char *memory, size_t capacity, const unsigned int *p);

static pthread_mutex_t g_gpe_mtx = PTHREAD_MUTEX_INITIALIZER;
static unsigned int g_fill_cnt = 0, g_blit_cnt = 0;
static _Atomic unsigned int g_flush_cnt = 0;
static uint64_t g_last_fb_phys = 0x420000100ULL;
static volatile int g_fb_dirty = 0;

static int (*g_send_draw_comp)(unsigned int, const void *, size_t) = NULL;
static int g_ddr_fd = -1;
static uint8_t *g_ddr_base = NULL;
static int g_fb_fd = -1;
static uint32_t *g_fb_map = NULL;

static void ensure_ddr_and_fb(void) {
    if (!g_ddr_base) {
        g_ddr_fd = open("/tmp/virtual_ddr.bin", O_RDWR | O_CREAT, 0666);
        if (g_ddr_fd >= 0) {
            if (ftruncate(g_ddr_fd, 512L * 1024 * 1024) != 0) {}
            void *p = mmap(NULL, 512UL * 1024 * 1024, PROT_READ | PROT_WRITE, MAP_SHARED, g_ddr_fd, 0);
            if (p != MAP_FAILED) g_ddr_base = (uint8_t *)p;
        }
    }
    if (!g_fb_map) {
        g_fb_fd = open("/dev/fb0", O_RDWR);
        if (g_fb_fd >= 0) {
            void *p = mmap(NULL, 640 * 480 * 4, PROT_READ | PROT_WRITE, MAP_SHARED, g_fb_fd, 0);
            if (p != MAP_FAILED) g_fb_map = (uint32_t *)p;
        }
    }
    if (!g_send_draw_comp) {
        g_send_draw_comp = dlsym(RTLD_DEFAULT, "_ZN5mpgpe7message12SendDrawCompEjPKvm");
    }
}

static uint8_t *phys_to_ptr(uint64_t phys, size_t bytes) {
    ensure_ddr_and_fb();
    if (!g_ddr_base) return NULL;
    if (phys < 0x410000000ULL) return NULL;
    uint64_t off = phys - 0x410000000ULL;
    if (off + bytes > 512ULL * 1024 * 1024) return NULL;
    return g_ddr_base + off;
}

static uint32_t g_rgba4444_lut[65536];
static int g_rgba4444_lut_ready = 0;

static void init_rgba4444_lut(void) {
    if (g_rgba4444_lut_ready) return;
    for (uint32_t v = 0; v < 65536u; v++) {
        uint32_t a = (v & 15u) * 17u;
        if (a == 0u) {
            /* Chroma-key (R=1,G=0,B=2) never occurs in RGBA4444: signals transparent OSD pixel */
            g_rgba4444_lut[v] = 0x00010002u;
        } else {
            uint32_t r = ((v >> 12) & 15u) * 17u;
            uint32_t g = ((v >> 8) & 15u) * 17u;
            uint32_t b = ((v >> 4) & 15u) * 17u;
            uint32_t ro = (r * a + 127u) / 255u;
            uint32_t go = (g * a + 127u) / 255u;
            uint32_t bo = (b * a + 127u) / 255u;
            g_rgba4444_lut[v] = 0xff000000u | (ro << 16) | (go << 8) | bo;
        }
    }
    g_rgba4444_lut_ready = 1;
}

static _Atomic unsigned long current_screen;
static _Atomic int setup_redraw;
static const unsigned long CREATORS_SETUP = 0x1dd;
static _Atomic unsigned int setup_retries;

// On 2.01 the first Creators' App pass can leave the entire orange
// button blank. Its label, title and logo arrive together on redraw.
static int blank_setup_button(const uint16_t *pixels) {
    const uint16_t background = pixels[350 * 640 + 48];
    if (background != 0xa30f) return 0;
    for (int y = 345; y < 390; y += 2)
        for (int x = 96; x < 544; x += 2)
            if (pixels[y * 640 + x] != background) return 0;
    return 1;
}

static void blit_rgba4444_to_fb0(uint64_t phys) {
    ensure_ddr_and_fb();
    if (!g_fb_map) return;
    init_rgba4444_lut();
    const uint16_t *src16 = (const uint16_t *)phys_to_ptr(phys, 640 * 480 * 2);
    if (!src16) return;
    // Keep the previous LCD frame until the UI thread paints both actions.
    // Bound retries so an unexpected layout cannot block the display.
    if (current_screen == CREATORS_SETUP && setup_retries && blank_setup_button(src16)) {
        setup_retries--;
        setup_redraw = 1;
        return;
    }
    uint32_t *dst = g_fb_map;
    const uint32_t *lut = g_rgba4444_lut;
    for (int i = 0; i < 640 * 480; i += 4) {
        dst[i]     = lut[src16[i]];
        dst[i + 1] = lut[src16[i + 1]];
        dst[i + 2] = lut[src16[i + 2]];
        dst[i + 3] = lut[src16[i + 3]];
    }
    g_fb_dirty = 0;
}

typedef struct {
    unsigned int seq;
    unsigned int source;
    void (*cb)(void *);
    void *user;
} GpeCompItem;

#define GPE_COMP_CAP 256
static pthread_mutex_t g_comp_mtx = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t  g_comp_cv  = PTHREAD_COND_INITIALIZER;
static GpeCompItem g_comp_ring[GPE_COMP_CAP];
static unsigned int g_comp_head = 0, g_comp_tail = 0;
static int g_comp_started = 0;

static void *gpe_comp_worker(void *arg) {
    (void)arg;
    for (;;) {
        pthread_mutex_lock(&g_comp_mtx);
        while (g_comp_head == g_comp_tail) {
            pthread_cond_wait(&g_comp_cv, &g_comp_mtx);
        }
        GpeCompItem it = g_comp_ring[g_comp_head];
        g_comp_head = (g_comp_head + 1) % GPE_COMP_CAP;
        pthread_cond_broadcast(&g_comp_cv);
        pthread_mutex_unlock(&g_comp_mtx);

        struct {
            unsigned int seq;
            unsigned int status;
            void *user;
        } info = { it.seq, 0, it.user };
        if (it.cb) it.cb(&info);
        if (it.source && g_send_draw_comp) {
            int status = 0;
            g_send_draw_comp(it.source, &status, sizeof(status));
        }
    }
    return NULL;
}

static void complete_gpe(unsigned int sequence, unsigned int source, const unsigned char *cb_slot) {
    void (*cb)(void *) = NULL;
    void *user = NULL;
    if (cb_slot) {
        memcpy(&cb, cb_slot, sizeof(cb));
        memcpy(&user, cb_slot + 8, sizeof(user));
    }
    if (!cb && !source) return;
    pthread_mutex_lock(&g_comp_mtx);
    if (!g_comp_started) {
        g_comp_started = 1;
        pthread_t th;
        pthread_attr_t attr;
        pthread_attr_init(&attr);
        pthread_attr_setdetachstate(&attr, PTHREAD_CREATE_DETACHED);
        pthread_create(&th, &attr, gpe_comp_worker, NULL);
        pthread_attr_destroy(&attr);
    }
    unsigned int next = (g_comp_tail + 1) % GPE_COMP_CAP;
    while (next == g_comp_head) {
        pthread_cond_wait(&g_comp_cv, &g_comp_mtx);
        next = (g_comp_tail + 1) % GPE_COMP_CAP;
    }
    g_comp_ring[g_comp_tail] = (GpeCompItem){ sequence, source, cb, user };
    g_comp_tail = next;
    pthread_cond_signal(&g_comp_cv);
    pthread_mutex_unlock(&g_comp_mtx);
}

static unsigned long g_appfw_base = 0;
static unsigned long g_libobj_base = 0;
static volatile pid_t g_draw_tid = 0;
static volatile pid_t g_ui_tid = 0;
static volatile unsigned long g_captured_manager = 0;
static volatile uint32_t g_pending_open_screen = 0;
void install_playback(uintptr_t base);
static _Atomic int sd_index_ready;
static int resume_live;
static const unsigned long FN_GRID = 0xc2;
static _Atomic int fn_icons_dirty;

void sd_index_completed(void) {
    sd_index_ready = 1;
}

static _Atomic unsigned int g_key_sent_seq = 0;
static unsigned int g_key_drawn_seq = 0;
static void *volatile g_widget_sys = NULL;
static unsigned long (*g_real_notify_draw)(void *) = NULL;
static void *g_manager_continue_addr = NULL;

#define UI_KEY_RING_CAP 64
static pthread_mutex_t g_uikey_mtx = PTHREAD_MUTEX_INITIALIZER;
static uint32_t g_uikey_ring[UI_KEY_RING_CAP];
static unsigned int g_uikey_head = 0, g_uikey_tail = 0;

static void enqueue_ui_key(uint32_t key_code) {
    pthread_mutex_lock(&g_uikey_mtx);
    unsigned int next = (g_uikey_tail + 1) % UI_KEY_RING_CAP;
    if (next != g_uikey_head) {
        g_uikey_ring[g_uikey_tail] = key_code;
        g_uikey_tail = next;
    }
    pthread_mutex_unlock(&g_uikey_mtx);
}

int gpe_is_ui_thread(void) {
    return g_ui_tid != 0 && (pid_t)syscall(SYS_gettid) == g_ui_tid;
}
static _Atomic int g_hooks_installed = 0;
static void install_appfw_and_lz_hooks(void);

void gpe_capture_manager(unsigned long candidate) {
    if (!g_captured_manager && candidate) {
        g_captured_manager = candidate;
        fprintf(stderr, "[gpe-fb] captured UI manager=%#lx\n", candidate);
    }
}

__asm__(
".text\n"
".globl gpe_manager_trampoline\n"
".type gpe_manager_trampoline, %function\n"
"gpe_manager_trampoline:\n"
"    sub sp, sp, #0xe0\n"
"    stp x0, x1, [sp, #0]\n"
"    stp x2, x3, [sp, #16]\n"
"    stp x4, x5, [sp, #32]\n"
"    stp x6, x7, [sp, #48]\n"
"    stp x8, x9, [sp, #64]\n"
"    stp x10, x11, [sp, #80]\n"
"    stp x12, x13, [sp, #96]\n"
"    stp x14, x15, [sp, #112]\n"
"    stp x16, x17, [sp, #128]\n"
"    stp x18, x30, [sp, #144]\n"
"    bl gpe_capture_manager\n"
"    ldp x18, x30, [sp, #144]\n"
"    ldp x16, x17, [sp, #128]\n"
"    ldp x14, x15, [sp, #112]\n"
"    ldp x12, x13, [sp, #96]\n"
"    ldp x10, x11, [sp, #80]\n"
"    ldp x8, x9, [sp, #64]\n"
"    ldp x6, x7, [sp, #48]\n"
"    ldp x4, x5, [sp, #32]\n"
"    ldp x2, x3, [sp, #16]\n"
"    ldp x0, x1, [sp, #0]\n"
"    add sp, sp, #0xe0\n"
"    stp x29, x30, [sp, #-0x80]!\n"
"    mov x29, sp\n"
"    stp x21, x22, [sp, #0x20]\n"
"    mov x22, x0\n"
"    adrp x16, g_manager_continue_addr\n"
"    ldr x16, [x16, #:lo12:g_manager_continue_addr]\n"
"    br x16\n"
);
extern void gpe_manager_trampoline(void);

int gpe_ui_thread_tick(void) {
    if (!g_ui_tid || (pid_t)syscall(SYS_gettid) != g_ui_tid) return 0;
    /* The initial menu can flush before all labels and highlights are ready.
     * Request one full redraw on the UI thread once its queue drains. */
    static int startup_redrawn = 0;
    const int redraw_startup = !startup_redrawn && g_flush_cnt >= 2;
    /* The firmware commits labels and region overlays after the first paint.
     * Coalesce rapid input into a single trailing redraw (~8 ms per tick). */
    static int followup = 0;
    // The decoder can finish after the last input-driven paint. Coalesce
    // its notifications on the UI thread while the grid is still visible.
    if (atomic_exchange(&fn_icons_dirty, 0) && current_screen == FN_GRID)
        followup = 10;
    else if (followup > 1) --followup;
    // Static disk reads can span many UI ticks. Space retries out so
    // successive flushes do not exhaust them before the assets arrive.
    if (atomic_exchange(&setup_redraw, 0) && current_screen == CREATORS_SETUP && !followup)
        followup = 10;
    const unsigned int key_seq = g_key_sent_seq;
    int need_wake = 0;
    // Return from the native database preparation dialog on the UI thread.
    if (current_screen == 0x29b && sd_index_ready && !g_pending_open_screen) {
        sd_index_ready = 0;
        g_pending_open_screen = resume_live ? 0x343 : 0x344;
    }
    uint32_t req = g_pending_open_screen;
    if (req && g_captured_manager && g_appfw_base) {
        g_pending_open_screen = 0;
        unsigned long mgr = g_captured_manager;
        void **vtable = *(void ***)mgr;
        if ((unsigned long)vtable == g_appfw_base + 0x5b0c480UL &&
            (unsigned long)vtable[3] == g_appfw_base + 0x1e77dd8UL) {
            if (req == 0x346u) {
                *(volatile uint32_t *)(g_appfw_base + 0x7ed79a8UL) = 0u;
                *(volatile uint32_t *)(g_appfw_base + 0x83d9d00UL) = 0u;
            }
            uint32_t owner = req, screen = req, prev = req;
            fprintf(stderr, "[gpe-fb] UI-thread open_screen(mgr=%#lx, id=%#x)\n", mgr, req);
            typedef void (*open_t)(void *, void *, void *, void *, int, int);
            ((open_t)vtable[3])((void *)mgr, &owner, &screen, &prev, 1, 0);
            uint32_t *p_upd = *(uint32_t **)(g_appfw_base + 0x5b88f90UL);
            uint32_t *p_drw = *(uint32_t **)(g_appfw_base + 0x5b884e0UL);
            if (p_upd) *p_upd = 0u;
            if (p_drw) *p_drw = 0u;
            g_key_sent_seq++;
            need_wake = 1;
        }
    }
    /* Pop one pending key and dispatch directly via verified appFw+0x17988b4 on UI thread */
    uint32_t key_code = 0;
    int has_key = 0;
    pthread_mutex_lock(&g_uikey_mtx);
    if (g_uikey_head != g_uikey_tail) {
        key_code = g_uikey_ring[g_uikey_head];
        g_uikey_head = (g_uikey_head + 1) % UI_KEY_RING_CAP;
        has_key = 1;
    }
    pthread_mutex_unlock(&g_uikey_mtx);
    if (has_key && g_appfw_base) {
        typedef void (*key_cb_t)(int, const void *);
        key_cb_t cb = (key_cb_t)(g_appfw_base + 0x17988b4UL);
        uint32_t ev[8] = { 0 };
        ev[0] = key_code;
        ev[2] = 1u; /* PRESS */
        cb(0, ev);
        ev[2] = 0u; /* RELEASE */
        cb(0, ev);
        g_key_sent_seq++;
    } else if ((redraw_startup || followup == 1 || g_key_drawn_seq != key_seq) && g_appfw_base) {
        typedef int (*stat_q_t)(unsigned int, void *);
        static stat_q_t fn_stat = NULL;
        if (!fn_stat) fn_stat = (stat_q_t)dlsym(RTLD_DEFAULT, "osal_stat_msgq");
        unsigned int qcnt = 0;
        if (fn_stat) fn_stat(0x005503e0u, &qcnt);
        if (qcnt == 0) {
            uint32_t *p_upd = *(uint32_t **)(g_appfw_base + 0x5b88f90UL);
            uint32_t *p_drw = *(uint32_t **)(g_appfw_base + 0x5b884e0UL);
            if (p_upd && p_drw) {
                *p_upd = 1u;
                *p_drw = 1u;
                if (redraw_startup) startup_redrawn = 1;
                followup = g_key_drawn_seq != key_seq ? 10 : 0;
                g_key_drawn_seq = key_seq;
                need_wake = 1;
            }
        }
    }
    return need_wake;
}

static void send_bb_output_ready(void) {
    if (!g_appfw_base) return;
    uint32_t queue = *(volatile uint32_t *)(g_appfw_base + 0x910fa1cUL);
    if (!queue) {
        fprintf(stderr, "[gpe-fb] BB_OUTPUT_READY: dispatcher queue is 0\n");
        return;
    }
    typedef int (*alloc_t)(unsigned int, void **, unsigned int, unsigned int);
    typedef int (*set_src_t)(void *, unsigned int);
    typedef int (*snd_t)(unsigned int, void *);
    alloc_t fn_alloc = (alloc_t)dlsym(RTLD_DEFAULT, "osal_valloc_msg_wait");
    set_src_t fn_src = (set_src_t)dlsym(RTLD_DEFAULT, "osal_set_msg_src");
    snd_t fn_snd = (snd_t)dlsym(RTLD_DEFAULT, "osal_snd_msg");
    if (!fn_alloc || !fn_src || !fn_snd) return;
    void *msg = NULL;
    if (fn_alloc(queue, &msg, 48u, 1u) == 0 && msg) {
        uint8_t *b = (uint8_t *)msg;
        memset(b, 0, 48);
        b[0] = 0x03; b[1] = 0x20; /* frame 0x2003 */
        b[2] = 0x01; b[3] = 0x82; /* code 0x8201 */
        b[4] = 48;
        b[10] = 3;
        fn_src(msg, 0x92840747u);
        int rc = fn_snd(queue, msg);
        fprintf(stderr, "[gpe-fb] BB_OUTPUT_READY delivered 0x2003/0x8201 to q=%#x -> rc=%d\n", queue, rc);
    }
}

static void inject_key_0x5503e0(uint32_t key_code) {
    typedef int (*alloc_t)(unsigned int, void **, unsigned int, unsigned int);
    typedef int (*set_src_t)(void *, unsigned int);
    typedef int (*snd_t)(unsigned int, void *);
    alloc_t fn_alloc = (alloc_t)dlsym(RTLD_DEFAULT, "osal_valloc_msg_wait");
    set_src_t fn_src = (set_src_t)dlsym(RTLD_DEFAULT, "osal_set_msg_src");
    snd_t fn_snd = (snd_t)dlsym(RTLD_DEFAULT, "osal_snd_msg");
    if (!fn_alloc || !fn_src || !fn_snd) return;
    const uint32_t states[2] = { 1u, 0u }; /* 1 = PRESS, 0 = RELEASE */
    for (int i = 0; i < 2; i++) {
        uint32_t status = states[i];
        void *msg = NULL;
        if (fn_alloc(0x005503e0u, &msg, 32u, 1u) == 0 && msg) {
            uint32_t *w = (uint32_t *)msg;
            memset(w, 0, 32);
            w[0] = key_code;
            w[2] = status;
            fn_src(msg, 0x005503e0u);
            int rc = fn_snd(0x005503e0u, msg);
            fprintf(stderr, "[gpe-fb] injected key=%#x status=%u -> rc=%d\n", key_code, status, rc);
        }
        if (i == 0) usleep(35000);
    }
}

static struct virtual_lens_hud_state g_vlens;
static int g_vlens_inited = 0;
static unsigned g_imager_crop;

static void send_vlens_msg(const unsigned char *payload, unsigned int bytes) {
    typedef int (*alloc_t)(unsigned int, void **, unsigned int, unsigned int);
    typedef int (*set_src_t)(void *, unsigned int);
    typedef int (*snd_t)(unsigned int, void *);
    alloc_t fn_alloc = (alloc_t)dlsym(RTLD_DEFAULT, "osal_valloc_msg_wait");
    set_src_t fn_src = (set_src_t)dlsym(RTLD_DEFAULT, "osal_set_msg_src");
    snd_t fn_snd = (snd_t)dlsym(RTLD_DEFAULT, "osal_snd_msg");
    if (!fn_alloc || !fn_src || !fn_snd || !payload || !bytes) return;
    void *msg = NULL;
    if (fn_alloc(VIRTUAL_LENS_HUD_AP_DEST, &msg, bytes, 1u) == 0 && msg) {
        memcpy(msg, payload, bytes);
        fn_src(msg, VIRTUAL_LENS_HUD_CP_SOURCE);
        fn_snd(VIRTUAL_LENS_HUD_AP_DEST, msg);
    }
}

static void publish_virtual_lens_hud(void) {
    if (!g_vlens_inited) {
        virtual_lens_hud_init_defaults(&g_vlens);
        g_vlens.focal_min_x10 = 200u; /* FE 20-70mm F4 G */
        g_vlens.focal_max_x10 = 700u;
        g_vlens.aperture_x100 = 400u;
        g_vlens.aperture_min_x100 = 400u;
        g_vlens.aperture_max_x100 = 2200u;
        snprintf(g_vlens.lens_name, sizeof(g_vlens.lens_name), "FE 20-70mm F4 G");
        g_vlens_inited = 1;
    }
    unsigned char m2044[VIRTUAL_LENS_HUD_2044_BYTES];
    unsigned char m201b[VIRTUAL_LENS_HUD_201B_BYTES];
    unsigned char m200e[VIRTUAL_LENS_HUD_200E_BYTES];
    unsigned char m2036[VIRTUAL_LENS_HUD_2036_BYTES];
    int n1 = virtual_lens_hud_encode_2044(&g_vlens, m2044, sizeof(m2044));
    int n2 = virtual_lens_hud_encode_201b(&g_vlens, m201b, sizeof(m201b));
    int n3 = virtual_lens_hud_encode_200e(&g_vlens, m200e, sizeof(m200e));
    int n4 = virtual_lens_hud_encode_2036(&g_vlens, m2036, sizeof(m2036));
    if (n1 > 0) {
        /* ILCE-7CM2 2.01 CP lens information (0x2044). The shared HUD
         * encoder defaults to A-mount without AF capabilities. Our lenses
         * are native FE lenses. Preserve the encoder's detached state. */
        if (g_vlens.lens_mounted && n1 > 0x75) {
            m2044[0x08] = 0; /* E-mount */
            m2044[0x0a] = 1; /* contrast AF */
            m2044[0x75] = 1; /* focal-plane phase detection AF */
        }
        send_vlens_msg(m2044, (unsigned int)n1);
    }
    // ILCE-7CM2 v2.01 converts CP type 6 / 0x2054 byte 8 to event 0x9c.
    // 0 = full frame, 1 = APS-C. appFw applies its own size exclusions.
    unsigned char imager[12] = {6, 0, 0x54, 0x20, [8] = (unsigned char)g_imager_crop};
    send_vlens_msg(imager, sizeof(imager));
    if (n2 > 0) send_vlens_msg(m201b, (unsigned int)n2);
    if (n3 > 0) send_vlens_msg(m200e, (unsigned int)n3);
    if (n4 > 0) send_vlens_msg(m2036, (unsigned int)n4);
    fprintf(stderr, "[gpe-fb] published virtual lens HUD (%s, 1/%us, ISO %u) to 0x80020002\n",
            g_vlens.lens_name, g_vlens.shutter_den, virtual_lens_hud_iso_value(g_vlens.iso_cp_byte));
}

void wake_ui_redraw(void) {
    g_key_sent_seq++;
    typedef int (*alloc_t)(unsigned int, void **, unsigned int, unsigned int);
    typedef int (*set_src_t)(void *, unsigned int);
    typedef int (*snd_t)(unsigned int, void *);
    static alloc_t fn_alloc = NULL;
    static set_src_t fn_src = NULL;
    static snd_t fn_snd = NULL;
    if (!fn_alloc) fn_alloc = (alloc_t)dlsym(RTLD_DEFAULT, "osal_valloc_msg_wait");
    if (!fn_src) fn_src = (set_src_t)dlsym(RTLD_DEFAULT, "osal_set_msg_src");
    if (!fn_snd) fn_snd = (snd_t)dlsym(RTLD_DEFAULT, "osal_snd_msg");
    if (fn_alloc && fn_src && fn_snd) {
        void *msg = NULL;
        if (fn_alloc(0x005503e0u, &msg, 32u, 1u) == 0 && msg) {
            memset(msg, 0, 32);
            fn_src(msg, 0x005503e0u);
            fn_snd(0x005503e0u, msg);
        }
    }
}

static void process_telemetry_file(const char *path, unsigned long *last_tseq) {
    FILE *tf = fopen(path, "r");
    if (!tf) return;
    char line[256];
    int updated = 0;
    while (fgets(line, sizeof(line), tf)) {
        unsigned long seq = 0;
        char cmd[16] = { 0 };
        if (sscanf(line, "%lu %15s", &seq, cmd) == 2 && seq > *last_tseq) {
            *last_tseq = seq;
            if (!g_vlens_inited) {
                virtual_lens_hud_init_defaults(&g_vlens);
                g_vlens_inited = 1;
            }
            if (!strcmp(cmd, "FRAME")) {
                unsigned crop;
                if (sscanf(line, "%*lu %*s %u", &crop) == 1 && crop <= 1) {
                    g_imager_crop = crop;
                    updated = 1;
                }
            } else if (strcmp(cmd, "EXP") == 0) {
                unsigned int ap = 250, snum = 1, sden = 125, iso_b = 0x0b, iso_a = 1;
                if (sscanf(line, "%*lu %*s %u %u %u %u %u", &ap, &snum, &sden, &iso_b, &iso_a) == 5) {
                    g_vlens.aperture_x100 = (uint16_t)ap;
                    g_vlens.shutter_num = (uint16_t)(snum ? snum : 1u);
                    g_vlens.shutter_den = sden ? sden : 1u;
                    g_vlens.iso_cp_byte = (uint8_t)(iso_b < 0x08u ? 0x08u : (iso_b > 0x2cu ? 0x2cu : iso_b));
                    g_vlens.iso_auto = (uint8_t)(iso_a ? 1u : 0u);
                    updated = 1;
                }
            } else if (strcmp(cmd, "LENS") == 0) {
                unsigned int mounted = 1, fmin = 400, fmax = 400, amin = 250, amax = 2200, ap = 250;
                char lname[48] = { 0 };
                if (sscanf(line, "%*lu %*s %u %u %u %u %u %u %47[^\r\n]",
                           &mounted, &fmin, &fmax, &amin, &amax, &ap, lname) >= 6) {
                    g_vlens.lens_mounted = (uint8_t)(mounted ? 1u : 0u);
                    g_vlens.focal_min_x10 = fmin;
                    g_vlens.focal_max_x10 = fmax;
                    g_vlens.aperture_min_x100 = (uint16_t)amin;
                    g_vlens.aperture_max_x100 = (uint16_t)amax;
                    g_vlens.aperture_x100 = (uint16_t)ap;
                    if (lname[0]) snprintf(g_vlens.lens_name, sizeof(g_vlens.lens_name), "%s", lname);
                    updated = 1;
                }
            }
        }
    }
    fclose(tf);
    /* Stage the mounted lens during boot, before the first shooting frame.
     * The dispatcher is not ready for messages during library startup. */
    if (updated && g_flush_cnt >= 2) {
        publish_virtual_lens_hud();
        wake_ui_redraw();
    }
}

/* A click and a two-position switch value of 2 are different events.
 * Protocol: seq hex-key 2 (click), seq hex-key 3 signed-value (raw).
 * Legacy explicit press/release lines still accept modes 1/0. */
static int post_event(uint32_t key, uint32_t status, unsigned seq, uint32_t position) {
    typedef int (*alloc_t)(unsigned, void **, unsigned, unsigned);
    typedef int (*src_t)(void *, unsigned);
    typedef int (*send_t)(unsigned, void *);
    static alloc_t alloc;
    static src_t source;
    static send_t send;
    if (!alloc) alloc = (alloc_t)dlsym(RTLD_DEFAULT, "osal_valloc_msg_wait");
    if (!source) source = (src_t)dlsym(RTLD_DEFAULT, "osal_set_msg_src");
    if (!send) send = (send_t)dlsym(RTLD_DEFAULT, "osal_snd_msg");
    const unsigned queue = 0x005503e0u;
    void *msg = NULL;
    if (!alloc || !source || !send || alloc(queue, &msg, 32, 1) || !msg) return 0;
    memset(msg, 0, 32);
    ((uint32_t *)msg)[1] = position;
    ((uint32_t *)msg)[0] = key;
    ((uint32_t *)msg)[2] = status;
    static void (*tag)(void *, unsigned);
    if (!tag) tag = dlsym(RTLD_DEFAULT, "keybus_tag");
    if (tag) tag(msg, seq);
    source(msg, queue);
    return send(queue, msg) == 0;
}

static int post_input(uint32_t key, uint32_t status, unsigned seq) {
    return post_event(key, status, seq, 0);
}

static void publish_number(const char *path, unsigned long value) {
    char buf[32];
    int n = snprintf(buf, sizeof(buf), "%lu", value);
    int fd = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd >= 0) {
        (void)write(fd, buf, n);
        close(fd);
    }
}

static void process_key_file(const char *path, unsigned long *last_key_seq) {
    FILE *kf = fopen(path, "r");
    if (!kf) return;
    char line[128];
    while (fgets(line, sizeof(line), kf)) {
        unsigned long seq = 0;
        unsigned int key_code = 0;
        int mode = 2, value = 0;
        int fields = sscanf(line, "%lu %x %d %d", &seq, &key_code, &mode, &value);
        if (fields >= 2 && seq > *last_key_seq && (mode != 3 || fields == 4)) {
            *last_key_seq = seq;
            if (key_code == 0x270u) {
                // 2.01 App::recv_event_i: contact zero, signed 16-bit Y/X
                // at offsets 4/6, status 1=down, 2=move, 0=up at offset 8.
                if (fields != 4 || mode != 3 || value < 0) continue;
                unsigned position = (unsigned)value >> 2, phase = value & 3;
                if (phase > 2 || (position >> 16) >= 640 || (position & 65535) >= 480) continue;
                if (post_event(key_code, phase, seq, position)) g_key_sent_seq++;
            } else if (key_code == 0xFFFFu) {
                send_bb_output_ready();
            } else if (key_code == 0xFFFEu) {
                g_pending_open_screen = 0x346u;
                fprintf(stderr, "[gpe-fb] queued open_screen(0x346 Main Menu)\n");
            } else if (key_code == 0xFFFDu) {
                publish_virtual_lens_hud();
                g_pending_open_screen = 0x344u;
                fprintf(stderr, "[gpe-fb] queued open_screen(0x344 Shooting HUD)\n");
            } else if (key_code == 0xFFFCu) {
                publish_virtual_lens_hud();
                g_pending_open_screen = 0x345u;
                fprintf(stderr, "[gpe-fb] queued open_screen(0x345 Playback/Mode)\n");
            } else if (key_code == 0xFFFBu) {
                publish_virtual_lens_hud();
                g_pending_open_screen = 0x1u;
                fprintf(stderr, "[gpe-fb] queued publish_virtual_lens_hud + open_screen(0x347)\n");
                g_pending_open_screen = 0x347u;
            } else {
                int ok = mode == 2
                    ? post_input(key_code, 1, seq) && post_input(key_code, 0, seq)
                    : post_input(key_code, mode == 3 ? (uint32_t)value : (uint32_t)(mode != 0), seq);
                if (ok) g_key_sent_seq++;
                else fprintf(stderr, "[gpe-fb] input failed seq=%lu key=%x\n", seq, key_code);
            }
        }
    }
    fclose(kf);
}

/* Guest accessory bus. Low bits match hardwareLine. Keep passive USB
 * charging independent of the powered video/audio paths. */
static void process_hardware(void) {
    static unsigned last;
    static int stopping;
    if (stopping == 1 && current_screen == 0x308) {
        int (*flush)(void) = dlsym(RTLD_DEFAULT, "bk4_flush_to_disk");
        if (flush && flush()) {
            publish_number("/tmp/keybus/power_snapshot", 1);
            stopping = 2;
        }
    }
    if (!stopping && access("/tmp/keybus/power_off", F_OK) == 0) {
        stopping = 1;
        int (*off)(void) = dlsym(RTLD_DEFAULT, "upm_switch_off");
        int rc = off ? off() : -1;
        fprintf(stderr, "[upm-shim] shutdown listener rc=%d\n", rc);
        publish_number("/tmp/keybus/power_dispatch", rc == 0);
    }
    FILE *in = fopen("/tmp/keybus/hardware", "r");
    if (!in) return;
    unsigned rev, flags, charge, drive, focal, focus, x, y;
    int open_angle, swivel;
    char lens[64];
    int n = fscanf(in, "%u %u %u %u %u %u %u %u %d %d %63s",
        &rev, &flags, &charge, &drive, &focal, &focus, &x, &y, &open_angle, &swivel, lens);
    fclose(in);
    if (n != 11 || rev == last || charge > 100 || x > 1000 || y > 1000) return;
    // Publish active paths only. A passive charger can stay connected
    // with the switch off. A detached lens cannot produce AF or MF data.
    unsigned routes = flags & 2u;
    if ((flags & 1u) && charge && !stopping) {
        routes |= flags & (1u | 4u | 8u | 16u | 128u | 256u | 512u | 1024u);
        if (flags & 8u) routes |= flags & (32u | 64u);
    }
    FILE *out = fopen("/tmp/keybus/device_state", "w");
    if (!out) return;
    fprintf(out, "%u %u charge=%u drive=%u lens=%s focal10=%u focus=%u af=%u,%u lcd=%d,%d flags=%x",
        rev, routes, charge, drive, flags & 8u ? lens : "none", flags & 8u ? focal : 0,
        focus, x, y, open_angle, swivel, flags);
    if (!fclose(out)) last = rev;
}

static void *hook_installer_thread(void *arg) {
    (void)arg;
    // Wait for the relocated appFw slot, not a fixed three-second delay.
    for (int i = 0; i < 200; i++) {
        install_appfw_and_lz_hooks();
        if (g_hooks_installed) break;
        usleep(50000);
    }
    if (g_appfw_base) {
        unsigned long last_key_seq = 0;
        unsigned long last_tel_seq = 0;
        int bb_sent = 0;
        unsigned ticks = 0;
        for (;;) {
            usleep(5000); /* 5ms low-latency keybus poll */
            if (++ticks % 10 == 0) process_hardware();
            if (ticks % 200 == 0) {
                void (*counts)(void) = dlsym(RTLD_DEFAULT, "keybus_service_counts");
                if (counts) counts();
            }
            process_key_file("/tmp/keybus/live_key_cmd", &last_key_seq);
            process_key_file("/tmp/live_key_cmd", &last_key_seq);
            process_telemetry_file("/tmp/keybus/telemetry_cmd", &last_tel_seq);
            if (!bb_sent && g_flush_cnt >= 2) {
                bb_sent = 1;
                fprintf(stderr, "[gpe-fb] LIVE UI READY (flushes=%u blits=%u)! Listening on /host/live_key_cmd\n",
                        g_flush_cnt, g_blit_cnt);
            }
        }
    }
    return NULL;
}

int _ZN5mpgpe14InitializeDrawENS_3GpeE(int gpe) {
    (void)gpe;
    ensure_ddr_and_fb();
    pthread_t th;
    pthread_attr_t attr;
    pthread_attr_init(&attr);
    pthread_attr_setdetachstate(&attr, PTHREAD_CREATE_DETACHED);
    pthread_create(&th, &attr, hook_installer_thread, NULL);
    pthread_attr_destroy(&attr);
    fprintf(stderr, "[gpe-fb] mpgpe::InitializeDraw(%d) intercepted!\n", gpe);
    return 0;
}

int _ZNK5mpgpe5Gperm4InitEv(void *self) {
    (void)self;
    ensure_ddr_and_fb();
    fprintf(stderr, "[gpe-fb] mpgpe::Gperm::Init() intercepted!\n");
    return 0;
}

// Store the index's format-1 surfaces in the same RGBA4444 representation
// as the LCD. Firmware still supplies the sprite layout, clipping and alpha.
int sd_copy_thumbnail(uint16_t *dst, unsigned stride, unsigned width, unsigned height);
static const void *index_blit(const unsigned *p, unsigned normalized[32]) {
    if (p[13] != 1) return p;
    // Native 9-image, 30-image and calendar cache surfaces on 2.01.
    unsigned w = p[4], h = p[5];
    if (p[23] == 3 && !p[2] && !p[3] && p[12] >= w && p[12] <= 512 &&
        ((w == 160 && h == 120) || (w == 94 && h == 70) || (w == 68 && h == 56))) {
        uint64_t addr = p[0] | ((uint64_t)p[1] << 32);
        uint16_t *dst = (void *)phys_to_ptr(addr, p[12] * h * 2);
        if (dst && sd_copy_thumbnail(dst, p[12], w, h)) return NULL;
        return p;
    }
    if (p[23] > 2) return p;
    memcpy(normalized, p, 32 * sizeof(unsigned));
    normalized[13] = 0;
    if (p[23] == 1) normalized[23] = 0;
    return normalized;
}

static const unsigned *index_fill(const unsigned *p, unsigned normalized[10]) {
    if (p[7] != 1) return p;
    memcpy(normalized, p, 10 * sizeof(unsigned));
    normalized[7] = 0;
    return normalized;
}

int _ZN5mpgpe8FillRectENS_3GpeENS_7IntCoreEjjRKNS_13FillRectParamE(
    int gpe, int core, unsigned int sequence, unsigned int source, const void *parameters) {
    (void)gpe; (void)core;
    if (!parameters) return 5;
    unsigned normalized[10];
    const unsigned *p = index_fill(parameters, normalized);
    uint64_t addr = *(const uint64_t *)parameters;
    size_t bytes = ((size_t)p[3] + p[5]) * p[6] * (p[7] ? 4 : 2);
    pthread_mutex_lock(&g_gpe_mtx);
    uint8_t *dst = phys_to_ptr(addr, bytes);
    int rc = 0;
    if (dst) {
        rc = gpe_uniform_fill(dst, bytes, p);
        if (rc) rc = gpe_fill_rgba4444(dst, bytes, p);
    }
    g_fill_cnt++;
    if (addr >= 0x420000000ULL && addr < 0x424000000ULL) { g_last_fb_phys = addr; g_fb_dirty = 1; }
    if (g_fill_cnt <= 10) {
        fprintf(stderr, "[gpe-fb] FillRect #%u addr=%#lx %ux%u fmt=%u rc=%d\n",
                g_fill_cnt, (unsigned long)addr, p[4], p[5], p[7], rc);
    }
    pthread_mutex_unlock(&g_gpe_mtx);
    complete_gpe(sequence, source, (const unsigned char *)parameters + 0x28);
    return 0;
}

static unsigned int g_gperm_seq = 1;

int _ZN5mpgpe13GpermFillRectENS_3GpeENS_7IntCoreEPjRKNS_13FillRectParamE(
    int gpe, int core, unsigned int *seq_out, const void *parameters) {
    (void)gpe; (void)core;
    if (!parameters) return 5;
    unsigned normalized[10];
    const unsigned *p = index_fill(parameters, normalized);
    uint64_t addr = *(const uint64_t *)parameters;
    size_t bytes = ((size_t)p[3] + p[5]) * p[6] * (p[7] ? 4 : 2);
    pthread_mutex_lock(&g_gpe_mtx);
    unsigned int seq = g_gperm_seq++;
    uint8_t *dst = phys_to_ptr(addr, bytes);
    int rc = 0;
    if (dst) {
        rc = gpe_uniform_fill(dst, bytes, p);
        if (rc) rc = gpe_fill_rgba4444(dst, bytes, p);
    }
    g_fill_cnt++;
    if (addr >= 0x420000000ULL && addr < 0x424000000ULL) { g_last_fb_phys = addr; g_fb_dirty = 1; }
    if (g_fill_cnt <= 15) {
        fprintf(stderr, "[gpe-fb] GpermFillRect #%u addr=%#lx %ux%u fmt=%u col=%#x rc=%d\n",
                g_fill_cnt, (unsigned long)addr, p[4], p[5], p[7], p[8], rc);
    }
    pthread_mutex_unlock(&g_gpe_mtx);
    if (seq_out) *seq_out = seq;
    complete_gpe(seq, 0, (const unsigned char *)parameters + 0x28);
    return 0;
}

int _ZN5mpgpe12GpermBitBlitENS_3GpeENS_7IntCoreEPjRKNS_12BitBlitParamE(
    int gpe, int core, unsigned int *seq_out, const void *parameters) {
    (void)gpe; (void)core;
    if (!parameters) return 5;
    pthread_mutex_lock(&g_gpe_mtx);
    unsigned normalized[32];
    const void *input = index_blit(parameters, normalized);
    struct gpe_copy_plan plan = {0};
    struct gpe_sprite_plan sprite;
    int use_sprite = 0;
    int valid = 1;
    if (input && gpe_plan_copy(input, &plan) != 0) {
        if (gpe_plan_sprite(input, &sprite) == 0) {
            plan = sprite.memory;
            use_sprite = 1;
        } else {
            valid = 0;
        }
    }
    unsigned int seq = g_gperm_seq++;
    if (valid && plan.rows) {
        uint8_t *dst = phys_to_ptr(plan.destination, plan.destination_span);
        const uint8_t *src = phys_to_ptr(plan.source, plan.source_span);
        if (dst && src) {
            if (use_sprite)
                gpe_draw_sprite(dst, plan.destination_span, src, plan.source_span, &sprite);
            else
                gpe_copy_rows(dst, plan.destination_span, src, plan.source_span, &plan);
        }
    }
    g_blit_cnt++;
    if (valid && plan.destination >= 0x420000000ULL && plan.destination < 0x424000000ULL) {
        g_last_fb_phys = plan.destination;
        g_fb_dirty = 1;
    }
    if (!valid) {
        static unsigned int inv_cnt = 0;
        if (++inv_cnt <= 15) {
            const unsigned int *p = (const unsigned int *)parameters;
            const unsigned char *raw = (const unsigned char *)parameters;
            fprintf(stderr, "[gpe-fb] INVALID GpermBitBlit #%u dst=%#x:%#x src=%#x:%#x w=%u h=%u sw=%u sh=%u dfmt=%u sfmt=%u mode=%u alpha=%u tile=%u\n",
                    inv_cnt, p[1], p[0], p[15], p[14], p[4], p[5], p[18], p[19], p[13], p[23], raw[0x70], raw[0x72], raw[0x75]);
        }
    }
    if (g_blit_cnt <= 50) {
        fprintf(stderr, "[gpe-fb] blit#%u v=%d sp=%d dst=%#lx dx=%d dy=%d %ux%u sfmt=%u mode=%u a=%u tint=%#x\n",
                g_blit_cnt, valid, use_sprite,
                valid ? (unsigned long)plan.destination : 0UL,
                use_sprite ? sprite.dx : 0, use_sprite ? sprite.dy : 0,
                use_sprite ? sprite.width : 0, use_sprite ? sprite.height : 0,
                use_sprite ? sprite.source_format : 0,
                use_sprite ? sprite.mode : 0,
                use_sprite ? sprite.alpha : 0,
                use_sprite ? sprite.tint : 0);
    }
    pthread_mutex_unlock(&g_gpe_mtx);
    if (seq_out) *seq_out = seq;
    complete_gpe(seq, 0, (const unsigned char *)parameters + 0x80);
    return 0;
}

int _ZN5mpgpe11GpermFinishENS_3GpeENS_7IntCoreE(int gpe, int core) {
    (void)gpe; (void)core;
    pthread_mutex_lock(&g_gpe_mtx);
    g_flush_cnt++;
    uint64_t fb_phys = (g_last_fb_phys >= 0x422000000ULL) ? 0x422000100ULL : 0x420000100ULL;
    blit_rgba4444_to_fb0(fb_phys);
    pthread_mutex_unlock(&g_gpe_mtx);
    return 0;
}

int _ZN5mpgpe17GpermSetWorkImageENS_3GpeENS_7IntCoreERKNS_17SetWorkImageParamE(
    int gpe, int core, const void *parameters) {
    (void)gpe; (void)core; (void)parameters;
    return 0;
}

int _ZN5mpgpe7BitBlitENS_3GpeENS_7IntCoreEjjRKNS_12BitBlitParamE(
    int gpe, int core, unsigned int sequence, unsigned int source, const void *parameters) {
    (void)gpe; (void)core;
    if (!parameters) return 5;
    pthread_mutex_lock(&g_gpe_mtx);
    unsigned normalized[32];
    const void *input = index_blit(parameters, normalized);
    struct gpe_copy_plan plan = {0};
    struct gpe_sprite_plan sprite;
    int use_sprite = 0;
    int valid = 1;
    if (input && gpe_plan_copy(input, &plan) != 0) {
        if (gpe_plan_sprite(input, &sprite) == 0) {
            plan = sprite.memory;
            use_sprite = 1;
        } else {
            valid = 0;
        }
    }
    if (valid && plan.rows) {
        uint8_t *dst = phys_to_ptr(plan.destination, plan.destination_span);
        const uint8_t *src = phys_to_ptr(plan.source, plan.source_span);
        if (dst && src) {
            if (use_sprite)
                gpe_draw_sprite(dst, plan.destination_span, src, plan.source_span, &sprite);
            else
                gpe_copy_rows(dst, plan.destination_span, src, plan.source_span, &plan);
        }
    }
    g_blit_cnt++;
    if (valid && plan.destination >= 0x420000000ULL && plan.destination < 0x424000000ULL) {
        g_last_fb_phys = plan.destination;
        g_fb_dirty = 1;
    }
    if (g_blit_cnt <= 10) {
        fprintf(stderr, "[gpe-fb] BitBlit #%u valid=%d sprite=%d dst=%#lx src=%#lx\n",
                g_blit_cnt, valid, use_sprite,
                valid ? (unsigned long)plan.destination : 0UL,
                valid ? (unsigned long)plan.source : 0UL);
    }
    pthread_mutex_unlock(&g_gpe_mtx);
    complete_gpe(sequence, source, (const unsigned char *)parameters + 0x80);
    return 0;
}

int _ZN5mpgpe5FlushENS_3GpeENS_7IntCoreEjjRKNS_10FlushParamE(
    int gpe, int core, unsigned int sequence, unsigned int source, const void *parameters) {
    (void)gpe; (void)core;
    pthread_mutex_lock(&g_gpe_mtx);
    g_flush_cnt++;
    uint64_t fb_phys = (g_last_fb_phys >= 0x422000000ULL) ? 0x422000100ULL : 0x420000100ULL;
    blit_rgba4444_to_fb0(fb_phys);
    pthread_mutex_unlock(&g_gpe_mtx);
    complete_gpe(sequence, source, parameters ? (const unsigned char *)parameters + 8 : NULL);
    return 0;
}

static void *(*g_real_create_screen)(void *, void *, void *, void *, void *, void *, void *, void *) = NULL;

static void mark_setup_progress(const char *path) {
    FILE *marker = fopen(path, "w");
    if (marker) {
        fputs("1", marker);
        fclose(marker);
    }
}

static void *hook_create_screen(void *a0, void *a1, void *a2, void *a3, void *a4, void *a5, void *a6, void *a7) {
    static unsigned int calls = 0;
    calls++;
    if (!g_ui_tid) g_ui_tid = (pid_t)syscall(SYS_gettid);
    unsigned long sid = (unsigned long)a1;
    fprintf(stderr, "[gpe-fb] view::create_screen #%u id=%#lx count=%lu this=%p ui_tid=%ld\n",
            calls, sid, (unsigned long)a3, a0, (long)g_ui_tid);
    /* ILCE-7CM2 2.01 opens the shooting container (0x347) directly
     * after power-on (0x308) or after closing Creators' App (0x1f4).
     * The opening of 0x347, not a key press, confirms setup is finished. */
    static unsigned long previous_screen = 0;
    static int shooting_started = 0;
    static int guide_checked = 0;
    unsigned long previous = previous_screen;
    previous_screen = sid;
    /* Publish before children are constructed. Screen zero is an OSD child. */
    if (sid) {
        if (sid == 0x29b) resume_live = current_screen == 0x343;
        if (sid == CREATORS_SETUP) setup_retries = 40;
        current_screen = sid;
        publish_number("/tmp/keybus/screen", sid);
    }
    void *result = g_real_create_screen ? g_real_create_screen(a0, a1, a2, a3, a4, a5, a6, a7) : NULL;
    // Language rows finish after the first layout pass. Schedule the same
    // trailing redraw used by the other menus without injecting any input.
    if (sid == 0x12d || sid == 0x23 || sid == 0x26 || sid == 0x28) g_key_sent_seq++;
    if (sid == 0x347UL && !shooting_started && (previous == 0x308UL || previous == 0x1f4UL)) {
        shooting_started = 1;
        if (previous == 0x1f4UL) mark_setup_progress("/tmp/keybus/setup_complete");
        publish_virtual_lens_hud();
        g_pending_open_screen = 0x344u;
    } else if (shooting_started && sid == 0x1e6UL && !guide_checked) {
        /* Restore only this guide's acknowledgement, once per power cycle. */
        guide_checked = 1;
        if (access("/tmp/keybus/guide_seen", F_OK) == 0) enqueue_ui_key(0x1acu);
    } else if (shooting_started && previous == 0x1e6UL && sid == 0x343UL) {
        mark_setup_progress("/tmp/keybus/guide_seen");
    }
    return result;
}

static unsigned long hook_lz_decode(void *object) {
    const unsigned char *p = (const unsigned char *)object;
    if (!p || !g_libobj_base) return 0;
    void *stream = *(void *const *)(p + 8), *image = *(void *const *)(p + 0x10);
    unsigned int format = *(const unsigned int *)(p + 0x18);
    unsigned int width = *(const unsigned short *)(p + 0x1c), height = *(const unsigned short *)(p + 0x1e);
    unsigned int input_size = *(const unsigned int *)(p + 0x20);
    unsigned int bpp = format == 1 ? 4 : format == 7 ? 2 : format == 8 ? 1 : 0;
    if (!stream || !image || !bpp || !width || !height || width > 8192 || height > 8192 || !input_size || input_size > 0x1000000) return 0;
    unsigned long row_bytes = ((width + 15UL) & ~15UL) * bpp;
    unsigned long size = row_bytes * height;
    if (size > 0x1000000) return 0;
    const unsigned char *input = *(const unsigned char *const *)((const unsigned char *)stream + 0x10);
    if (sony_lz77_decode(input, input_size, 0, size)) return 0;
    unsigned int stride = 0;
    typedef void *(*lock_t)(void *, unsigned int *);
    typedef void (*unlock_t)(void *);
    void *output = ((lock_t)(g_libobj_base + 0x130de8UL))(image, &stride);
    if (!output) return 0;
    int rc = (stride == row_bytes) ? sony_lz77_decode(input, input_size, output, size) : 5;
    ((unlock_t)(g_libobj_base + 0x130e00UL))(image);
    // The 2.01 Fn grid loads its 70x60 icons asynchronously. Signal only
    // successful decodes after unlocking the image, never synthesize a key.
    if (rc == 0 && width == 70 && height == 60 && current_screen == FN_GRID)
        fn_icons_dirty = 1;
    static unsigned int ok_cnt = 0;
    if (rc == 0 && ++ok_cnt <= 10) {
        fprintf(stderr, "[gpe-fb] LZ77 decoded #%u fmt=%u %ux%u (%lu B)\n", ok_cnt, format, width, height, size);
    }
    return rc == 0;
}

// 2.01 converts raw keys into UI events here. Observe completion of
// the original dispatch, including reassigned keys and rejected events.
static uintptr_t dispatch_resume __attribute__((used));
extern long forward_dispatch(void *, const uint32_t *, unsigned, unsigned);
__asm__(".text\n.align 2\nforward_dispatch:\n"
        "sub sp,sp,#0x480\nstp x29,x30,[sp,#-96]!\nmov x29,sp\nstp x19,x20,[sp,#16]\n"
        "adrp x16,dispatch_resume\nldr x16,[x16,#:lo12:dispatch_resume]\nbr x16\n");

static unsigned (*keybus_sequence)(void);
static unsigned (*keybus_inhibit)(void);
unsigned begin_media_edit(unsigned screen, int toggle);
void end_media_edit(unsigned rev, unsigned before, unsigned after, long rc);

static long observe_dispatch(void *manager, const uint32_t *event, unsigned a, unsigned b) {
    unsigned seq = event && event[0] == 0 ? keybus_sequence() : 0;
    unsigned code = seq ? event[2] : 0;
    unsigned before = current_screen;
    unsigned inhibit = seq && keybus_inhibit ? keybus_inhibit() : 0;
    int toggle_format = before == 0x15d && (code == 0x2030000 || code == 0x2030001);
    unsigned rev = (code == 0x201000c || toggle_format) ? begin_media_edit(before, toggle_format) : 0;
    long rc = forward_dispatch(manager, event, a, b);
    if (rev) end_media_edit(rev, before, current_screen, toggle_format ? -1 : rc);
    if (seq) {
        FILE *out = fopen("/tmp/keybus/ui_event", "w");
        if (out) {
            fprintf(out, "%u %u %u %lu %ld %u\n", seq, code, before, current_screen, rc, inhibit);
            fclose(out);
        }
    }
    return rc;
}

static void install_dispatch_observer(void) {
    uint32_t *entry = (void *)(g_appfw_base + 0x1e79d64);
    const uint32_t signature[] = {0xd11203ff, 0xa9ba7bfd, 0x910003fd, 0xa90153f3};
    keybus_inhibit = dlsym(RTLD_DEFAULT, "keybus_inhibit");
    keybus_sequence = dlsym(RTLD_DEFAULT, "keybus_sequence");
    if (!keybus_sequence || memcmp(entry, signature, sizeof(signature)) ||
        mprotect((void *)((uintptr_t)entry & ~4095UL), 4096, PROT_READ | PROT_WRITE | PROT_EXEC)) {
        fprintf(stderr, "[input] dispatch observer unavailable\n");
        return;
    }
    dispatch_resume = (uintptr_t)(entry + 4);
    entry[0] = 0x58000050;
    entry[1] = 0xd61f0200;
    uintptr_t observer = (uintptr_t)observe_dispatch;
    memcpy(entry + 2, &observer, sizeof(observer));
    __builtin___clear_cache((char *)entry, (char *)(entry + 4));
}

static int find_bases_cb(struct dl_phdr_info *info, size_t size, void *data) {
    (void)size; (void)data;
    if (info->dlpi_name) {
        if (!g_appfw_base && strstr(info->dlpi_name, "appFw.so")) g_appfw_base = info->dlpi_addr;
        if (!g_libobj_base && strstr(info->dlpi_name, "libObj.so")) g_libobj_base = info->dlpi_addr;
    }
    return 0;
}

// libObj computes a monotonic deadline for a realtime condition variable.
// Correct the clock before the first wait, otherwise each wait spins until
// its deadline and starves the other boot threads on the single guest CPU.
static int fix_wait_clock(struct dl_phdr_info *info, size_t size, void *data) {
    (void)size;
    if (!info->dlpi_name || !strstr(info->dlpi_name, "libObj.so")) return 0;
    const uintptr_t offset = 0x101d78UL;
    for (int i = 0; i < info->dlpi_phnum; ++i) {
        const ElfW(Phdr) *ph = &info->dlpi_phdr[i];
        if (ph->p_type != PT_LOAD || !(ph->p_flags & PF_X) ||
            offset < ph->p_vaddr || offset + 4 > ph->p_vaddr + ph->p_filesz) continue;
        uint32_t *ins = (uint32_t *)(info->dlpi_addr + offset);
        if (*ins != 0x52800020u) break; /* mov w0, #CLOCK_MONOTONIC */
        void *page = (void *)((uintptr_t)ins & ~0xfffUL);
        if (mprotect(page, 4096, PROT_READ | PROT_WRITE | PROT_EXEC) != 0) return 1;
        *ins = 0x52800000u; /* mov w0, #CLOCK_REALTIME */
        __builtin___clear_cache((char *)ins, (char *)(ins + 1));
        mprotect(page, 4096, PROT_READ | PROT_EXEC);
        break;
    }
    atomic_store((_Atomic int *)data, 1);
    return 1;
}

void prepare_wait_clock(void) {
    static _Atomic int checked;
    if (!atomic_load(&checked)) dl_iterate_phdr(fix_wait_clock, &checked);
}

static void install_appfw_and_lz_hooks(void) {
    if (g_hooks_installed) return;
    dl_iterate_phdr(find_bases_cb, NULL);
    prepare_wait_clock();
    if (g_appfw_base && g_libobj_base) {
        unsigned long slot_addr = g_appfw_base + 0x58dbf38UL;
        /* appFw may appear in the loader list before its imports are
         * relocated. Installing too early loses the UI thread callback. */
        if (*(volatile unsigned long *)slot_addr != g_appfw_base + 0x17cdb00UL) return;
        if (atomic_exchange(&g_hooks_installed, 1)) return;
        fprintf(stderr, "[gpe-fb] found appFw=%#lx libObj=%#lx\n", g_appfw_base, g_libobj_base);
        if (mprotect((void *)(slot_addr & ~0xfffUL), 4096, PROT_READ | PROT_WRITE) == 0) {
            g_real_create_screen = *(void *(**)(void *, void *, void *, void *, void *, void *, void *, void *))slot_addr;
            *(unsigned long *)slot_addr = (unsigned long)hook_create_screen;
            fprintf(stderr, "[gpe-fb] hooked view::create_screen (orig=appFw+%#lx)\n",
                    (unsigned long)g_real_create_screen - g_appfw_base);
        }
        unsigned long *lz_slot = (unsigned long *)(g_libobj_base + 0x277900UL);
        if (*lz_slot == g_libobj_base + 0x15a8b8UL &&
            mprotect((void *)((unsigned long)lz_slot & ~0xfffUL), 4096, PROT_READ | PROT_WRITE) == 0) {
            *lz_slot = (unsigned long)hook_lz_decode;
            fprintf(stderr, "[gpe-fb] hooked libObj Lz77Decoder::decodeImpl!\n");
        }
        /* Patch appFw+0x183f0c8 (ds_board::init size<=0x1569f check -> nop) so ds_board populates its 1 MiB buffer */
        unsigned long ds_chk = g_appfw_base + 0x183f0c8UL;
        if (mprotect((void *)(ds_chk & ~0xfffUL), 4096, PROT_READ | PROT_WRITE | PROT_EXEC) == 0) {
            uint32_t *ins = (uint32_t *)ds_chk;
            if (*ins == 0x5401a3e9u) {
                *ins = 0xd503201fu; /* nop */
                __builtin___clear_cache((char *)ins, (char *)(ins + 1));
                fprintf(stderr, "[gpe-fb] patched appFw+0x183f0c8 ds_board::init size check -> nop\n");
            }
        }
        /* Patch appFw+0x35aa6e0 (backup_get_language_dst): ldrsb w0,[x29,#79] -> mov w0, #1 (ALLLANG) */
        unsigned long lang_ins = g_appfw_base + 0x35aa6e0UL;
        if (mprotect((void *)(lang_ins & ~0xfffUL), 4096, PROT_READ | PROT_WRITE | PROT_EXEC) == 0) {
            uint32_t *ins = (uint32_t *)lang_ins;
            if (*ins == 0x39c13fa0u) {
                *ins = 0x52800020u; /* mov w0, #1 */
                __builtin___clear_cache((char *)ins, (char *)(ins + 1));
                fprintf(stderr, "[gpe-fb] patched appFw+0x35aa6e0 backup_get_language_dst -> ALLLANG(1)\n");
            }
        }
        /* Preload libInfraCrypt.so RTLD_GLOBAL so sequence_boot::run resolves iCrypt_* symbols */
        void *hcrypt = dlopen("/usr/lib/libInfraCrypt.so", RTLD_LAZY | RTLD_GLOBAL);
        fprintf(stderr, "[gpe-fb] dlopen(/usr/lib/libInfraCrypt.so) -> %s\n", hcrypt ? "ok" : dlerror());
        install_dispatch_observer();
        install_playback(g_appfw_base);
        /* Patch appFw+0x1e770e4 to capture UI manager pointer */
        unsigned long mgr_ins = g_appfw_base + 0x1e770e4UL;
        if (mprotect((void *)(mgr_ins & ~0xfffUL), 8192, PROT_READ | PROT_WRITE | PROT_EXEC) == 0) {
            uint32_t *ins = (uint32_t *)mgr_ins;
            if (ins[0] == 0xa9b87bfdu && ins[1] == 0x910003fdu) {
                g_manager_continue_addr = (void *)(mgr_ins + 16UL);
                ins[0] = 0x58000050u; /* ldr x16, #8 */
                ins[1] = 0xd61f0200u; /* br x16 */
                *(unsigned long *)(mgr_ins + 8UL) = (unsigned long)gpe_manager_trampoline;
                __builtin___clear_cache((char *)ins, (char *)(ins + 4));
                fprintf(stderr, "[gpe-fb] hooked appFw+0x1e770e4 manager capture!\n");
            }
        }
        /* Patch appFw+0x179a1b0 (ldr w4, [x19, #2776] -> mov w4, #0) so in-screen UP/DOWN/LEFT redraws are never gated */
        unsigned long pend_ins = g_appfw_base + 0x179a1b0UL;
        if (mprotect((void *)(pend_ins & ~0xfffUL), 4096, PROT_READ | PROT_WRITE | PROT_EXEC) == 0) {
            uint32_t *ins = (uint32_t *)pend_ins;
            if (*ins == 0xb94ada64u) {
                *ins = 0x52800004u; /* mov w4, #0 */
                __builtin___clear_cache((char *)ins, (char *)(ins + 1));
                fprintf(stderr, "[gpe-fb] patched appFw+0x179a1b0 pending_draw_frames -> 0\n");
            }
        }
        /* Patch view_mp_aperture/shutter_speed/iso_sensitivity use_cp_mp_draw checks -> nop so AP renders native Shooting HUD */
        const struct { unsigned long off; uint32_t orig; const char *name; } hud_patches[3] = {
            { 0x181b688UL, 0x35000580u, "view_mp_aperture" },
            { 0x181d08cUL, 0x35000560u, "view_mp_shutter_speed" },
            { 0x181ca44UL, 0x350004a0u, "view_mp_iso_sensitivity" },
        };
        for (int i = 0; i < 3; i++) {
            unsigned long addr = g_appfw_base + hud_patches[i].off;
            if (mprotect((void *)(addr & ~0xfffUL), 4096, PROT_READ | PROT_WRITE | PROT_EXEC) == 0) {
                uint32_t *ins = (uint32_t *)addr;
                if (*ins == hud_patches[i].orig) {
                    *ins = 0xd503201fu; /* nop */
                    __builtin___clear_cache((char *)ins, (char *)(ins + 1));
                    fprintf(stderr, "[gpe-fb] patched %s use_cp_mp_draw -> nop\n", hud_patches[i].name);
                }
            }
        }
        /* Patch appFw+0x35115b8 (check_and_connect_infra_pin): mov w0, #0; ret (no CP imaging pins) */
        unsigned long pin_ins = g_appfw_base + 0x35115b8UL;
        if (mprotect((void *)(pin_ins & ~0xfffUL), 4096, PROT_READ | PROT_WRITE | PROT_EXEC) == 0) {
            uint32_t *ins = (uint32_t *)pin_ins;
            if (*ins == 0xa9b87bfdu) {
                ins[0] = 0x52800000u; /* mov w0, #0 */
                ins[1] = 0xd65f03c0u; /* ret */
                __builtin___clear_cache((char *)ins, (char *)(ins + 2));
                fprintf(stderr, "[gpe-fb] patched appFw+0x35115b8 check_and_connect_infra_pin -> return 0\n");
            }
        }
    }
}

unsigned long _ZN2ux6wgtsys12WidgetSystem10notifyDrawEv(void *self) {
    if (!g_real_notify_draw) g_real_notify_draw = dlsym(RTLD_NEXT, "_ZN2ux6wgtsys12WidgetSystem10notifyDrawEv");
    if (self) g_widget_sys = self;
    return g_real_notify_draw ? g_real_notify_draw(self) : 0;
}

unsigned long _ZN2ux6gfxeng14GraphicsEngine15drawFramebufferEv(void *self) {
    static unsigned long (*real_fn)(void *) = NULL;
    static unsigned int cnt = 0;
    if (!real_fn) real_fn = dlsym(RTLD_NEXT, "_ZN2ux6gfxeng14GraphicsEngine15drawFramebufferEv");
    install_appfw_and_lz_hooks();
    cnt++;
    if (cnt <= 10) fprintf(stderr, "[gpe-fb] drawFramebuffer #%u self=%p\n", cnt, self);
    g_draw_tid = (pid_t)syscall(SYS_gettid);
    unsigned long r = real_fn ? real_fn(self) : 0;
    g_draw_tid = 0;
    if (cnt <= 10) fprintf(stderr, "[gpe-fb] drawFramebuffer #%u -> %#lx\n", cnt, r);
    return r;
}
