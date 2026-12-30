#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/mman.h>
#include <unistd.h>
#include <stdlib.h>
#include <pthread.h>

/*
 * Minimal LD_PRELOAD device virtualizer for Sony A7C II userspace in unkernel.wasm.
 * Virtualizes /dev/mem -> anonymous RW RAM so Sony libs (libMWF, libgpe, etc.)
 * don't dereference MAP_FAILED/NULL.
 */

static int g_devmem_fds[1024];
static int g_vdev_fds[1024];

static int is_devmem_fd(int fd) {
    return fd >= 0 && fd < 1024 && g_devmem_fds[fd];
}
static int is_vdev_fd(int fd) {
    return fd >= 0 && fd < 1024 && g_vdev_fds[fd];
}

static int (*real_open)(const char *, int, ...) = NULL;
static int (*real_open64)(const char *, int, ...) = NULL;
static FILE *(*real_fopen)(const char *, const char *) = NULL;
static FILE *(*real_fopen64)(const char *, const char *) = NULL;
static int (*real_close)(int) = NULL;
static int (*real_ioctl)(int, unsigned long, ...) = NULL;
static void *(*real_mmap)(void *, size_t, int, int, int, off_t) = NULL;
static void *(*real_mmap64)(void *, size_t, int, int, int, off_t) = NULL;

static void init_reals(void) {
    if (!real_open) real_open = dlsym(RTLD_NEXT, "open");
    if (!real_open64) real_open64 = dlsym(RTLD_NEXT, "open64");
    if (!real_fopen) real_fopen = dlsym(RTLD_NEXT, "fopen");
    if (!real_fopen64) real_fopen64 = dlsym(RTLD_NEXT, "fopen64");
    if (!real_close) real_close = dlsym(RTLD_NEXT, "close");
    if (!real_ioctl) real_ioctl = dlsym(RTLD_NEXT, "ioctl");
    if (!real_mmap) real_mmap = dlsym(RTLD_NEXT, "mmap");
    if (!real_mmap64) real_mmap64 = dlsym(RTLD_NEXT, "mmap64");
}

static const char *remap_path(const char *path) {
    if (path && (!strcmp(path, "/image_mmca") || !strcmp(path, "/image_rm2"))) return "/tmp/keybus/card.img";
    if (path && strcmp(path, "/proc/modules") == 0) return "/tmp/fake_proc_modules";
    if (path && strcmp(path, "TEXTRM_FONT_LIST") == 0) return "/tmp/TEXTRM_FONT_LIST";
    return path;
}

FILE *fopen(const char *path, const char *mode) {
    init_reals();
    return real_fopen(remap_path(path), mode);
}

FILE *fopen64(const char *path, const char *mode) {
    init_reals();
    return (real_fopen64 ? real_fopen64 : real_fopen)(remap_path(path), mode);
}

void prepare_wait_clock(void);

static int handle_open(int (*fn)(const char *, int, ...), const char *path, int flags, mode_t mode) {
    if (path && strcmp(path, "/dev/mem") == 0) {
        // libObj loads after the preload constructors. The graphics service
        // opens device memory before starting its timed waits.
        prepare_wait_clock();
        int fd = fn("/dev/zero", O_RDWR, 0);
        if (fd >= 0 && fd < 1024) g_devmem_fds[fd] = 1;
        fprintf(stderr, "[dev-shim] open(/dev/mem) -> virtual fd=%d\n", fd);
        return fd;
    }
    if (path && (strcmp(path, "/dev/stream") == 0 || strcmp(path, "/dev/stream2") == 0 ||
                 strcmp(path, "/dev/mcmn") == 0 || strcmp(path, "/dev/usb/kikilog") == 0)) {
        int fd = fn("/dev/zero", O_RDWR, 0);
        if (fd >= 0 && fd < 1024) g_vdev_fds[fd] = 1;
        fprintf(stderr, "[dev-shim] open(%s) -> virtual fd=%d\n", path, fd);
        return fd;
    }
    path = remap_path(path);
    int fd = fn(path, flags, mode);
    if (fd < 0 && path && strncmp(path, "/dev/", 5) == 0 && strcmp(path, "/dev/kmsg") != 0) {
        fprintf(stderr, "[dev-shim] FAILED open(%s) errno=%d\n", path, errno);
    }
    return fd;
}

int open(const char *path, int flags, ...) {
    init_reals();
    mode_t mode = 0;
    if (flags & O_CREAT) {
        va_list ap;
        va_start(ap, flags);
        mode = (mode_t)va_arg(ap, int);
        va_end(ap);
    }
    return handle_open(real_open, path, flags, mode);
}

int open64(const char *path, int flags, ...) {
    init_reals();
    mode_t mode = 0;
    if (flags & O_CREAT) {
        va_list ap;
        va_start(ap, flags);
        mode = (mode_t)va_arg(ap, int);
        va_end(ap);
    }
    return handle_open(real_open64 ? real_open64 : real_open, path, flags, mode);
}

int close(int fd) {
    init_reals();
    if (is_devmem_fd(fd)) g_devmem_fds[fd] = 0;
    if (is_vdev_fd(fd)) g_vdev_fds[fd] = 0;
    return real_close(fd);
}

int ioctl(int fd, unsigned long req, ...) {
    init_reals();
    va_list ap;
    va_start(ap, req);
    void *arg = va_arg(ap, void *);
    va_end(ap);
    if (is_devmem_fd(fd) || is_vdev_fd(fd)) {
        if (is_vdev_fd(fd)) {
            uint64_t *p = (uint64_t *)arg;
            fprintf(stderr, "[dev-shim] ioctl(vdev fd=%d, req=%#lx, arg=%p: %#lx %#lx %#lx %#lx)\n",
                    fd, req, arg,
                    p ? p[0] : 0UL, p ? p[1] : 0UL, p ? p[2] : 0UL, p ? p[3] : 0UL);
        }
        return 0;
    }
    return real_ioctl(fd, req, arg);
}

static int get_ddr_fd(void) {
    static int ddr_fd = -1;
    if (ddr_fd < 0) {
        ddr_fd = real_open("/tmp/virtual_ddr.bin", O_RDWR | O_CREAT, 0666);
        if (ddr_fd >= 0) {
            if (ftruncate(ddr_fd, 512L * 1024 * 1024) != 0) {}
        }
    }
    return ddr_fd;
}

static void *map_devmem(void *addr, size_t len, off_t off) {
    size_t mlen = len ? len : (1024 * 1024);
    unsigned long phys = (unsigned long)off;
    if (phys >= 0x410000000UL && phys + mlen <= 0x430000000UL) {
        int dfd = get_ddr_fd();
        if (dfd >= 0) {
            off_t foff = (off_t)(phys - 0x410000000UL);
            void *p = real_mmap(addr, mlen, PROT_READ | PROT_WRITE, MAP_SHARED, dfd, foff);
            if (p != MAP_FAILED) {
                fprintf(stderr, "[dev-shim] mmap-DDR(phys=%#lx, len=%#zx) -> %p\n", phys, mlen, p);
                return p;
            }
        }
    }
    void *p = real_mmap(addr, mlen, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    fprintf(stderr, "[dev-shim] mmap(/dev/mem, phys=%#lx, len=%#zx->%#zx) -> %p\n", phys, len, mlen, p);
    return p;
}

static void *map_vdev(void *addr, size_t len) {
    size_t mlen = len ? len : (1024 * 1024);
    void *p = real_mmap(addr, mlen, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    if (p == MAP_FAILED && mlen > 64 * 1024 * 1024) {
        p = real_mmap(addr, 64 * 1024 * 1024, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    }
    fprintf(stderr, "[dev-shim] mmap(vdev, len=%#zx) -> %p\n", len, p);
    return p;
}

void *mmap(void *addr, size_t len, int prot, int flags, int fd, off_t off) {
    init_reals();
    if (is_devmem_fd(fd)) return map_devmem(addr, len, off);
    if (is_vdev_fd(fd)) return map_vdev(addr, len);
    return real_mmap(addr, len, prot, flags, fd, off);
}

/* Virtualize Sony's GetLogicalAddress(phys, size, &out_va) -> returns 0 (kErrNone) */
int GetLogicalAddress(uint64_t phys, uint32_t size, void **out_va) {
    init_reals();
    size_t len = size ? ((size_t)size + 0xfffu) & ~0xfffu : 0x10000u;
    void *p = MAP_FAILED;
    if (phys >= 0x410000000ULL && phys + len <= 0x430000000ULL) {
        int dfd = get_ddr_fd();
        if (dfd >= 0) {
            off_t foff = (off_t)(phys - 0x410000000ULL);
            p = real_mmap(NULL, len, PROT_READ | PROT_WRITE, MAP_SHARED, dfd, foff);
        }
    }
    if (p == MAP_FAILED) {
        p = real_mmap(NULL, len, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    }
    if (p == MAP_FAILED) return -1;
    if (out_va) *out_va = p;
    fprintf(stderr, "[dev-shim] GetLogicalAddress(phys=%#lx, size=%#x) -> %p\n",
            (unsigned long)phys, size, p);
    return 0;
}

int infra_indctr_init(void) { return 0; }
int iCrypt_HasPublicKey(void) { return 0; }
int kikilog_set_notify_cb(unsigned int id) { (void)id; return 0; }
void _ZN8BTUtils_6BTBlog12BTBlogRecordEhtj(void *s, uint8_t a, uint16_t b, uint32_t c) { (void)s;(void)a;(void)b;(void)c; }

void *_Z17PhyKeyConfigAllociPi(int mode, int *out_size) {
    void *(*real_fn)(int, int *) = dlsym(RTLD_NEXT, "_Z17PhyKeyConfigAllociPi");
    void *p = real_fn ? real_fn(mode, out_size) : NULL;
    if (p) return p;
    int sz = (mode == 2) ? 48 : 8;
    p = calloc(1, (size_t)sz);
    if (out_size) *out_size = sz;
    fprintf(stderr, "[dev-shim] PhyKeyConfigAlloc(mode=%d) returned NULL -> fallback %dB at %p\n", mode, sz, p);
    return p;
}

void start_sd_worker(void);

int _ZN4sidb4InitERKNS_9initParamE(const void *param) {
    // Normally started by the camera system supervisor before SIDB.
    void (*init)(void) = dlsym(RTLD_DEFAULT, "mcmn_init");
    if (init) init();
    start_sd_worker();
    int (*real_fn)(const void *) = dlsym(RTLD_NEXT, "_ZN4sidb4InitERKNS_9initParamE");
    int rc = real_fn ? real_fn(param) : 0;
    fprintf(stderr, "[dev-shim] sidb::Init() -> %#x\n", rc);
    return 0;
}

// OSAL rejects Sony's extended RT priorities (117-121) in the guest.
// Keep MPR's normal queue workers and completion callbacks running.
void _ZN3mpr10ThreadInfo13GetThreadInfoEiR18__osal_thread_info(int id, uint32_t *info) {
    void (*get)(int, uint32_t *) = dlsym(RTLD_NEXT, "_ZN3mpr10ThreadInfo13GetThreadInfoEiR18__osal_thread_info");
    get(id, info);
    if (info[2] == 4 && info[9] > 99) info[9] = 80;
}

uint64_t Backup_read_8Byte(uint32_t id) {
    if (id == 0x00fa0191u) return 0x424000000ULL;
    if (id == 0x00fa0192u) return 0x02000000ULL;
    uint64_t (*real_fn)(uint32_t) = dlsym(RTLD_NEXT, "Backup_read_8Byte");
    return real_fn ? real_fn(id) : 0;
}

int Backup_nread(uint32_t id, void *buf, int size) {
    if (id == 0x0051004au && buf && size >= 24) {
        memset(buf, 0, (size_t)size);
        uint32_t *w = (uint32_t *)buf;
        w[1] = 2u; /* mode */
        w[2] = 1u; /* boot_type = normal power on */
        w[3] = 1u; /* eecap */
        w[5] = 1u; /* bis */
        fprintf(stderr, "[backup-shim] Backup_nread(0x51004a, size=%d) -> mode=2 boot_type=1\n", size);
        return size;
    }
    int (*real_fn)(uint32_t, void *, int) = dlsym(RTLD_NEXT, "Backup_nread");
    return real_fn ? real_fn(id, buf, size) : -1;
}

int Backup_read(uint32_t id, void *buf) {
    if (id == 0x0051004au && buf) {
        memset(buf, 0, 128);
        uint32_t *w = (uint32_t *)buf;
        w[1] = 2u; w[2] = 1u; w[3] = 1u; w[5] = 1u;
        fprintf(stderr, "[backup-shim] Backup_read(0x51004a) -> mode=2 boot_type=1\n");
        return 128;
    }
    int (*real_fn)(uint32_t, void *) = dlsym(RTLD_NEXT, "Backup_read");
    return real_fn ? real_fn(id, buf) : -1;
}

void __assert_fail(const char *assertion, const char *file, unsigned int line, const char *function) {
    fprintf(stderr, "\n[ASSERT_FAIL] %s:%u %s: %s\n",
            file ? file : "?", line, function ? function : "?", assertion ? assertion : "?");
    void **fp = (void **)__builtin_frame_address(0);
    for (int i = 0; i < 6 && fp && (uintptr_t)fp > 0x100000UL && ((uintptr_t)fp & 7UL) == 0; i++) {
        void *lr = fp[1];
        if (!lr) break;
        Dl_info dli = {0};
        dladdr(lr, &dli);
        fprintf(stderr, "  #%d %p (%s+%#lx %s)\n", i, lr,
                dli.dli_fname ? dli.dli_fname : "?",
                dli.dli_fbase ? (unsigned long)lr - (unsigned long)dli.dli_fbase : 0,
                dli.dli_sname ? dli.dli_sname : "?");
        void **next = (void **)fp[0];
        if (next <= fp) break;
        fp = next;
    }
    fflush(stderr);
    _exit(134);
}

void abort(void) {
    void *ra = __builtin_return_address(0);
    Dl_info dli = {0};
    dladdr(ra, &dli);
    fprintf(stderr, "\n[ABORT] caller=%p (%s+%#lx %s)\n",
            ra, dli.dli_fname ? dli.dli_fname : "?",
            dli.dli_fbase ? (unsigned long)ra - (unsigned long)dli.dli_fbase : 0,
            dli.dli_sname ? dli.dli_sname : "?");
    fflush(stderr);
    _exit(134);
}

void *mmap64(void *addr, size_t len, int prot, int flags, int fd, off_t off) {
    init_reals();
    if (is_devmem_fd(fd)) return map_devmem(addr, len, off);
    if (is_vdev_fd(fd)) return map_vdev(addr, len);
    return (real_mmap64 ? real_mmap64 : real_mmap)(addr, len, prot, flags, fd, off);
}

// Select the built-in file backend instead of the physical SD controller.
void mcmn_param_init(void) {
    void (*init)(void) = dlsym(RTLD_NEXT, "mcmn_param_init");
    void (*set)(int, unsigned) = dlsym(RTLD_NEXT, "mcmn_param_setul");
    if (init) init();
    if (set) set(0x69, 0);
}
