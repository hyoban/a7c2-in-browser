#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <pthread.h>
#include <signal.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <time.h>
#include <ucontext.h>
#include <unistd.h>
#include <fcntl.h>
#include <sys/stat.h>

static void segv_handler(int sig, siginfo_t *si, void *uctx) {
    ucontext_t *uc = (ucontext_t *)uctx;
    unsigned long pc = (unsigned long)uc->uc_mcontext.pc;
    unsigned long lr = (unsigned long)uc->uc_mcontext.regs[30];
    Dl_info dli_pc = {0}, dli_lr = {0};
    dladdr((void *)pc, &dli_pc);
    dladdr((void *)lr, &dli_lr);
    fprintf(stderr, "\n[CRASH] sig=%d addr=%p pc=%#lx (%s+%#lx %s) lr=%#lx (%s+%#lx %s)\n",
            sig, si->si_addr,
            pc, dli_pc.dli_fname ? dli_pc.dli_fname : "?",
            dli_pc.dli_fbase ? pc - (unsigned long)dli_pc.dli_fbase : 0,
            dli_pc.dli_sname ? dli_pc.dli_sname : "?",
            lr, dli_lr.dli_fname ? dli_lr.dli_fname : "?",
            dli_lr.dli_fbase ? lr - (unsigned long)dli_lr.dli_fbase : 0,
            dli_lr.dli_sname ? dli_lr.dli_sname : "?");
    fflush(stderr);
    _exit(128 + sig);
}

static void usr1_handler(int sig, siginfo_t *si, void *uctx) {
    (void)sig; (void)si;
    ucontext_t *uc = (ucontext_t *)uctx;
    unsigned long pc = (unsigned long)uc->uc_mcontext.pc;
    unsigned long fp = (unsigned long)uc->uc_mcontext.regs[29];
    Dl_info dli = {0};
    dladdr((void *)pc, &dli);
    char buf[512];
    int n = snprintf(buf, sizeof(buf), "[SAMPLE] tid=%ld pc=%s+%#lx",
                     (long)syscall(178),
                     dli.dli_fname ? dli.dli_fname : "?",
                     dli.dli_fbase ? pc - (unsigned long)dli.dli_fbase : pc);
    for (int f = 0; f < 5 && fp > 0x10000UL && (fp & 7UL) == 0; f++) {
        unsigned long next_fp = *(unsigned long *)fp;
        unsigned long ret_pc = *(unsigned long *)(fp + 8);
        if (!ret_pc) break;
        Dl_info fdli = {0};
        dladdr((void *)ret_pc, &fdli);
        n += snprintf(buf + n, sizeof(buf) - (size_t)n, " <- %s+%#lx",
                      fdli.dli_fname ? strrchr(fdli.dli_fname, '/') ? strrchr(fdli.dli_fname, '/') + 1 : fdli.dli_fname : "?",
                      fdli.dli_fbase ? ret_pc - (unsigned long)fdli.dli_fbase : ret_pc);
        if (next_fp <= fp || next_fp - fp > 0x100000UL) break;
        fp = next_fp;
    }
    fprintf(stderr, "%s\n", buf);
    fflush(stderr);
}

__attribute__((constructor))
static void install_crash_handler(void) {
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_sigaction = segv_handler;
    sa.sa_flags = SA_SIGINFO;
    sigaction(SIGSEGV, &sa, NULL);
    sigaction(SIGBUS, &sa, NULL);
    sigaction(SIGABRT, &sa, NULL);
    sa.sa_sigaction = usr1_handler;
    sigaction(SIGUSR1, &sa, NULL);
}

#define MAX_QUEUES 2048
#define MAX_SEMS   2048
#define MAX_Q_MSGS 256
#define MSG_MAGIC  0x55495043u

typedef struct {
    uint32_t magic;
    uint32_t qid;
    uint32_t size;
    uint32_t src;
    int32_t  pri;
    uint32_t input_seq;
} MsgHeader;

// Carry the keybus sequence in private queue metadata, never in Sony's payload.
static __thread unsigned input_seq;
void keybus_tag(void *message, unsigned seq) {
    MsgHeader *hdr = (MsgHeader *)message - 1;
    if (hdr->magic == MSG_MAGIC) hdr->input_seq = seq;
}
unsigned keybus_sequence(void) { return input_seq; }

// Rate-limit individual trace entries, but retain exact per-service counts
// for diagnostic exports. No message payloads leave the service.
typedef struct { unsigned id, calls, bytes, command; const char *kind; } StubCount;
static StubCount services[64];
static unsigned service_count, overflow;
static pthread_mutex_t service_lock = PTHREAD_MUTEX_INITIALIZER;

void keybus_service_counts(void) {
    StubCount snapshot[64];
    pthread_mutex_lock(&service_lock);
    unsigned count = service_count, extra = overflow;
    memcpy(snapshot, services, count * sizeof(*snapshot));
    pthread_mutex_unlock(&service_lock);
    FILE *out = fopen("/tmp/keybus/service_counts", "w");
    if (!out) return;
    for (unsigned i = 0; i < count; ++i)
        fprintf(out, "%s %#x x%u bytes=%u cmd=%#x\n", snapshot[i].kind, snapshot[i].id,
                snapshot[i].calls, snapshot[i].bytes, snapshot[i].command);
    if (extra) fprintf(out, "other x%u\n", extra);
    fclose(out);
}

static void trace_stub(unsigned id, const char *kind, unsigned bytes, unsigned command) {
    pthread_mutex_lock(&service_lock);
    unsigned i = 0;
    while (i < service_count && (services[i].id != id || services[i].bytes != bytes ||
           services[i].command != command)) ++i;
    if (i == service_count && i < sizeof(services)/sizeof(*services))
        services[service_count++] = (StubCount){id, 0, bytes, command, kind};
    unsigned n = i < service_count ? ++services[i].calls : 0;
    if (!n) ++overflow;
    pthread_mutex_unlock(&service_lock);
    if (!n || (n & (n-1))) return;
    FILE *out = fopen("/tmp/keybus/service_stub", "w");
    if (out) {
        fprintf(out, "%s %#x x%u", kind, id, n);
        fclose(out);
    }
}

typedef int (*osal_cb_t)(void *msg, unsigned long arg);

typedef struct {
    int used;
    uint32_t id;
    pthread_mutex_t mtx;
    pthread_cond_t cv;
    void *msgs[MAX_Q_MSGS];
    int head, tail, count;
    osal_cb_t async_cb;
    unsigned long async_arg;
    osal_cb_t sync_cb;
    unsigned long sync_arg;
    int sock_started;
} MsgQueue;

typedef struct {
    int used;
    uint32_t id;
    pthread_mutex_t mtx;
    pthread_cond_t cv;
    int count;
    int waiters;
} SemObj;

typedef struct {
    uint32_t qid;
    uint32_t src;
    uint32_t size;
    uint32_t is_sync;
} WireReq;

typedef struct {
    int32_t ret;
    uint32_t size;
} WireResp;

static pthread_mutex_t g_tbl_mtx = PTHREAD_MUTEX_INITIALIZER;
static MsgQueue g_queues[MAX_QUEUES];
static SemObj   g_sems[MAX_SEMS];
static uint32_t g_next_dyn_id = 0x00100001u;

static int log_enabled(void) {
    // Per-message tracing is expensive in the guest. Keep it opt-in even after appFw loads.
    static int enabled = -1;
    if (enabled < 0) {
        const char *e = getenv("UIPC_SHIM_LOG");
        enabled = (e && e[0] == '1') ? 1 : 0;
    }
    return enabled;
}

static void uipc_log(const char *fmt, ...) {
    if (!log_enabled()) return;
    va_list ap;
    va_start(ap, fmt);
    fprintf(stderr, "[uipc:%d] ", (int)getpid());
    vfprintf(stderr, fmt, ap);
    fprintf(stderr, "\n");
    va_end(ap);
}

static int read_full(int fd, void *buf, size_t n) {
    uint8_t *p = (uint8_t *)buf;
    while (n > 0) {
        ssize_t r = read(fd, p, n);
        if (r <= 0) return -1;
        p += r;
        n -= (size_t)r;
    }
    return 0;
}

static int write_full(int fd, const void *buf, size_t n) {
    const uint8_t *p = (const uint8_t *)buf;
    while (n > 0) {
        ssize_t w = write(fd, p, n);
        if (w <= 0) return -1;
        p += w;
        n -= (size_t)w;
    }
    return 0;
}

static void sock_path_for(uint32_t qid, char *buf, size_t len) {
    snprintf(buf, len, "/tmp/uipc_q_%08x.sock", qid);
}

static MsgQueue *find_queue(uint32_t id) {
    pthread_mutex_lock(&g_tbl_mtx);
    for (int i = 0; i < MAX_QUEUES; i++) {
        if (g_queues[i].used && g_queues[i].id == id) {
            pthread_mutex_unlock(&g_tbl_mtx);
            return &g_queues[i];
        }
    }
    pthread_mutex_unlock(&g_tbl_mtx);
    return NULL;
}

static MsgQueue *get_or_create_queue(uint32_t id) {
    pthread_mutex_lock(&g_tbl_mtx);
    int free_idx = -1;
    for (int i = 0; i < MAX_QUEUES; i++) {
        if (g_queues[i].used && g_queues[i].id == id) {
            pthread_mutex_unlock(&g_tbl_mtx);
            return &g_queues[i];
        }
        if (!g_queues[i].used && free_idx < 0) free_idx = i;
    }
    if (free_idx < 0) {
        pthread_mutex_unlock(&g_tbl_mtx);
        return NULL;
    }
    MsgQueue *q = &g_queues[free_idx];
    memset(q, 0, sizeof(*q));
    q->used = 1;
    q->id = id;
    pthread_mutex_init(&q->mtx, NULL);
    pthread_cond_init(&q->cv, NULL);
    pthread_mutex_unlock(&g_tbl_mtx);
    return q;
}

static SemObj *get_or_create_sem(uint32_t id) {
    pthread_mutex_lock(&g_tbl_mtx);
    int free_idx = -1;
    for (int i = 0; i < MAX_SEMS; i++) {
        if (g_sems[i].used && g_sems[i].id == id) {
            pthread_mutex_unlock(&g_tbl_mtx);
            return &g_sems[i];
        }
        if (!g_sems[i].used && free_idx < 0) free_idx = i;
    }
    if (free_idx < 0) {
        pthread_mutex_unlock(&g_tbl_mtx);
        return NULL;
    }
    SemObj *s = &g_sems[free_idx];
    memset(s, 0, sizeof(*s));
    s->used = 1;
    s->id = id;
    s->count = 1; /* Sony OSAL static/dynamic bsems are mutexes (initial count = 1) */
    pthread_mutex_init(&s->mtx, NULL);
    pthread_cond_init(&s->cv, NULL);
    pthread_mutex_unlock(&g_tbl_mtx);
    return s;
}

int osal_valloc_msg_wait(unsigned int id, void **message, unsigned int size, unsigned int count) {
    (void)count;
    if (!message) return -1;
    size_t alloc_size = sizeof(MsgHeader) + (size ? size : 16);
    MsgHeader *hdr = (MsgHeader *)calloc(1, alloc_size);
    if (!hdr) return -1;
    hdr->magic = MSG_MAGIC;
    hdr->qid = id;
    hdr->size = size;
    *message = (void *)(hdr + 1);
    return 0;
}

int osal_free_msg(unsigned int id, void *message) {
    (void)id;
    if (!message) return 0;
    MsgHeader *hdr = ((MsgHeader *)message) - 1;
    if (hdr->magic == MSG_MAGIC) {
        hdr->magic = 0;
        free(hdr);
    }
    return 0;
}

void osal_set_msg_src(void *message, unsigned int src) {
    if (!message) return;
    MsgHeader *hdr = ((MsgHeader *)message) - 1;
    if (hdr->magic == MSG_MAGIC) hdr->src = src;
}

unsigned int osal_get_msg_src(void *message) {
    if (!message) return 0;
    MsgHeader *hdr = ((MsgHeader *)message) - 1;
    return (hdr->magic == MSG_MAGIC) ? hdr->src : 0;
}

void osal_set_msg_pri(void *message, int pri) {
    if (!message) return;
    MsgHeader *hdr = ((MsgHeader *)message) - 1;
    if (hdr->magic == MSG_MAGIC) hdr->pri = pri;
}

int osal_get_msg_pri(void *message) {
    if (!message) return 0;
    MsgHeader *hdr = ((MsgHeader *)message) - 1;
    return (hdr->magic == MSG_MAGIC) ? hdr->pri : 0;
}

unsigned int osal_msg_size(void *message) {
    if (!message) return 0;
    MsgHeader *hdr = ((MsgHeader *)message) - 1;
    return (hdr->magic == MSG_MAGIC) ? hdr->size : 0;
}

static void *queue_sock_thread(void *arg) {
    MsgQueue *q = (MsgQueue *)arg;
    char path[108];
    sock_path_for(q->id, path, sizeof(path));
    unlink(path);
    int srv = socket(AF_UNIX, SOCK_STREAM, 0);
    if (srv < 0) return NULL;
    struct sockaddr_un addr;
    memset(&addr, 0, sizeof(addr));
    addr.sun_family = AF_UNIX;
    strncpy(addr.sun_path, path, sizeof(addr.sun_path) - 1);
    if (bind(srv, (struct sockaddr *)&addr, sizeof(addr)) < 0 || listen(srv, 16) < 0) {
        close(srv);
        return NULL;
    }
    for (;;) {
        int cli = accept(srv, NULL, NULL);
        if (cli < 0) continue;
        WireReq req;
        if (read_full(cli, &req, sizeof(req)) == 0 && req.size <= 65536) {
            void *msg = NULL;
            if (osal_valloc_msg_wait(req.qid, &msg, req.size, 1) == 0) {
                osal_set_msg_src(msg, req.src);
                if (req.size == 0 || read_full(cli, msg, req.size) == 0) {
                    pthread_mutex_lock(&q->mtx);
                    osal_cb_t cb = req.is_sync ? (q->sync_cb ? q->sync_cb : q->async_cb) : q->async_cb;
                    unsigned long cb_arg = req.is_sync ? (q->sync_cb ? q->sync_arg : q->async_arg) : q->async_arg;
                    if (cb) {
                        pthread_mutex_unlock(&q->mtx);
                        int rc = cb(msg, cb_arg);
                        if (req.is_sync) {
                            WireResp resp = { rc, req.size };
                            write_full(cli, &resp, sizeof(resp));
                            if (req.size) write_full(cli, msg, req.size);
                        }
                        osal_free_msg(req.qid, msg);
                    } else {
                        if (q->count < MAX_Q_MSGS) {
                            q->msgs[q->tail] = msg;
                            q->tail = (q->tail + 1) % MAX_Q_MSGS;
                            q->count++;
                            pthread_cond_signal(&q->cv);
                        } else {
                            osal_free_msg(req.qid, msg);
                        }
                        pthread_mutex_unlock(&q->mtx);
                        if (req.is_sync) {
                            WireResp resp = { 0, req.size };
                            write_full(cli, &resp, sizeof(resp));
                            if (req.size) write_full(cli, msg, req.size);
                        }
                    }
                } else {
                    osal_free_msg(req.qid, msg);
                }
            }
        }
        close(cli);
    }
    return NULL;
}

static void ensure_queue_socket(MsgQueue *q) {
    (void)q;
    /* Single-process im.elf: avoid spawning hundreds of socket listener threads */
}

static int try_remote_send(uint32_t qid, void *message, int is_sync, int *out_rc) {
    char path[108];
    sock_path_for(qid, path, sizeof(path));
    int fd = socket(AF_UNIX, SOCK_STREAM, 0);
    if (fd < 0) return 0;
    struct sockaddr_un addr;
    memset(&addr, 0, sizeof(addr));
    addr.sun_family = AF_UNIX;
    strncpy(addr.sun_path, path, sizeof(addr.sun_path) - 1);
    if (connect(fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        close(fd);
        return 0;
    }
    uint32_t sz = osal_msg_size(message);
    WireReq req = { qid, osal_get_msg_src(message), sz, (uint32_t)is_sync };
    if (write_full(fd, &req, sizeof(req)) < 0 || (sz && write_full(fd, message, sz) < 0)) {
        close(fd);
        return 0;
    }
    if (is_sync) {
        WireResp resp;
        if (read_full(fd, &resp, sizeof(resp)) == 0) {
            if (resp.size && resp.size <= sz) read_full(fd, message, resp.size);
            if (out_rc) *out_rc = resp.ret;
        }
    } else if (out_rc) {
        *out_rc = 0;
    }
    close(fd);
    return 1;
}

int osal_snd_sync_direct(unsigned int id, void *message);

int osal_init_msgq(unsigned int id) {
    MsgQueue *q = get_or_create_queue(id);
    if (q) ensure_queue_socket(q);
    return 0;
}

static int g_after_poweron = 0;

// Deliver the switch edge to the registered appFw shutdown listener.
// Returning from the callback is distinct from receiving its UPM ACK.
int upm_switch_off(void) {
    const unsigned dest = 0x80920168u;
    MsgQueue *q = find_queue(dest);
    if (!q) return -1;
    pthread_mutex_lock(&q->mtx);
    int registered = q->sync_cb != NULL;
    pthread_mutex_unlock(&q->mtx);
    if (!registered) return -1;
    unsigned *msg = NULL;
    if (osal_valloc_msg_wait(dest, (void **)&msg, 16, 1) || !msg) return -1;
    msg[0] = 0x92015a;
    msg[1] = 1;
    msg[2] = msg[3] = 0;
    osal_set_msg_src(msg, 0x80920021u);
    int rc = osal_snd_sync_direct(dest, msg);
    osal_free_msg(dest, msg);
    return rc;
}

static void *upm_poweron_thread(void *arg) {
    uint32_t client_q = (uint32_t)(uintptr_t)arg;
    /* 0x80920168 is appFw's POWER_OFF listener (0x92015a triggers shutdown!); only reply to 0x80920169 */
    if (client_q != 0x80920169u) {
        return NULL;
    }
    void *reply = NULL;
    if (osal_valloc_msg_wait(client_q, &reply, 16, 1) == 0) {
        uint32_t *rw = (uint32_t *)reply;
        rw[0] = 0x0092015au; /* INFRA_POWER_ON */
        rw[1] = 1u;          /* factor = 1 (power switch) */
        rw[2] = 0u;
        rw[3] = 0u;
        osal_set_msg_src(reply, 0x80920021u);
        fprintf(stderr, "[upm-shim] sending INFRA_POWER_ON (0x92015a) to registrant %#x\n", client_q);
        int rc = osal_snd_sync_direct(client_q, reply);
        fprintf(stderr, "[upm-shim] INFRA_POWER_ON to %#x returned rc=%d\n", client_q, rc);
        osal_free_msg(client_q, reply);
    }
    return NULL;
}

/* Single physical SD slot on the RM2 channel. MediaDetect queries the
 * removable-media service, subscribes, then receives seven-byte port events. */
#define RM_SERVICE 0x80d9016eu
#define RM_PORT_SOURCE 0x8028017cu
static unsigned rm_subscriber;
static unsigned char rm_port;
static pthread_mutex_t rm_lock = PTHREAD_MUTEX_INITIALIZER;
int osal_snd_msg(unsigned int id, void *message);

static void rm_notify(unsigned queue, unsigned char port, int initial) {
    unsigned source = initial ? queue : RM_PORT_SOURCE;
    const unsigned char payload[] = {2, 0, 0, 2, 0, port, 0};
    void *msg = NULL;
    if (queue && !osal_valloc_msg_wait(source, &msg, sizeof(payload), 1) && msg) {
        memcpy(msg, payload, sizeof(payload));
        osal_set_msg_src(msg, source);
        osal_snd_msg(queue, msg);
    }
}

void sd_update_port(int present) {
    unsigned state = present ? 2 : 0;
    pthread_mutex_lock(&rm_lock);
    unsigned notify = 0;
    if ((rm_port & 2) != state) {
        /* Upper nibble is a wrapping removal counter. */
        rm_port = (rm_port & 0xf0) + (present ? 2 : 16);
        notify = rm_subscriber;
    }
    unsigned char port = rm_port;
    pthread_mutex_unlock(&rm_lock);
    rm_notify(notify, port, 0);
}

static int rm_request(uint32_t *request, unsigned bytes) {
    if (!request || bytes < 24 || bytes > 136) return -1;
    unsigned dest = request[2], op = request[0], notify = 0;
    if (!dest || dest == RM_SERVICE) return -1;
    if (op == 9) sd_update_port(access("/tmp/sdcard/DCIM", F_OK) == 0);
    uint32_t *reply = NULL;
    if (osal_valloc_msg_wait(dest, (void **)&reply, bytes, 1) || !reply) return -1;
    memcpy(reply, request, bytes);
    pthread_mutex_lock(&rm_lock);
    unsigned char port = rm_port;
    reply[3] = 0;
    if (request[1] != ((bytes - 24) << 16 | 1)) {
        reply[3] = 0x80000001u;
    } else if (op == 9 && bytes == 136) {
        // Three 36-byte channel descriptors. Only channel 1 carries media.
        memset(reply + 6, 0, 112);
        reply[6] = 1;
        reply[16] = 1;
        reply[17] = 2;
        // MediaMount caches the channel mask at boot, even with an
        // empty slot. Only the port events carry current presence.
        reply[18] = 2;
        reply[20] = 0x20;
        reply[25] = 2;
    } else if (op == 2 && bytes == 32 && request[6] == 0x102) {
        if (port & 2) reply[7] = 3;
        else reply[3] = 0x80010002u;
    } else if (op == 3 && bytes == 28 && request[6] != RM_SERVICE) {
        notify = rm_subscriber = request[6];
    } else {
        reply[3] = 0x80000002u;
    }
    pthread_mutex_unlock(&rm_lock);
    osal_set_msg_src(reply, RM_SERVICE);
    osal_snd_msg(dest, reply);
    rm_notify(notify, port, 1);
    osal_free_msg(RM_SERVICE, request);
    return 0;
}

// RelMsgReceiver uses 403d to set/clear reasons, and 4040 to query a
// subset. A successful set ACK is independent of the effective mask.
static unsigned release_inhibit;
unsigned keybus_inhibit(void) {
    return __atomic_load_n(&release_inhibit, __ATOMIC_ACQUIRE);
}

static int release_request(unsigned id, void *message, unsigned cmd) {
    const unsigned *q = message;
    unsigned src = osal_get_msg_src(message);
    int set = cmd == 0x403d;
    unsigned size = set ? 12 : 16;
    if (!src || osal_msg_size(message) != (set ? 16 : 12) || (set && q[3] > 1)) return -1021;
    unsigned *reply = NULL;
    int rc = osal_valloc_msg_wait(src, (void **)&reply, size, 1);
    if (rc || !reply) return rc ? rc : -1021;
    unsigned mask = q[2];
    if (set) {
        if (q[3]) __atomic_fetch_or(&release_inhibit, mask, __ATOMIC_ACQ_REL);
        else __atomic_fetch_and(&release_inhibit, ~mask, __ATOMIC_ACQ_REL);
    }
    unsigned active = keybus_inhibit();
    unsigned matched = set ? 0 : active & mask;
    reply[0] = (cmd << 16) | 1;
    reply[1] = q[1];
    reply[2] = matched ? 0xf001 : 0xf000;
    if (!set) reply[3] = matched;
    fprintf(stderr, "[uipc-shim] CP_RELEASE cmd=%x mask=%x set=%u active=%x\n",
            cmd, mask, set ? q[3] : 2, active);
    osal_set_msg_src(reply, id);
    rc = osal_snd_msg(src, reply);
    if (rc) osal_free_msg(src, reply);
    osal_free_msg(id, message);
    return 0;
}

/* ILCE-7CM2 2.01 registers the startup slice at CP slot 20, not
 * beeplist ID 20. Only read the local asset on a guest play request. */
static void startup_sound(uint16_t cmd, const uint8_t *q, unsigned size) {
    static unsigned registered, route, volume;
    if (size != (unsigned)(q[4] | q[5] << 8) || q[6] != 1 || q[7] != 0x80) return;
    if (cmd == 0x329 && size == 40 && q[20] == 20) {
        uint32_t bytes;
        memcpy(&bytes, q + 16, sizeof(bytes));
        registered = q[22] == 1 && bytes == 0x2000;
    } else if (cmd == 0x32a && size == 10) {
        route = q[8] & 7;
    } else if (cmd == 0x32c && size == 10 && (q[9] == 0 || q[9] == 20)) {
        volume = q[8] <= 7 ? q[8] : 0;
    } else if (cmd == 0x32b && size == 16 && q[8] == 1 && q[10] == 20 &&
               registered && route && volume) {
        /* SysSound.bin + 0x97c0, 128-byte header then mono PCM16LE. */
        FILE *in = fopen("/usr/share/avsystemsound/SysSound.bin", "rb");
        if (!in) return;
        uint8_t packet[1 + 0x2000 - 128];
        packet[0] = volume;
        if (!fseek(in, 0x97c0 + 128, SEEK_SET) &&
            fread(packet + 1, 1, sizeof(packet) - 1, in) == sizeof(packet) - 1) {
            int fd = open("/tmp/keybus/startup_pcm", O_WRONLY | O_CREAT | O_TRUNC, 0644);
            if (fd >= 0) {
                write(fd, packet, sizeof(packet));
                close(fd);
            }
        }
        fclose(in);
    }
}

int osal_snd_msg(unsigned int id, void *message) {
    if (id == RM_SERVICE) return rm_request(message, osal_msg_size(message));
    uint32_t *w = (uint32_t *)message;
    if (id == 0x8f013au) {
        if (g_after_poweron && message) {
            uint32_t sz = osal_msg_size(message);
            const char *s = (sz > 32) ? ((const char *)message + 32) : ((const char *)message + 2);
            uint32_t slen = (sz > 32) ? (sz - 32) : (sz > 2 ? sz - 2 : 0);
            if (slen > 0 && s[0] >= 0x20 && s[0] < 0x7f) {
                fprintf(stderr, "[applog:%#x] %.*s\n", w ? (w[0] >> 16) : 0, (int)(slen > 96 ? 96 : slen), s);
            }
        }
        return 0;
    }
    uipc_log("snd_msg q=%#x sz=%u w0=%#x w1=%#x w2=%#x", id, osal_msg_size(message),
             w ? w[0] : 0, w ? w[1] : 0, w ? w[2] : 0);
    /* Emulate minimal UPM (0x80920021) power-on handshake for ANY registrant (im.elf, appFw.so, etc.) */
    if (id == 0x80920021u && w) {
        if (w[0] == 0x0092016eu && w[1] != 0) {
            uint32_t client_q = w[1];
            if (client_q == 0x80920169u) {
                upm_poweron_thread((void *)(uintptr_t)client_q);
            } else {
                pthread_t th;
                pthread_attr_t attr;
                pthread_attr_init(&attr);
                pthread_attr_setdetachstate(&attr, PTHREAD_CREATE_DETACHED);
                pthread_create(&th, &attr, upm_poweron_thread, (void *)(uintptr_t)client_q);
                pthread_attr_destroy(&attr);
            }
        } else if (w[0] == 0x0092015bu) {
            if (osal_msg_size(message) >= 12 && w[2] == 0x80920168u) {
                FILE *ack = fopen("/tmp/keybus/power_ack", "w");
                if (ack) {
                    fputs("off", ack);
                    fclose(ack);
                }
            }
            fprintf(stderr, "[upm-shim] switch acknowledgement from %#x\n", w[2]);
        }
        return 0;
    }
    if (id == 0x8f013au && message) {
        uint32_t sz = osal_msg_size(message);
        const char *s = (sz > 32) ? ((const char *)message + 32) : ((const char *)message + 2);
        uint32_t slen = (sz > 32) ? (sz - 32) : (sz > 2 ? sz - 2 : 0);
        if (slen > 0 && s[0] >= 0x20 && s[0] < 0x7f) {
            fprintf(stderr, "[applog:%#x] %.*s\n", w ? (w[0] >> 16) : 0, (int)(slen > 96 ? 96 : slen), s);
        }
        return 0;
    }
    /* SA_ADDRESS service (0x00930101, cmd=0xb850): 80B request -> 80B reply to w[2] */
    if (id == 0x00930101u && message && w && osal_msg_size(message) >= 80 && (w[0] & 0xffffu) == 0xb850u) {
        static const uint64_t sa_maps[3][3] = {
            {0x400000000ULL, 0ULL, 0x100000000ULL},
            {0x500000000ULL, 0x100000000ULL, 0x100000000ULL},
            {0xfe000000ULL, 0x3fe000000ULL, 0x6c0000ULL},
        };
        uint32_t src = w[2];
        const uint8_t *req = (const uint8_t *)message;
        uint32_t count = req[4] | ((uint32_t)req[5] << 8);
        uint32_t rev = req[6] | ((uint32_t)req[7] << 8);
        fprintf(stderr, "[uipc-shim] SA_ADDRESS 0x930101 count=%u rev=%u dst=%#x\n", count, rev, src);
        if (src) {
            void *reply = NULL;
            if (osal_valloc_msg_wait(src, &reply, 80, 1) == 0 && reply) {
                uint8_t *r = (uint8_t *)reply;
                memset(r, 0, 80);
                memcpy(r, req, 4);
                if (count <= 8 && rev <= 1) {
                    r[8] = (uint8_t)count;
                    for (uint32_t i = 0; i < count; i++) {
                        uint64_t in_addr = *(const uint64_t *)(req + 16 + i * 8);
                        uint64_t out_addr = in_addr;
                        for (int j = 0; j < 3; j++) {
                            uint64_t s = sa_maps[j][rev], t = sa_maps[j][1 - rev];
                            if (in_addr >= s && in_addr - s < sa_maps[j][2]) {
                                out_addr = in_addr - s + t;
                                break;
                            }
                        }
                        *(uint64_t *)(r + 16 + i * 8) = out_addr;
                    }
                } else {
                    r[6] = 1; r[7] = 0x11;
                }
                osal_set_msg_src(reply, 0x00930101u);
                osal_snd_msg(src, reply);
            }
        }
        osal_free_msg(0x00930101u, message);
        return 0;
    }
    /* Headless OSD display-flip consumer (0x8280074d / 0x8280084d / 0x8280084e -> 0x6003/0x6005 ACK to 0x8288076c) */
    if ((id == 0x8280074du || id == 0x8280084du || id == 0x8280084eu) && message && osal_msg_size(message) >= 2) {
        const uint8_t *p = (const uint8_t *)message;
        uint16_t cmd = (uint16_t)(p[0] | (p[1] << 8));
        uint32_t src = osal_get_msg_src(message);
        if ((id == 0x8280084du || id == 0x8280084eu) && (cmd == 0x1003u || cmd == 0x1005u)) {
            uint32_t dst = src ? src : 0x8288076cu;
            void *reply = NULL;
            if (osal_valloc_msg_wait(dst, &reply, 8u, 1u) == 0 && reply) {
                uint8_t *r = (uint8_t *)reply;
                memset(r, 0, 8);
                r[0] = (uint8_t)(cmd & 0xffu);
                r[1] = 0x60u; /* 0x6003 or 0x6005 frame-complete ACK */
                osal_set_msg_src(reply, 0x8280074du);
                osal_snd_msg(dst, reply);
            }
        }
        osal_free_msg(id, message);
        return 0;
    }
    /* CP display / HDMI commands on 0x92840747 (0x200d header) */
    if (id == 0x92840747u && message && osal_msg_size(message) >= 8) {
        const uint8_t *q = (const uint8_t *)message;
        uint16_t hdr = (uint16_t)(q[0] | (q[1] << 8));
        uint16_t cmd = (uint16_t)(q[2] | (q[3] << 8));
        uint32_t src = osal_get_msg_src(message);
        if (hdr == 0x200du && cmd >= 0x329 && cmd <= 0x32c)
            startup_sound(cmd, q, osal_msg_size(message));
        if (hdr == 0x200du && cmd == 0x14eu) {
            osal_free_msg(0x92840747u, message);
            return 0;
        }
        if (hdr == 0x200du && src && cmd < 0x1000u) {
            uint32_t rsz = (cmd == 0x16au) ? 18u : 12u;
            void *reply = NULL;
            fprintf(stderr, "[uipc-shim] CP_DISPLAY 0x92840747 cmd=%#x src=%#x\n", cmd, src);
            if (osal_valloc_msg_wait(src, &reply, rsz, 1) == 0 && reply) {
                uint8_t *r = (uint8_t *)reply;
                memset(r, 0, rsz);
                uint16_t rcmd = (uint16_t)(cmd | 0x1000u);
                r[0] = 0x0d; r[1] = 0x20;
                r[2] = (uint8_t)(rcmd & 0xff); r[3] = (uint8_t)(rcmd >> 8);
                r[4] = (uint8_t)rsz; r[5] = 0;
                r[6] = 1; r[7] = 0x80;
                if (cmd == 0x16au) {
                    uint16_t dims[4] = { 640, 480, 1024, 768 };
                    for (int i = 0; i < 4; i++) {
                        r[8 + 2 * i] = (uint8_t)(dims[i] & 0xff);
                        r[9 + 2 * i] = (uint8_t)(dims[i] >> 8);
                    }
                } else if (cmd == 0x32fu) {
                    r[10] = 0x58;
                }
                osal_set_msg_src(reply, 0x92840747u);
                osal_snd_msg(src, reply);
                /* For plane config (0x147), CP also sends an async SetOutputComp (second 0x1147) */
                if (cmd == 0x147u) {
                    void *areply = NULL;
                    if (osal_valloc_msg_wait(src, &areply, 12, 1) == 0 && areply) {
                        memcpy(areply, reply, 12);
                        osal_set_msg_src(areply, 0x92840747u);
                        osal_snd_msg(src, areply);
                    }
                }
            }
            osal_free_msg(0x92840747u, message);
            return 0;
        }
    }
    /* CP VDF / Pin-connect services (0x9059000e 52B -> 36B 0x1205; 0x9284074a/0x905a0048/0x90050004 48B -> 56B 0x8001) */
    if ((id == 0x9284074au || id == 0x905a0048u || id == 0x90050004u) && message && osal_msg_size(message) == 48) {
        const uint8_t *in = (const uint8_t *)message;
        uint32_t dst = *(const uint32_t *)in;
        if (!dst) dst = osal_get_msg_src(message);
        if (dst && *(const uint32_t *)(in + 4) == 0xa0a0a0a0u) {
            void *reply = NULL;
            if (osal_valloc_msg_wait(dst, &reply, 56, 1) == 0 && reply) {
                uint8_t *out = (uint8_t *)reply;
                memset(out, 0, 56);
                *(uint32_t *)(out + 4) = 0xa0a0a0a0u;
                out[8] = 1; out[10] = 56;
                *(uint32_t *)(out + 12) = 24;
                *(uint32_t *)(out + 16) = 56;
                memcpy(out + 24, in + 24, 2);
                out[26] = 0x01; out[27] = 0x80; /* 0x8001 */
                out[28] = 32; out[29] = 0;
                out[30] = 2; out[31] = 0;
                memcpy(out + 32, in + 32, 16);
                osal_set_msg_src(reply, id);
                osal_snd_msg(dst, reply);
                fprintf(stderr, "[uipc-shim] PIN_CONN %#x -> 56B 0x8001 to %#x\n", id, dst);
            }
            osal_free_msg(id, message);
            return 0;
        }
    }
    /* CP VDF timecode service (0x9059000e, 52B 0x2001/0x0205 -> 36B 0x2001/0x1205) */
    if (id == 0x9059000eu && message && osal_msg_size(message) == 52) {
        const uint8_t *in = (const uint8_t *)message;
        uint32_t dst = *(const uint32_t *)in;
        if (!dst) dst = osal_get_msg_src(message);
        if (dst && *(const uint32_t *)(in + 4) == 0xa0a0a0a0u) {
            void *reply = NULL;
            if (osal_valloc_msg_wait(dst, &reply, 36, 1) == 0 && reply) {
                uint8_t *out = (uint8_t *)reply;
                memset(out, 0, 36);
                *(uint32_t *)(out + 4) = 0xa0a0a0a0u;
                out[8] = 1; out[10] = 36;
                *(uint32_t *)(out + 12) = 24;
                *(uint32_t *)(out + 16) = 36;
                memcpy(out + 24, in + 24, 2);
                out[26] = 0x05; out[27] = 0x12; /* 0x1205 */
                out[28] = 12;
                memcpy(out + 30, in + 30, 2);
                *(uint32_t *)(out + 32) = 0; /* status = 0 */
                osal_set_msg_src(reply, id);
                osal_snd_msg(dst, reply);
                fprintf(stderr, "[uipc-shim] VDF 0x9059000e 0x0205 -> 36B 0x1205 to %#x\n", dst);
            }
            osal_free_msg(id, message);
            return 0;
        }
    }
    /* CP digital level gauge (0x912f0335, 24B -> 24B echo with status=0 at +16) */
    if (id == 0x912f0335u && message && osal_msg_size(message) == 24) {
        uint32_t src = osal_get_msg_src(message);
        if (src) {
            void *reply = NULL;
            if (osal_valloc_msg_wait(src, &reply, 24, 1) == 0 && reply) {
                memcpy(reply, message, 24);
                memset((uint8_t *)reply + 16, 0, 4);
                osal_set_msg_src(reply, id);
                osal_snd_msg(src, reply);
                fprintf(stderr, "[uipc-shim] DIG_LEVEL 0x912f0335 -> 24B reply to %#x\n", src);
            }
            osal_free_msg(id, message);
            return 0;
        }
    }
    /* CP HDMI photo / pin service on 0x909a015a (0x2500 header, cmd 0x102 / 0x109) */
    if (id == 0x909a015au && message && osal_msg_size(message) >= 12) {
        const uint8_t *q = (const uint8_t *)message;
        uint16_t hdr = (uint16_t)(q[0] | (q[1] << 8));
        uint16_t cmd = (uint16_t)(q[2] | (q[3] << 8));
        uint32_t src = osal_get_msg_src(message);
        if (hdr == 0x2500u && src && cmd < 0x1000u) {
            void *reply = NULL;
            fprintf(stderr, "[uipc-shim] CP_HDMI 0x909a015a cmd=%#x src=%#x\n", cmd, src);
            if (osal_valloc_msg_wait(src, &reply, 12, 1) == 0 && reply) {
                uint8_t *r = (uint8_t *)reply;
                memset(r, 0, 12);
                uint16_t rcmd = (uint16_t)(cmd | 0x8000u);
                r[0] = 0x00; r[1] = 0x25;
                r[2] = (uint8_t)(rcmd & 0xff); r[3] = (uint8_t)(rcmd >> 8);
                r[4] = 12; r[5] = 0;
                r[6] = 1; r[7] = 0;
                osal_set_msg_src(reply, 0x909a015au);
                osal_snd_msg(src, reply);
            }
            osal_free_msg(0x909a015au, message);
            return 0;
        }
    }
    /* CP pin disconnect service on 0x909c015b (frame=0, cmd=0x101 -> 16B 0x8101 reply) */
    if (id == 0x909c015bu && message && osal_msg_size(message) >= 12) {
        const uint8_t *q = (const uint8_t *)message;
        uint16_t hdr = (uint16_t)(q[0] | (q[1] << 8));
        uint16_t cmd = (uint16_t)(q[2] | (q[3] << 8));
        uint32_t src = osal_get_msg_src(message);
        if (hdr == 0 && cmd == 0x101u && src) {
            void *reply = NULL;
            fprintf(stderr, "[uipc-shim] CP_PIN 0x909c015b cmd=0x101 mode=%u src=%#x\n", q[8], src);
            if (osal_valloc_msg_wait(src, &reply, 16, 1) == 0 && reply) {
                uint8_t *r = (uint8_t *)reply;
                memset(r, 0, 16);
                r[2] = 0x01; r[3] = 0x81;
                r[4] = 16; r[6] = 1;
                r[12] = q[8];
                osal_set_msg_src(reply, 0x909c015bu);
                osal_snd_msg(src, reply);
            }
            osal_free_msg(0x909c015bu, message);
            return 0;
        }
    }
    /* Headless OSD ACK: 0x8280084d (0x1003) / 0x8280084e (0x1005) -> 0x6003 / 0x6005 to 0x8288076c */
    if ((id == 0x8280084du || id == 0x8280084eu) && message && w) {
        uint32_t ack_cmd = (id == 0x8280084du) ? 0x6003u : 0x6005u;
        fprintf(stderr, "[osd-shim] OSD submit q=%#x cmd=%#x -> sending ACK %#x to 0x8288076c\n", id, w[0], ack_cmd);
        void *ack = NULL;
        if (osal_valloc_msg_wait(0x8288076cu, &ack, 8, 1) == 0 && ack) {
            uint32_t *aw = (uint32_t *)ack;
            aw[0] = ack_cmd; aw[1] = 0;
            osal_set_msg_src(ack, 0x8280074du);
            osal_snd_msg(0x8288076cu, ack);
        }
        osal_free_msg(id, message);
        return 0;
    }
    /* AP / CP DMM service (0x0061003c / 0x9061003c): 40B request -> 40B reply to src */
    if ((id == 0x0061003cu || id == 0x9061003cu) && message && osal_msg_size(message) >= 24) {
        static uint32_t dmm_next_slot = 1;
        const uint8_t *q = (const uint8_t *)message;
        uint16_t op = (uint16_t)(q[0] | (q[1] << 8));
        uint32_t unit = *(const uint32_t *)(q + 4);
        uint32_t handle = *(const uint32_t *)(q + 8);
        uint16_t seq = (uint16_t)(q[20] | (q[21] << 8));
        uint32_t src = osal_get_msg_src(message);
        fprintf(stderr, "[uipc-shim] DMM %#x op=%#x unit=%#x handle=%#x src=%#x\n", id, op, unit, handle, src);
        if (src) {
            void *reply = NULL;
            if (osal_valloc_msg_wait(src, &reply, 40, 1) == 0 && reply) {
                uint8_t *r = (uint8_t *)reply;
                memset(r, 0, 40);
                uint16_t rop = (uint16_t)(op | 0x8000u);
                r[0] = (uint8_t)(rop & 0xff); r[1] = (uint8_t)(rop >> 8);
                r[6] = (uint8_t)(seq & 0xff); r[7] = (uint8_t)(seq >> 8);
                uint64_t base_phys = (id == 0x0061003cu) ? 0x426000000ULL : 0x26000000ULL;
                int (*still)(unsigned,unsigned,unsigned,unsigned,uint8_t *) = dlsym(RTLD_DEFAULT,"still_dmm");
                if (still && still(op,unit,handle,q[22] | q[23]<<8,r)) {
                    // The capture pool owns the alias, capacity and reference count.
                } else if (op == 0x20u) {
                    uint32_t idx = dmm_next_slot++ & 0x3ffu;
                    uint32_t h = 0x8400u | idx;
                    uint64_t seg = base_phys + (uint64_t)idx * 0x1000000ULL;
                    r[8] = 1; r[9] = 0; /* 1 segment */
                    *(uint32_t *)(r + 12) = h;
                    *(uint32_t *)(r + 16) = unit;
                    *(uint64_t *)(r + 24) = seg;
                    *(uint32_t *)(r + 32) = 0x1000000u; /* 16 MiB */
                } else if (op == 0x21u || op == 0x2au) {
                    uint32_t idx = handle & 0x3ffu;
                    uint64_t seg = base_phys + (uint64_t)idx * 0x1000000ULL;
                    r[8] = 1; r[9] = 0; /* 1 segment */
                    *(uint32_t *)(r + 12) = handle;
                    *(uint64_t *)(r + 24) = seg;
                    *(uint32_t *)(r + 32) = 0x1000000u; /* 16 MiB */
                } else if (op == 0x18u) {
                    *(uint32_t *)(r + 12) = 0x1000000u;
                } else {
                    *(uint32_t *)(r + 12) = handle;
                }
                osal_set_msg_src(reply, id);
                osal_snd_msg(src, reply);
            }
        }
        osal_free_msg(id, message);
        return 0;
    }
    if (id == 0x92850750u && message && w) {
        static uint32_t cap_hdr[5] = { 1024, 0, 0, 0, 0 };
        uint32_t sz = osal_msg_size(message);
        uint32_t op = (sz >= 12) ? w[2] : 0;
        uint32_t dst = osal_get_msg_src(message);
        if (!dst) dst = 0x8285074fu;
        if ((op == 1u || op == 3u) && sz >= 36) {
            if (op == 1u) {
                memcpy(cap_hdr, w + 4, 20);
            } else {
                cap_hdr[0] = w[4];
                memcpy(cap_hdr + 2, w + 6, 12);
            }
        }
        fprintf(stderr, "[uipc-shim] CAPID_SYNC 0x92850750 op=%u dst=%#x\n", op, dst);
        void *reply = NULL;
        if (osal_valloc_msg_wait(dst, &reply, 24, 1) == 0 && reply) {
            memcpy(reply, cap_hdr, 20);
            ((uint32_t *)reply)[5] = 0;
            osal_set_msg_src(reply, 0x92850750u);
            osal_snd_msg(dst, reply);
        }
        osal_free_msg(0x92850750u, message);
        return 0;
    }
    if (id == 0x9004015eu && message && w) {
        uint32_t cmd = w[1];
        uint32_t src = osal_get_msg_src(message);
        fprintf(stderr, "[uipc-shim] CAPID 0x9004015e cmd=%#x src=%#x\n", cmd, src);
        if (src && (cmd == 0x1000u || cmd == 0x1001u || cmd == 0x1002u)) {
            uint32_t rsz = (cmd == 0x1000u) ? 16u : 8u;
            void *reply = NULL;
            if (osal_valloc_msg_wait(src, &reply, rsz, 1) == 0 && reply) {
                uint32_t *rw = (uint32_t *)reply;
                rw[0] = 1u;
                rw[1] = cmd;
                if (cmd == 0x1000u) {
                    uint64_t tbl_phys = 0x4102e0000ULL;
                    rw[2] = (uint32_t)(tbl_phys & 0xffffffffu);
                    rw[3] = (uint32_t)(tbl_phys >> 32);
                }
                osal_set_msg_src(reply, 0x9004015eu);
                osal_snd_msg(src, reply);
            }
        }
        osal_free_msg(0x9004015eu, message);
        return 0;
    }
    if (id == 0x90040193u && message && osal_msg_size(message) >= 8 &&
        (w[0] == 0x403d0005u || w[0] == 0x40400005u))
        return release_request(id, message, w[0] >> 16);
    if (id == 0x912503d0u && message) {
        uint32_t sz = osal_msg_size(message);
        if (sz == 20 && w && w[0] == 0) {
            uint32_t src = osal_get_msg_src(message);
            if (src) {
                void *reply = NULL;
                if (osal_valloc_msg_wait(src, &reply, 20, 1) == 0 && reply) {
                    memset(reply, 0, 20);
                    osal_set_msg_src(reply, 0x912503d0u);
                    osal_snd_msg(src, reply);
                }
            }
            osal_free_msg(0x912503d0u, message);
            return 0;
        }
        fprintf(stderr, "[uipc-shim] CP updater 0x912503d0 sz=%u w0=%#x -> -1021\n", sz, w ? w[0] : 0);
        return -1021;
    }
    MsgQueue *q = find_queue(id);
    if (!q) {
        int rc = 0;
        if (try_remote_send(id, message, 0, &rc)) {
            uipc_log("snd_msg REMOTE q=%#x -> rc=%d", id, rc);
            return rc;
        }
        q = get_or_create_queue(id);
    }
    if (!q) return -1;
    pthread_mutex_lock(&q->mtx);
    osal_cb_t cb = q->async_cb;
    unsigned long arg = q->async_arg;
    if (cb) {
        pthread_mutex_unlock(&q->mtx);
        return cb(message, arg);
    }
    if (q->count >= MAX_Q_MSGS) {
        pthread_mutex_unlock(&q->mtx);
        return -1;
    }
    q->msgs[q->tail] = message;
    q->tail = (q->tail + 1) % MAX_Q_MSGS;
    q->count++;
    pthread_cond_signal(&q->cv);
    pthread_mutex_unlock(&q->mtx);
    return 0;
}

int osal_rcv_msg_tmo(unsigned int id, void **message, long timeout_ms) {
    static int (*fn_ui_tick)(void) = NULL;
    static int (*fn_is_ui)(void) = NULL;
    static int ui_tick_checked = 0;
    if (!ui_tick_checked) {
        ui_tick_checked = 1;
        fn_ui_tick = (int (*)(void))dlsym(RTLD_DEFAULT, "gpe_ui_thread_tick");
        fn_is_ui = (int (*)(void))dlsym(RTLD_DEFAULT, "gpe_is_ui_thread");
    }
    if (id == 0x005503e0u && fn_ui_tick && fn_ui_tick()) {
        return -1022; /* Immediate redraw wakeup to appFw UI loop */
    }
    if (!message) return -1;
    if (id != 0x3008969u) uipc_log("rcv_msg_tmo q=%#x tmo=%#lx", id, timeout_ms);
    MsgQueue *q = get_or_create_queue(id);
    if (!q) return -1;
    ensure_queue_socket(q);
    pthread_mutex_lock(&q->mtx);
    if (q->count == 0) {
        uint32_t t32 = (uint32_t)timeout_ms;
        if (t32 == 0) {
            pthread_mutex_unlock(&q->mtx);
            return -1022;
        } else if (t32 == 0xffffffffu || timeout_ms < 0) {
            while (q->count == 0) {
                if (id == 0x005503e0u && fn_is_ui && fn_is_ui() && fn_ui_tick) {
                    struct timespec slice;
                    clock_gettime(CLOCK_REALTIME, &slice);
                    slice.tv_nsec += 8000000L; /* 8ms low-latency UI tick slice */
                    if (slice.tv_nsec >= 1000000000L) { slice.tv_sec++; slice.tv_nsec -= 1000000000L; }
                    if (pthread_cond_timedwait(&q->cv, &q->mtx, &slice) == ETIMEDOUT) {
                        pthread_mutex_unlock(&q->mtx);
                        if (fn_ui_tick()) return -1022;
                        pthread_mutex_lock(&q->mtx);
                    }
                } else {
                    pthread_cond_wait(&q->cv, &q->mtx);
                }
            }
        } else {
            uint32_t eff_ms = t32;
            if (id == 0x005503e0u && eff_ms > 8u && fn_is_ui && fn_is_ui()) eff_ms = 8u;
            struct timespec ts;
            clock_gettime(CLOCK_REALTIME, &ts);
            ts.tv_sec += eff_ms / 1000;
            ts.tv_nsec += (eff_ms % 1000) * 1000000L;
            if (ts.tv_nsec >= 1000000000L) { ts.tv_sec++; ts.tv_nsec -= 1000000000L; }
            while (q->count == 0) {
                if (pthread_cond_timedwait(&q->cv, &q->mtx, &ts) == ETIMEDOUT) {
                    pthread_mutex_unlock(&q->mtx);
                    return -1022;
                }
            }
        }
    }
    *message = q->msgs[q->head];
    q->head = (q->head + 1) % MAX_Q_MSGS;
    q->count--;
    pthread_mutex_unlock(&q->mtx);
    if (id == 0x005503e0u && *message) {
        MsgHeader *hdr = (MsgHeader *)*message - 1;
        input_seq = hdr->magic == MSG_MAGIC ? hdr->input_seq : 0;
        if (input_seq) {
            FILE *out = fopen("/tmp/keybus/received", "w");
            if (out) {
                fprintf(out, "%u", input_seq);
                fclose(out);
            }
        }
    }
    return 0;
}

int u_osal_rcv_msg_tmo(unsigned int id, void **message, long timeout_ms) {
    return osal_rcv_msg_tmo(id, message, timeout_ms);
}

int osal_reg_msg_queue_cb(unsigned int id, void **handle, void *callback, unsigned long argument) {
    MsgQueue *q = get_or_create_queue(id);
    if (!q) return -1;
    uipc_log("reg_msg_queue_cb q=%#x cb=%p", id, callback);
    pthread_mutex_lock(&q->mtx);
    q->async_cb = (osal_cb_t)callback;
    q->async_arg = argument;
    pthread_mutex_unlock(&q->mtx);
    ensure_queue_socket(q);
    if (handle) *handle = q;
    return 0;
}

int osal_reg_sync_msg_queue_cb(unsigned int id, void **handle, void *callback, unsigned long argument) {
    MsgQueue *q = get_or_create_queue(id);
    if (!q) return -1;
    uipc_log("reg_sync_msg_queue_cb q=%#x cb=%p", id, callback);
    pthread_mutex_lock(&q->mtx);
    q->sync_cb = (osal_cb_t)callback;
    q->sync_arg = argument;
    pthread_mutex_unlock(&q->mtx);
    ensure_queue_socket(q);
    if (handle) *handle = q;
    return 0;
}

int osal_unreg_msg_queue_cb(unsigned int id, void *handle) {
    (void)handle;
    MsgQueue *q = find_queue(id);
    if (!q) return 0;
    pthread_mutex_lock(&q->mtx);
    q->async_cb = NULL;
    q->sync_cb = NULL;
    pthread_mutex_unlock(&q->mtx);
    return 0;
}

/* In-memory Sony BK4 Backup.bin loader & live NVRAM write-back */
static uint8_t *g_bk4_blob = NULL;
static size_t g_bk4_len = 0;
static int g_bk4_init = 0;
static pthread_mutex_t g_bk4_mtx = PTHREAD_MUTEX_INITIALIZER;
static volatile uint32_t g_bk4_dirty_seq = 0;
static uint32_t g_bk4_flushed_seq = 0;
static int g_bk4_flusher_started = 0;

static void write_bk4_snapshot(void) {
    uint8_t *snap = NULL;
    size_t len = 0;
    uint32_t seq = 0;
    pthread_mutex_lock(&g_bk4_mtx);
    if (g_bk4_blob && g_bk4_len > 0 && g_bk4_dirty_seq != g_bk4_flushed_seq) {
        len = g_bk4_len;
        seq = g_bk4_dirty_seq;
        snap = (uint8_t *)malloc(len);
        if (snap) memcpy(snap, g_bk4_blob, len);
    }
    pthread_mutex_unlock(&g_bk4_mtx);
    if (!snap) return;

    int fd = open("/tmp/keybus/Backup_nvram.bin", O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd >= 0) {
        size_t off = 0;
        while (off < len) {
            ssize_t w = write(fd, snap + off, len - off);
            if (w <= 0) break;
            off += (size_t)w;
        }
        close(fd);
        if (off == len) {
            int sfd = open("/tmp/keybus/nvram_seq.txt", O_WRONLY | O_CREAT | O_TRUNC, 0644);
            if (sfd >= 0) {
                char sbuf[32];
                int slen = snprintf(sbuf, sizeof(sbuf), "%u\n", seq);
                int written = slen > 0 && write(sfd, sbuf, (size_t)slen) == slen;
                close(sfd);
                if (!written) { free(snap); return; }
            } else { free(snap); return; }
            pthread_mutex_lock(&g_bk4_mtx);
            g_bk4_flushed_seq = seq;
            pthread_mutex_unlock(&g_bk4_mtx);
            fprintf(stderr, "[backup-shim] flushed NVRAM seq=%u (%zu bytes) to /tmp/keybus/Backup_nvram.bin\n", seq, len);
        }
    }
    free(snap);
}

int bk4_flush_to_disk(void) {
    static pthread_mutex_t write_lock = PTHREAD_MUTEX_INITIALIZER;
    pthread_mutex_lock(&write_lock);
    write_bk4_snapshot();
    pthread_mutex_lock(&g_bk4_mtx);
    int clean = g_bk4_dirty_seq == g_bk4_flushed_seq;
    pthread_mutex_unlock(&g_bk4_mtx);
    pthread_mutex_unlock(&write_lock);
    return clean;
}

static void *bk4_flush_worker(void *arg) {
    (void)arg;
    for (;;) {
        usleep(250000);
        uint32_t cur = g_bk4_dirty_seq;
        if (cur != g_bk4_flushed_seq) {
            /* Coalesce burst writes for 250ms before flushing 2.3MB blob */
            usleep(250000);
            bk4_flush_to_disk();
        }
    }
    return NULL;
}

static void bk4_mark_dirty(void) {
    g_bk4_dirty_seq++;
    if (!g_bk4_flusher_started) {
        g_bk4_flusher_started = 1;
        pthread_t th;
        pthread_attr_t attr;
        pthread_attr_init(&attr);
        pthread_attr_setdetachstate(&attr, PTHREAD_CREATE_DETACHED);
        pthread_create(&th, &attr, bk4_flush_worker, NULL);
        pthread_attr_destroy(&attr);
    }
}

static uint8_t *bk4_locate_bank(uint32_t bank_off, uint32_t key, uint32_t *out_len);

static void bk4_ensure_loaded(void) {
    if (g_bk4_init) return;
    g_bk4_init = 1;
    int fd = open("/tmp/Backup.bin", O_RDONLY);
    if (fd < 0) fd = open("/setting/Backup.bin", O_RDONLY);
    if (fd < 0) return;
    off_t fsz = lseek(fd, 0, SEEK_END);
    if (fsz > 0x100 && fsz < 16 * 1024 * 1024) {
        lseek(fd, 0, SEEK_SET);
        uint8_t *buf = (uint8_t *)malloc((size_t)fsz);
        if (buf) {
            size_t got = 0;
            while (got < (size_t)fsz) {
                ssize_t r = read(fd, buf + got, (size_t)fsz - got);
                if (r <= 0) break;
                got += (size_t)r;
            }
            if (got == (size_t)fsz) {
                g_bk4_blob = buf;
                g_bk4_len = got;
                /* ILCE-7CM2 2.01 can leave the accessibility prompt pending
                 * until the first menu visit. Restore a completed wizard even
                 * when the user powered off directly from live view. */
                if (access("/tmp/keybus/setup_complete", F_OK) == 0) {
                    uint32_t len = 0;
                    uint8_t *pending = bk4_locate_bank(0, 0x02cf0014u, &len);
                    if (pending && len == 1 && *pending == 1) *pending = 0;
                }
                fprintf(stderr, "[backup-shim] loaded /tmp/Backup.bin (%zu bytes)\n", got);
            } else {
                free(buf);
            }
        }
    }
    close(fd);
}

static uint8_t *bk4_locate_bank(uint32_t bank_off, uint32_t key, uint32_t *out_len) {
    if (!g_bk4_blob || bank_off + 0x100 > g_bk4_len) return NULL;
    uint8_t *r = g_bk4_blob + bank_off;
    size_t avail = g_bk4_len - bank_off;
    if (memcmp(r + 12, "BK4\0", 4) != 0) return NULL;
    uint32_t sections = *(uint32_t *)(r + 16);
    uint32_t properties = *(uint32_t *)(r + 20);
    uint32_t data = *(uint32_t *)(r + 24);
    uint32_t bytes = *(uint32_t *)(r + 28);
    if (data > avail || bytes > avail - data || sections > (avail - 0x100) / 6) return NULL;
    uint32_t size = data + bytes;
    uint32_t table = 0x100u + sections * 6u;
    if (table > data || properties > (data - table) / 6u) return NULL;
    uint32_t section = key >> 16, index = key & 0xffffu;
    if (section >= sections) return NULL;
    uint8_t *entry = r + 0x100u + section * 6u;
    uint32_t count = (uint32_t)(entry[0] | (entry[1] << 8));
    uint32_t first = (uint32_t)(entry[2] | (entry[3] << 8) | (entry[4] << 16) | (entry[5] << 24));
    if (first > properties || count > properties - first || index >= count) return NULL;
    uint8_t *pe = r + table + (first + index) * 6u + 2u;
    uint32_t ptr = (uint32_t)(pe[0] | (pe[1] << 8) | (pe[2] << 16) | (pe[3] << 24));
    if (ptr == 0xffffffffu) return NULL;
    uint32_t offset = ptr & 0xffffffu, n = ptr >> 24, maximum = n;
    if (offset < data || offset >= size) return NULL;
    if (n == 0 || n == 255u) {
        uint32_t prefix = n ? 2u : 4u;
        if (prefix > size - offset) return NULL;
        n = (uint32_t)(r[offset] | (r[offset + 1] << 8));
        maximum = (prefix == 2u) ? n : (uint32_t)(r[offset + 2] | (r[offset + 3] << 8));
        offset += prefix;
    }
    if (n > maximum || maximum > size - offset) return NULL;
    if (out_len) *out_len = n;
    return r + offset;
}

static uint8_t *bk4_locate(uint32_t key, uint32_t *out_len) {
    bk4_ensure_loaded();
    uint8_t *p = bk4_locate_bank(0, key, out_len);
    if (!p) p = bk4_locate_bank(0x0ed000u, key, out_len);
    return p;
}

/* Real utimer.ko (0x00910040) software timer service for Sony libObj/appFw UI animations & redraws */
#define MAX_UTIMERS 64
typedef struct {
    int used;
    int armed;
    int periodic;
    uint32_t qid;
    uint64_t handle;
    uint64_t user_cb;
    uint64_t user_arg;
    uint64_t period_us;
    uint64_t fire_us;
} UTimerSlot;

static pthread_mutex_t g_utm_mtx = PTHREAD_MUTEX_INITIALIZER;
static UTimerSlot g_utm[MAX_UTIMERS];
static int g_utm_started = 0;

static uint64_t now_mono_us(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000ULL + (uint64_t)ts.tv_nsec / 1000ULL;
}

static void *utimer_worker(void *arg) {
    (void)arg;
    for (;;) {
        usleep(10000); /* 10ms timer tick */
        uint64_t now = now_mono_us();
        for (int i = 0; i < MAX_UTIMERS; i++) {
            uint32_t qid = 0;
            uint64_t cb = 0, uarg = 0, h = 0;
            pthread_mutex_lock(&g_utm_mtx);
            if (g_utm[i].used && g_utm[i].armed && g_utm[i].user_cb && now >= g_utm[i].fire_us) {
                qid = g_utm[i].qid;
                cb = g_utm[i].user_cb;
                uarg = g_utm[i].user_arg;
                h = g_utm[i].handle;
                if (g_utm[i].periodic && g_utm[i].period_us > 0) {
                    g_utm[i].fire_us = now + g_utm[i].period_us;
                } else {
                    g_utm[i].armed = 0;
                }
            }
            pthread_mutex_unlock(&g_utm_mtx);
            if (qid && cb) {
                void *msg = NULL;
                if (osal_valloc_msg_wait(qid, &msg, 40u, 1u) == 0 && msg) {
                    uint8_t *b = (uint8_t *)msg;
                    memset(b, 0, 40);
                    *(uint64_t *)(b + 0) = cb;
                    *(uint64_t *)(b + 8) = uarg;
                    *(uint32_t *)(b + 16) = qid;
                    *(uint64_t *)(b + 24) = h;
                    *(uint64_t *)(b + 32) = 0;
                    osal_set_msg_src(msg, 0x00910040u);
                    osal_snd_msg(qid, msg);
                }
            }
        }
    }
    return NULL;
}

static void ensure_utimer_thread(void) {
    if (!g_utm_started) {
        g_utm_started = 1;
        pthread_t th;
        pthread_attr_t attr;
        pthread_attr_init(&attr);
        pthread_attr_setdetachstate(&attr, PTHREAD_CREATE_DETACHED);
        pthread_create(&th, &attr, utimer_worker, NULL);
        pthread_attr_destroy(&attr);
    }
}

int osal_snd_sync_direct(unsigned int id, void *message) {
    if (id == 0x00910040u && message) {
        uint8_t *m = (uint8_t *)message;
        uint32_t cmd = *(uint32_t *)(m + 0x10);
        pthread_mutex_lock(&g_utm_mtx);
        ensure_utimer_thread();
        if (cmd == 0u) {
            /* CREATE TIMER */
            int slot = -1;
            for (int i = 0; i < MAX_UTIMERS; i++) {
                if (!g_utm[i].used) { slot = i; break; }
            }
            if (slot >= 0) {
                memset(&g_utm[slot], 0, sizeof(g_utm[slot]));
                g_utm[slot].used = 1;
                g_utm[slot].handle = (uint64_t)(slot + 1);
                g_utm[slot].qid = 0x00910100u + (uint32_t)(slot + 1);
                *(uint32_t *)(m + 0x14) = 0u;
                *(uint64_t *)(m + 0x18) = g_utm[slot].handle;
                *(uint32_t *)(m + 0x20) = g_utm[slot].qid;
            } else {
                *(uint32_t *)(m + 0x14) = 0xffffffffu;
            }
        } else if (cmd == 1u) {
            /* BIND CALLBACK */
            uint64_t h = *(uint64_t *)(m + 0x18);
            if (h >= 1 && h <= MAX_UTIMERS && g_utm[h - 1].used) {
                g_utm[h - 1].user_cb = *(uint64_t *)(m + 0x20);
                g_utm[h - 1].user_arg = *(uint64_t *)(m + 0x28);
                *(uint32_t *)(m + 0x14) = 0u;
            } else {
                *(uint32_t *)(m + 0x14) = 0xffffffffu;
            }
        } else if (cmd == 2u) {
            /* START / STOP / DELETE */
            uint64_t h = *(uint64_t *)(m + 0x18);
            uint64_t delay_us = *(uint64_t *)(m + 0x20);
            uint32_t sub = *(uint32_t *)(m + 0x28);
            if (h >= 1 && h <= MAX_UTIMERS && g_utm[h - 1].used) {
                if (sub == 0u || sub == 1u) {
                    if (delay_us < 15000ULL) delay_us = 15000ULL;
                    g_utm[h - 1].period_us = delay_us;
                    g_utm[h - 1].periodic = (sub == 1u) ? 1 : 0;
                    g_utm[h - 1].fire_us = now_mono_us() + delay_us;
                    g_utm[h - 1].armed = 1;
                    static int utm_logs = 0;
                    if (++utm_logs <= 20) fprintf(stderr, "[utimer] START h=%lu sub=%u delay_us=%lu cb=%#lx\n", (unsigned long)h, sub, (unsigned long)delay_us, (unsigned long)g_utm[h - 1].user_cb);
                } else if (sub == 2u) {
                    g_utm[h - 1].armed = 0;
                } else if (sub == 3u) {
                    g_utm[h - 1].armed = 0;
                    g_utm[h - 1].used = 0;
                }
                *(uint32_t *)(m + 0x14) = 0u;
            } else {
                *(uint32_t *)(m + 0x14) = 0u;
            }
        }
        pthread_mutex_unlock(&g_utm_mtx);
        return 0;
    }
    MsgQueue *q = find_queue(id);
    if (q) {
        pthread_mutex_lock(&q->mtx);
        osal_cb_t cb = q->sync_cb;
        unsigned long arg = q->sync_arg;
        pthread_mutex_unlock(&q->mtx);
        if (cb) return cb(message, arg);
    }
    /* utimer.ko monotonic clock (0x00910041 / 0x00910042): write monotonic us at +0x18 */
    if ((id == 0x00910042u || id == 0x00910041u) && message) {
        struct timespec ts;
        clock_gettime(CLOCK_MONOTONIC, &ts);
        uint64_t us = (uint64_t)ts.tv_sec * 1000000ULL + (uint64_t)ts.tv_nsec / 1000ULL;
        uint8_t *m = (uint8_t *)message;
        uint32_t sz = *(uint32_t *)m;
        if (sz >= 0x20u) *(uint64_t *)(m + 0x18) = us;
        if (sz >= 0x28u) *(uint64_t *)(m + 0x20) = us;
        if (id == 0x00910041u) usleep(1000);
        return 0;
    }
    // The guest kernel clock can differ from the browser clock. The host
    // supplies the same local time used for capture metadata and FAT.
    if (id == 0x0090013du && message) {
        uint8_t *m = message;
        if (*(uint32_t *)m < 48) return -1;
        time_t now = time(NULL);
        struct tm t;
        if (!gmtime_r(&now, &t)) return -1;
        FILE *clock = fopen("/tmp/keybus/clock", "r");
        if (clock) {
            long seconds;
            if (fscanf(clock, "%ld", &seconds) == 1 && seconds > 0)
                gmtime_r(&seconds, &t);
            fclose(clock);
        }
        unsigned year = t.tm_year + 1900;
        m[18] = m[19] = 0;
        m[20] = year; m[21] = year >> 8;
        m[22] = t.tm_mon + 1; m[23] = t.tm_mday; m[24] = t.tm_hour;
        m[25] = t.tm_min; m[26] = t.tm_sec;
        m[28] = m[29] = m[32] = 0;
        return 0;
    }
    /* UPM sync boot-info / power queries (0x80924127, 0x809243d8, 0x80924220..0x809245dc) */
    if ((id == 0x80924127u || id == 0x809243d8u || id == 0x80924220u ||
         id == 0x80924222u || id == 0x80924223u || id == 0x809245dcu ||
         id == 0x80920901u) && message && osal_msg_size(message) >= 8) {
        uint32_t *w = (uint32_t *)message;
        uint32_t sz = osal_msg_size(message);
        uint32_t words = sz / 4;
        // Only reply to observed 2.01 queue/selector/size combinations.
        // A new request must not receive a fabricated successful payload.
        unsigned cmd = w[0];
        int known = (id == 0x80924127u && cmd == 0x920111 && sz == 40) ||
            (id == 0x80920901u && (cmd == 3 || cmd == 4) && sz == 20) ||
            // 0x920204 is also requested on the factory language page.
            // Rejecting it aborts the UI before the first complete frame.
            (id == 0x80924220u && sz == 16 &&
             (cmd == 0x920118 || cmd == 0x920202 || cmd == 0x920204)) ||
            (id == 0x80924222u && cmd == 0x920118 && sz == 16) ||
            (id == 0x80924223u && cmd == 0x920112 && sz == 8) ||
            (id == 0x809243d8u && cmd == 0x920112 && sz == 36) ||
            (id == 0x809245dcu && cmd == 0x920112 && sz == 12);
        trace_stub(id, known ? "fixed-upm" : "unsupported-upm", sz, cmd);
        if (!known) {
            fprintf(stderr, "[upm-shim] unsupported queue=%#x cmd=%#x bytes=%u\n", id, cmd, sz);
            return -1021;
        }
        if (cmd == 0x00920111u) {
            for (uint32_t k = 1; k < words; k++) w[k] = 1u;
            fprintf(stderr, "[upm-shim] %#x cmd=0x920111 -> words=1 (%u words)\n", id, words);
        } else {
            if (sz > 4) memset((uint8_t *)message + 4, 0, sz - 4);
        }
        return 0;
    }
    /* Backup sync service (0x003e014d): op at +0, rc at +4, argc at +8, args at +32 (u64 each) */
    if (id == 0x003e014du && message && osal_msg_size(message) >= 56) {
        uint8_t *bm = (uint8_t *)message;
        uint32_t *bw = (uint32_t *)message;
        uint32_t op = bw[0];
        uint32_t sid = (uint32_t)(*(uint64_t *)(bm + 32));
        void *buf = (void *)(uintptr_t)(*(uint64_t *)(bm + 40));
        uint32_t sz = (uint32_t)(*(uint64_t *)(bm + 48));
        if ((op == 0x1fu || op == 0x03u) && sid == 0x0051004au && buf) {
            uint32_t n = (op == 0x1fu && sz >= 24 && sz <= 512) ? sz : 128u;
            memset(buf, 0, n);
            uint32_t *rw = (uint32_t *)buf;
            rw[1] = 2u; /* mode */
            rw[2] = 1u; /* boot_type = normal power on */
            rw[3] = 1u; /* eecap */
            rw[5] = 1u; /* bis */
            bw[1] = n;
            fprintf(stderr, "[backup-shim] 0x3e014d op=%#x sid=0x51004a -> mode=2 boot_type=1 eecap=1 bis=1 (n=%u)\n", op, n);
            return 0;
        }
        if ((op == 0x1fu || op == 0x03u) && sid == 0x00fa0191u && buf) {
            uint64_t val = 0x424000000ULL;
            memcpy(buf, &val, 8);
            bw[1] = 8u;
            fprintf(stderr, "[backup-shim] 0x3e014d sid=0x00fa0191 -> phys=%#lx\n", (unsigned long)val);
            return 0;
        }
        if ((op == 0x1fu || op == 0x03u) && sid == 0x00fa0192u && buf) {
            uint64_t val = 0x02000000ULL; /* 32 MiB */
            memcpy(buf, &val, 8);
            bw[1] = 8u;
            fprintf(stderr, "[backup-shim] 0x3e014d sid=0x00fa0192 -> size=%#lx\n", (unsigned long)val);
            return 0;
        }
        if (op == 0x0u) {
            /* Backup_get_datasize(sid) */
            pthread_mutex_lock(&g_bk4_mtx);
            uint32_t klen = 0;
            (void)bk4_locate(sid, &klen);
            pthread_mutex_unlock(&g_bk4_mtx);
            bw[1] = klen;
            return 0;
        }
        if (op == 0x4u) {
            /* Backup_read_4Byte(sid) */
            pthread_mutex_lock(&g_bk4_mtx);
            uint32_t klen = 0;
            uint8_t *kp = bk4_locate(sid, &klen);
            uint32_t val = 0;
            if (kp && klen > 0) memcpy(&val, kp, klen < 4 ? klen : 4);
            pthread_mutex_unlock(&g_bk4_mtx);
            bw[1] = val;
            return 0;
        }
        if (op == 0x5u && buf) {
            /* Backup_read_8Byte(sid, buf) */
            pthread_mutex_lock(&g_bk4_mtx);
            uint32_t klen = 0;
            uint8_t *kp = bk4_locate(sid, &klen);
            if (kp && klen > 0) {
                uint32_t n = klen < 8 ? klen : 8;
                memset(buf, 0, 8);
                memcpy(buf, kp, n);
                pthread_mutex_unlock(&g_bk4_mtx);
                bw[1] = n;
                return 0;
            }
            pthread_mutex_unlock(&g_bk4_mtx);
            memset(buf, 0, 8);
            bw[1] = 8;
            return 0;
        }
        if ((op == 0x1fu || op == 0x03u) && buf) {
            pthread_mutex_lock(&g_bk4_mtx);
            uint32_t klen = 0;
            uint8_t *kp = bk4_locate(sid, &klen);
            if (kp && klen > 0) {
                uint32_t n = (op == 0x1fu && sz > 0) ? (klen < sz ? klen : sz) : klen;
                memcpy(buf, kp, n);
                pthread_mutex_unlock(&g_bk4_mtx);
                bw[1] = n;
                return 0;
            }
            pthread_mutex_unlock(&g_bk4_mtx);
            if (op == 0x1fu && sz > 0 && sz <= 65536u) {
                memset(buf, 0, sz);
                bw[1] = sz;
                return 0;
            }
        }
        if ((op == 0x9u || op == 0xau) && osal_msg_size(message) >= 56) {
            /* Backup_write(mode, sid, buf) / Backup_write_vsize(mode, sid, buf, sz) */
            uint32_t wsid = (uint32_t)(*(uint64_t *)(bm + 40));
            void *wbuf = (void *)(uintptr_t)(*(uint64_t *)(bm + 48));
            uint32_t wsz = (op == 0xau && osal_msg_size(message) >= 64) ? (uint32_t)(*(uint64_t *)(bm + 56)) : 0u;
            if (wbuf) {
                pthread_mutex_lock(&g_bk4_mtx);
                uint32_t klen = 0;
                uint8_t *kp = bk4_locate(wsid, &klen);
                if (kp && klen > 0) {
                    uint32_t n = (wsz > 0 && wsz < klen) ? wsz : klen;
                    if (memcmp(kp, wbuf, n) != 0) {
                        memcpy(kp, wbuf, n);
                        if (wsid != 0x01070000u && wsid != 0x01070001u) {
                            bk4_mark_dirty();
                            static int wr_logs = 0;
                            if (++wr_logs <= 50) {
                                uint32_t v0 = 0;
                                memcpy(&v0, wbuf, n < 4 ? n : 4);
                                fprintf(stderr, "[backup-shim] WRITE op=%#x sid=%#010x len=%u val0=%#x\n", op, wsid, n, v0);
                            }
                        }
                    }
                    pthread_mutex_unlock(&g_bk4_mtx);
                    bw[1] = n;
                    return 0;
                }
                pthread_mutex_unlock(&g_bk4_mtx);
            }
            bw[1] = wsz;
            return 0;
        }
        if (op == 0x20u || op == 0x06u) {
            /* Backup_read_multi (slot config) reads whole records. Only
             * Backup_nread_multi supplies a third array with size limits.
             * Only the ID list has a zero terminator. The application checks
             * the number of records, not the number of bytes copied. */
            const uint32_t *ids = (const uint32_t *)(uintptr_t)*(uint64_t *)(bm + 32);
            void *const *outputs = buf;
            const uint32_t *lengths = op == 0x20u ? (const uint32_t *)(uintptr_t)*(uint64_t *)(bm + 48) : NULL;
            uint32_t count = 0;
            if (ids && outputs && (op == 0x06u || lengths)) {
                pthread_mutex_lock(&g_bk4_mtx);
                while (count < 65536u && ids[count]) {
                    uint32_t available = 0;
                    const uint8_t *value = bk4_locate(ids[count], &available);
                    if (!value || !outputs[count]) break;
                    uint32_t n = lengths && lengths[count] < available ? lengths[count] : available;
                    memcpy(outputs[count], value, n);
                    count++;
                }
                pthread_mutex_unlock(&g_bk4_mtx);
            }
            bw[1] = count;
            return 0;
        }
        if (op != 0x1fu && op != 0x03u && op != 0x20u) {
            static int unk_logs = 0;
            if (++unk_logs <= 20) {
                fprintf(stderr, "[backup-shim] 0x3e014d op=%#x sid=%#010x sz=%u\n", op, sid, sz);
            }
        }
        bw[1] = 0;
        return 0;
    }
    /* grm_ma sync service (0x014c0424):
       cmd=1 (CreatePool): +8=u32 req_size -> +32=u32 status(0), +40=u64 phys, +48=u64 size, +56=u64 handle
       cmd=3 (AttachExt):  +8=u64 phys, +16=u64 size -> +48=u32 status(0), +56=u64 handle
       cmd=9 (Alloc):      +8=u64 handle, +16=u64 size, +24=u64 align -> +32=u32 status(0), +40=u64 phys */
    if (id == 0x014c0424u && message && osal_msg_size(message) >= 64) {
        typedef struct { uint64_t handle, base, size, cur; } GrmPool;
        static GrmPool pools[64];
        static int num_pools = 0;
        static uint64_t next_phys = 0x420000000ULL;
        static uint64_t next_handle = 1;
        uint8_t *m = (uint8_t *)message;
        uint32_t cmd = *(uint32_t *)m;
        if (cmd == 1u) {
            uint32_t req_size = *(uint32_t *)(m + 8);
            if (req_size < 0x02000000u || req_size > 0x08000000u) req_size = 0x02000000u;
            uint64_t alloc_size = ((uint64_t)req_size + 0xfffu) & ~0xfffu;
            uint64_t h = next_handle++;
            if (num_pools < 64) {
                pools[num_pools++] = (GrmPool){ h, next_phys, alloc_size, 0 };
            }
            *(uint32_t *)(m + 32) = 0; /* MA_ErrNone */
            *(uint64_t *)(m + 40) = next_phys;
            *(uint64_t *)(m + 48) = alloc_size;
            *(uint64_t *)(m + 56) = h;
            uipc_log("GRM_MA cmd=1 -> h=%lu phys=%#lx size=%#lx", (unsigned long)h, (unsigned long)next_phys, (unsigned long)alloc_size);
            next_phys += (alloc_size + 0xfffffu) & ~0xfffffu;
        } else if (cmd == 3u) {
            uint64_t pbase = *(uint64_t *)(m + 8);
            uint64_t psize = *(uint64_t *)(m + 16);
            uint64_t h = next_handle++;
            if (num_pools < 64) {
                pools[num_pools++] = (GrmPool){ h, pbase, psize, 0 };
            }
            *(uint32_t *)(m + 48) = 0; /* MA_ErrNone */
            *(uint64_t *)(m + 56) = h;
            uipc_log("GRM_MA cmd=3 (attach h=%lu phys=%#lx size=%#lx) -> ok",
                     (unsigned long)h, (unsigned long)pbase, (unsigned long)psize);
        } else if (cmd == 9u) {
            uint64_t h = *(uint64_t *)(m + 8);
            uint64_t sz = *(uint64_t *)(m + 16);
            uint64_t align = *(uint64_t *)(m + 24);
            if (align < 64) align = 64;
            if (sz == 0) sz = 64;
            GrmPool *pl = NULL;
            for (int i = 0; i < num_pools; i++) {
                if (pools[i].handle == h) { pl = &pools[i]; break; }
            }
            if (pl) {
                uint64_t off = (pl->cur + align - 1) & ~(align - 1);
                if (off + sz > pl->size) off = 0; /* wrap if full */
                pl->cur = off + sz;
                *(uint32_t *)(m + 32) = 0; /* MA_ErrNone */
                *(uint64_t *)(m + 40) = pl->base + off;
            } else {
                *(uint32_t *)(m + 32) = 1;
                *(uint64_t *)(m + 40) = 0;
            }
        } else {
            *(uint32_t *)(m + 32) = 0;
            *(uint32_t *)(m + 48) = 0;
        }
        return 0;
    }
    /* Version / Lens version sync service (0x004b024e):
       cmd=5 -> current firmware version (status=0, major=2, minor=1 -> Ver 2.01)
       cmd=7 -> get_lensversion (status=0, version=0, flag=0 -> generic lens) */
    if (id == 0x004b024eu && message && osal_msg_size(message) >= 12) {
        uint8_t *m = (uint8_t *)message;
        uint32_t sz = osal_msg_size(message);
        uint32_t cmd = *(uint32_t *)m;
        if (sz > 4) memset(m + 4, 0, sz - 4);
        if (cmd == 5u && sz >= 10) {
            uint16_t *h = (uint16_t *)m;
            h[2] = 0; /* status = 0 */
            h[3] = 2; /* major = 2 */
            h[4] = 1; /* minor = 1 */
        }
        uipc_log("VERSION_SVC 0x4b024e cmd=%u sz=%u -> status=0", cmd, sz);
        return 0;
    }
    int rc = 0;
    if (try_remote_send(id, message, 1, &rc)) {
        uipc_log("snd_sync REMOTE q=%#x -> rc=%d", id, rc);
        return rc;
    }
    if (id == 0x8f013au && message) {
        const char *s = (const char *)message + 2;
        if (s[0] >= 0x20 && s[0] < 0x7f) {
            fprintf(stderr, "[im] %.64s\n", s);
        }
    } else if (id != 0x8f013au) {
        uint32_t *w = (uint32_t *)message;
        uint32_t sz = message ? osal_msg_size(message) : 0;
        // Several unhandled sync messages start with a pointer. Do not
        // export addresses or treat these as stable command identifiers.
        trace_stub(id, "unhandled-sync", sz, 0);
        uipc_log("snd_sync UNHANDLED q=%#x sz=%u w0=%#x w1=%#x w2=%#x w3=%#x",
                 id, sz, sz >= 4 ? w[0] : 0, sz >= 8 ? w[1] : 0,
                 sz >= 12 ? w[2] : 0, sz >= 16 ? w[3] : 0);
    }
    return 0;
}

int osal_snd_sync_msg(unsigned int id, void *message) {
    return osal_snd_sync_direct(id, message);
}

int __osal_snd_sync_msg(unsigned int id, void *message) {
    return osal_snd_sync_direct(id, message);
}

int __osal_finish_sync_cb(unsigned int id, void *message) { (void)id; (void)message; return 0; }

int osal_stat_msgq(unsigned int id, void *stats) {
    if (id == RM_SERVICE && stats) {
        unsigned *info = stats;
        info[0] = info[2] = info[3] = 0;
        info[1] = 1; // asynchronous service registered
        return 0;
    }
    MsgQueue *q = find_queue(id);
    if (stats) {
        *(unsigned int *)stats = q ? (unsigned int)q->count : 0u;
    }
    return 0;
}

int osal_set_msgq_broadcast_mode(unsigned int id, int mode) { (void)id; (void)mode; return 0; }
int osal_set_msgq_log_mode(unsigned int id, int mode) { (void)id; (void)mode; return 0; }
int osal_set_msgq_rt_mode(unsigned int id, int mode) { (void)id; (void)mode; return 0; }

int osal_sig_sem(unsigned int id) {
    SemObj *s = get_or_create_sem(id);
    if (!s) return -1;
    pthread_mutex_lock(&s->mtx);
    s->count++;
    pthread_cond_signal(&s->cv);
    pthread_mutex_unlock(&s->mtx);
    return 0;
}

int osal_wai_sem_tmo(unsigned int id, unsigned int timeout_ms) {
    SemObj *s = get_or_create_sem(id);
    if (!s) return -1;
    pthread_mutex_lock(&s->mtx);
    if (s->count == 0) {
        if (timeout_ms == 0) {
            pthread_mutex_unlock(&s->mtx);
            return -1022;
        } else if (timeout_ms == 0xffffffffu) {
            void **fp = (void **)__builtin_frame_address(0);
            fprintf(stderr, "[uipc] BLOCKED_SEM sem=%#x tid=%ld\n", id, (long)syscall(178));
            for (int f = 0; f < 5 && fp && (uintptr_t)fp > 0x100000UL && ((uintptr_t)fp & 7UL) == 0; f++) {
                void *lr = fp[1];
                if (!lr) break;
                Dl_info dli = {0};
                dladdr(lr, &dli);
                fprintf(stderr, "  sem#%d %p (%s+%#lx)\n", f, lr,
                        dli.dli_fname ? dli.dli_fname : "?",
                        dli.dli_fbase ? (unsigned long)lr - (unsigned long)dli.dli_fbase : 0UL);
                void **next = (void **)fp[0];
                if (next <= fp) break;
                fp = next;
            }
            s->waiters++;
            while (s->count == 0) pthread_cond_wait(&s->cv, &s->mtx);
            s->waiters--;
        } else {
            struct timespec ts;
            clock_gettime(CLOCK_REALTIME, &ts);
            ts.tv_sec += timeout_ms / 1000;
            ts.tv_nsec += (timeout_ms % 1000) * 1000000L;
            if (ts.tv_nsec >= 1000000000L) { ts.tv_sec++; ts.tv_nsec -= 1000000000L; }
            s->waiters++;
            while (s->count == 0) {
                if (pthread_cond_timedwait(&s->cv, &s->mtx, &ts) == ETIMEDOUT) {
                    s->waiters--;
                    pthread_mutex_unlock(&s->mtx);
                    return -1022;
                }
            }
            s->waiters--;
        }
    }
    s->count--;
    pthread_mutex_unlock(&s->mtx);
    return 0;
}

int osal_stat_sem(unsigned int id, void *stats) {
    SemObj *s = get_or_create_sem(id);
    if (stats) {
        uint32_t *st = (uint32_t *)stats;
        if (s) {
            pthread_mutex_lock(&s->mtx);
            st[0] = (s->count == 0 || s->waiters > 0) ? 1u : 0u;
            st[1] = (uint32_t)s->count;
            pthread_mutex_unlock(&s->mtx);
        } else {
            st[0] = 0u;
            st[1] = 0u;
        }
    }
    return 0;
}

int osal_dynamic_id(unsigned int type, unsigned int owner, unsigned long value) {
    (void)owner;
    /* Only write to out-pointer when value is actually a valid userspace pointer (>= 0x400000) */
    if (value < 0x400000ul) return 0;
    pthread_mutex_lock(&g_tbl_mtx);
    uint32_t id = g_next_dyn_id++;
    pthread_mutex_unlock(&g_tbl_mtx);
    *(uint32_t *)(uintptr_t)value = id;
    return 0;
}

int osal_lock_init(void *lock) { if (lock) memset(lock, 0, 8); return 0; }
int osal_lock(void *lock) { (void)lock; return 0; }
int osal_unlock(void *lock) { (void)lock; return 0; }
int osal_reg_public(unsigned int id) { (void)id; return 0; }
int osal_unreg_public(unsigned int id) { (void)id; return 0; }
int osal_get_uipc_stat(void *stat) { if (stat) memset(stat, 0, 64); return 0; }
int do_init(void) { return 0; }
