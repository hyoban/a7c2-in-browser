#define _GNU_SOURCE
#include "record_still.h"
#include "still_dmm.h"
#include <dlfcn.h>
#include <pthread.h>
#include <sys/mman.h>
#include <unistd.h>

#define CALLBACK "_ZN3mpr11stillrecord17fsys_callbackfuncEPviPK22FSYSWRITEDIRECTFILERES"
#define FINISHED "_ZN3mpr11stillrecord15_write_finishedEPv"
#define DMA "_ZN3mpr4dmac16memcpyThreadSafeEPvS1_j"

struct receipt {
    char path[64];
    uintptr_t cookie;
    unsigned bytes;
    int submitted, callback, finished;
};
struct recording {
    struct pool pool;
    struct raw_info raw, image;
    struct receipt files[2];
    unsigned count;
    int error;
};
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
static struct recording job;
static unsigned serial;
static int active;

// Called from the OSAL DMM service. Leave all unrelated traffic to the
// general device model, including other allocation unit types.
int still_dmm(unsigned op, unsigned unit, unsigned handle, unsigned option, uint8_t *reply) {
    pthread_mutex_lock(&lock);
    int owned = (handle >> 24) == 0x69;
    if (active && op == 0x20 && unit > 1)
        for (unsigned i=1; i<ROLES; i++)
            if (job.pool.spans[i].unit == unit) owned = 1;
    if (owned && (!active || reserve(&job.pool,op,unit,handle,option,reply))) {
        if (active && (!handle || (handle >> 4) == (token(&job.pool,0) >> 4))) job.error = -31;
        reply[2] = 1;
    }
    pthread_mutex_unlock(&lock);
    return owned;
}

int still_copy(void *, void *, unsigned) __asm__(DMA);
int still_copy(void *dest, void *src, unsigned bytes) {
    pthread_mutex_lock(&lock);
    void *d = active ? resolve_alias(&job.pool,(uintptr_t)dest,bytes) : NULL;
    void *s = active ? resolve_alias(&job.pool,(uintptr_t)src,bytes) : NULL;
    if (d && s) memmove(d,s,bytes);
    else if (d || s) job.error = -32;
    pthread_mutex_unlock(&lock);
    if (d || s) return d && s ? 0 : -1;
    int (*orig)(void *,void *,unsigned) = dlsym(RTLD_NEXT,DMA);
    return orig(dest,src,bytes);
}

static struct receipt *receipt(uintptr_t cookie) {
    if (cookie && active)
        for (unsigned i=0; i<job.count; i++) if (job.files[i].cookie == cookie) return &job.files[i];
    return NULL;
}

// 2.01 request lifetime ends on return. Retain the cookie and byte count,
// never the request or a pointer into the submitting thread's stack.
int Fsys_WriteDirectFileAsyncV2(void *request) {
    int (*orig)(void *) = dlsym(RTLD_NEXT,"Fsys_WriteDirectFileAsyncV2");
    uint8_t *r = request;
    struct receipt *file = NULL;
    pthread_mutex_lock(&lock);
    if (active && r) {
        for (unsigned i=0; i<job.count; i++) {
            struct receipt *f = &job.files[i];
            if (strncmp(f->path,request,sizeof(f->path))) continue;
            file = f;
            memcpy(&f->cookie,r+0x500,8);
            memcpy(&f->bytes,r+0x42c,4);
            break;
        }
    }
    pthread_mutex_unlock(&lock);
    int rc = orig(request);
    if (file) {
        pthread_mutex_lock(&lock);
        file->submitted = 1;
        if (rc) job.error = -33;
        pthread_mutex_unlock(&lock);
    }
    return rc;
}

void still_callback(void *,int,const void *) __asm__(CALLBACK);
void still_callback(void *cookie, int rc, const void *result) {
    void (*orig)(void *,int,const void *) = dlsym(RTLD_NEXT,CALLBACK);
    orig(cookie,rc,result);
    pthread_mutex_lock(&lock);
    struct receipt *file = receipt((uintptr_t)cookie);
    if (file) {
        if (rc || file->callback) job.error = -34;
        file->callback = 1;
    }
    pthread_mutex_unlock(&lock);
}

void still_finished(void *) __asm__(FINISHED);
void still_finished(void *input) {
    void (*orig)(void *) = dlsym(RTLD_NEXT,FINISHED);
    uintptr_t cookie = 0;
    int rc = -1;
    if (input) { memcpy(&cookie,input,8); memcpy(&rc,(char *)input+8,4); }
    orig(input);
    pthread_mutex_lock(&lock);
    struct receipt *file = receipt(cookie);
    if (file) {
        if (rc || file->finished) job.error = -35;
        file->finished = 1;
    }
    pthread_mutex_unlock(&lock);
}

static int allocate(unsigned i, unsigned size, unsigned unit) {
    struct span *s = &job.pool.spans[i];
    unsigned capacity = (size + 4095u) & ~4095u;
    void *cpu = mmap(NULL,capacity,PROT_READ|PROT_WRITE,MAP_PRIVATE|MAP_ANONYMOUS,-1,0);
    if (cpu == MAP_FAILED) return -1;
    *s = (struct span){cpu,capacity,unit,unit == 1};
    return (uintptr_t)cpu <= job.pool.mapbase ? -1 : 0;
}
static void release_pool(void) {
    for (unsigned i=1; i<ROLES; i++) {
        struct span *s = &job.pool.spans[i];
        if (s->cpu) munmap(s->cpu,s->capacity);
    }
    memset(&job,0,sizeof(job));
}
static struct area area(unsigned role, unsigned offset, unsigned bytes) {
    return (struct area){token(&job.pool,role),offset,bytes,1};
}

static void exposure_metadata(const struct exposure *e, uint32_t *meta) {
    memset(meta,255,512);
    ((uint8_t *)meta)[0]=1; ((uint8_t *)meta)[1]=0;
    // Common EXIF inputs. The native writer suppresses absent (-1) fields.
    meta[1]=e->shutter[0]; meta[2]=e->shutter[1];
    if (e->aperture) { meta[3]=e->aperture; meta[4]=100; }
    meta[6]=e->iso>65535 ? 65535 : e->iso;
    meta[7]=3; meta[10]=e->iso;
    meta[13]=e->bias; meta[14]=6;
    if (e->focal) { meta[20]=e->focal; meta[21]=1; }
    if (e->equivalent) meta[34]=e->equivalent;
    memcpy(((uint8_t *)meta)+256,e->lens,63);
    ((uint8_t *)meta)[319]=0;
    meta[23]=e->width; meta[24]=e->height; meta[25]=960; meta[26]=640;
}

static int prepare_raw(const struct exposure *e, FILE *src, unsigned strip, unsigned bytes) {
    struct span *m = job.pool.spans;
    if (allocate(COMMON,0x41000,1) || allocate(CONTROL,4096,1) ||
        allocate(PREVIEW,e->preview_bytes+162,1) || allocate(PIXELS,bytes,1) ||
        allocate(THUMB,e->thumb_bytes,1) || allocate(RAW_HEADER,0x40000,0x80561) ||
        allocate(RAW_AUX,0x41000,0x66e)) return -1;
    if (fseek(src,2048,SEEK_SET) ||
        fread(m[PREVIEW].cpu+162,1,e->preview_bytes,src) != e->preview_bytes ||
        fread(m[THUMB].cpu,1,e->thumb_bytes,src) != e->thumb_bytes ||
        fseek(src,strip,SEEK_SET) || fread(m[PIXELS].cpu,1,bytes,src) != bytes) return -1;
    // RawInfo memory layout from the 2.01 writer and a7c2-qemu's
    // functional-capture-raw-blobs. Omit unavailable scalar metadata.
    exposure_metadata(e,(void *)m[COMMON].cpu);
    uint32_t *control = (void *)m[CONTROL].cpu;
    control[0]=65536;
    uint32_t *p=control+8;
    memset(p,255,104);
    p[0]=e->width; p[1]=e->height; p[2]=14;
    p[3]=e->type==5 ? 32767 : e->type ? 7 : 1;
    p[4]=32803; p[5]=p[6]=1; p[12]=p[13]=2;
    p[14]=e->type==5 ? 2 : e->type ? 4 : 0;
    p[15]=p[25]=0; p[24]=e->height;
    if (e->type==5) {
        p[16]=4104; p[17]=8192; p[18]=12288; p[19]=15856;
    }
    control[34]=0x01020001;
    control[35]=960; control[36]=640; control[37]=control[38]=2; control[42]=12;
    struct area *raw = job.raw.area;
    raw[0]=area(COMMON,0,512); raw[8]=area(COMMON,4096,0x40000);
    if (e->lens[0]) raw[3]=area(COMMON,256,64);
    raw[9]=area(THUMB,0,e->thumb_bytes);
    raw[10]=area(CONTROL,0,20); raw[11]=area(CONTROL,20,4);
    raw[14]=area(CONTROL,32,104); raw[15]=area(CONTROL,136,4);
    raw[16]=area(CONTROL,140,16); raw[20]=area(CONTROL,160,16);
    raw[17]=area(PREVIEW,0,e->preview_bytes+162); raw[18]=area(PIXELS,0,bytes);
    return 0;
}

// HEIFLib reads 40-byte tile records and assumes the three parameter
// sets immediately precede each frame. Check every span before submission.
static int valid_es(const uint8_t *data, unsigned bytes, unsigned width, unsigned height, unsigned chroma) {
    if (bytes < 8192 || bytes % 4096) return 0;
    if ((data[0x19f] >> 6) != chroma || (data[0x1a0] >> 5) != 2 ||
        (data[0x1a1] >> 5) != 2) return 0;
    const uint32_t *h=(const void *)data;
    if (h[1]!=width || h[2]!=height || h[8]!=4096 ||
        (h[3]!=1 && h[3]!=2) || h[4]!=h[3] ||
        h[5]*h[3]!=width || h[6]*h[4]!=height || h[5]>4096 || h[6]>4096) return 0;
    uint64_t end=4096;
    for (unsigned i=0;i<h[3]*h[4];i++) {
        const uint32_t *tile=h+14+i*10;
        if (!tile[0]) return 0;
        for (unsigned j=1;j<=3;j++) {
            unsigned n=tile[j]&65535;
            if ((tile[j]>>16)!=1 || n<6 || end+n>bytes) return 0;
            end+=n;
        }
        end+=tile[0];
    }
    return end+(h[0x1a8/4]&65535)==bytes;
}

static int prepare_heif(const struct exposure *e) {
    struct span *m=job.pool.spans;
    FILE *es=fopen("/tmp/keybus/still_image","rb");
    if (!es) return -1;
    uint32_t size=0;
    int ok=fread(&size,4,1,es)==1;
    unsigned main=__builtin_bswap32(size), thumb=e->image_bytes-4-main;
    if (!ok || main<8192 || main>64*1024*1024 || thumb<8192 || thumb>1048576 ||
        allocate(IMG_MAIN,main,1) || allocate(IMG_THUMB,thumb,1) ||
        allocate(HIF_AUX,0x40000,0x66d) || allocate(IMG_HEADER,0x100000,0x4bb) ||
        allocate(IMG_AUX,0x100000,0x4bc) || allocate(IMG_EXTRA,0x100000,0x4bd) ||
        fread(m[IMG_MAIN].cpu,1,main,es)!=main || fread(m[IMG_THUMB].cpu,1,thumb,es)!=thumb) {
        fclose(es);
        return -1;
    }
    fclose(es);
    if (!valid_es(m[IMG_MAIN].cpu,main,e->image_width,e->image_height,e->heif) ||
        !valid_es(m[IMG_THUMB].cpu,thumb,160,112,e->heif)) return -1;
    job.image.area[9]=area(IMG_MAIN,0,main);
    job.image.area[10]=area(IMG_THUMB,0,thumb);
    job.image.area[12]=area(HIF_PREVIEW,0,e->thumb_bytes);
    return 0;
}

static int prepare_image(const struct exposure *e, FILE *src, int paired) {
    struct span *m = job.pool.spans;
    if (!e->thumb_bytes || !e->image_width || !e->image_height ||
        e->size>2 || e->quality>3 || e->heif>2) return -1;
    unsigned preview=e->heif ? HIF_PREVIEW : IMG_THUMB;
    if (allocate(IMG_META,512,1) || allocate(preview,e->thumb_bytes,1)) return -1;
    if (paired) memcpy(m[preview].cpu,m[THUMB].cpu,e->thumb_bytes);
    else if (fread(m[preview].cpu,1,e->thumb_bytes,src)!=e->thumb_bytes) return -1;
    uint32_t *meta=(void *)m[IMG_META].cpu;
    exposure_metadata(e,meta);
    meta[23]=e->image_width; meta[24]=e->image_height;
    job.image.area[0]=area(IMG_META,0,512);
    if (e->lens[0]) job.image.area[3]=area(IMG_META,256,64);
    if (e->heif) return prepare_heif(e);
    // Sony's JPEG writer supplies SOI and the EXIF segments.

    if (e->image_bytes < 4 || e->image_bytes > 64*1024*1024 ||
        allocate(IMG_MAIN,e->image_bytes-2,1) || allocate(IMG_HEADER,0x40000,0x80d61) ||
        allocate(IMG_AUX,0x40000,0x27f) || allocate(IMG_EXTRA,0x40000,0x66d)) return -1;
    FILE *jpg = fopen("/tmp/keybus/still_image","rb");
    if (!jpg) return -1;
    unsigned n=e->image_bytes-2;
    int ok=fgetc(jpg)==255 && fgetc(jpg)==216 && fread(m[IMG_MAIN].cpu,1,n,jpg)==n;
    fclose(jpg);
    if (!ok) return -1;
    job.image.area[9]=area(IMG_MAIN,0,n);
    job.image.area[10]=area(IMG_THUMB,0,e->thumb_bytes);
    return 0;
}

static int complete(void) {
    if (outstanding(&job.pool)) return 0;
    for (unsigned i=0; i<job.count; i++) {
        struct receipt *f = &job.files[i];
        if (!f->submitted || !f->callback || !f->finished) return 0;
    }
    return 1;
}

static int read_card(FILE *dst) {
    int (*flush)(unsigned char)=dlsym(RTLD_DEFAULT,"Fsys_FlushVolume");
    int (*open)(const char *,uint64_t *,unsigned)=dlsym(RTLD_NEXT,"Fsys_Open");
    int (*read)(uint64_t,void *,int)=dlsym(RTLD_NEXT,"Fsys_Read");
    int (*close)(uint64_t)=dlsym(RTLD_NEXT,"Fsys_Close");
    if (!flush || !open || !read || !close || flush(job.files[0].path[0]) ||
        fseek(dst,0,SEEK_SET)) return -40;
    uint8_t buf[65536];
    for (unsigned i=0; i<job.count; i++) {
        const struct receipt *f=&job.files[i];
        uint64_t h=0;
        if (!f->bytes || open(f->path,&h,1)) return -41;
        unsigned pos=0;
        while (pos < f->bytes) {
            unsigned n=f->bytes-pos;
            if (n>sizeof(buf)) n=sizeof(buf);
            if (read(h,buf,n)!=(int)n || fwrite(buf,1,n,dst)!=n) break;
            pos+=n;
        }
        if (close(h) || pos!=f->bytes) return -42;
    }
    return 0;
}

// Menu changes in the virtual camera can precede MPR reconfiguration.
// The 2.01 preset carries two copies of the format descriptors at a
// stride of 0x44. Updating only the first leaves Capture in JPEG mode.
static int configure(const struct exposure *e) {
    int (*get)(void *)=dlsym(RTLD_DEFAULT,"_ZN3mpr16GetStillRecParamEPNS_13stillRecParamE");
    int (*set)(const void *)=dlsym(RTLD_DEFAULT,"_ZN3mpr16SetStillRecParamERKNS_13stillRecParamE");
    _Alignas(8) unsigned config[0x2a8/4]={0}, saved[0x2a8/4];
    if (!get || !set || get(config)) return -1;
    memcpy(saved,config,sizeof(config));
    int raw=e->mode==1, pair=raw && e->image_bytes;
    unsigned image=e->heif ? 4 : 1;
    for (unsigned slot=0;slot<2;slot++) {
        unsigned *v=config+17*slot;
        v[2]=raw ? 2 : image;
        v[3]=!raw ? 3 : e->type==5 ? 1 : e->type ? 2 : 0;
        v[4]=!raw ? e->size : e->type>=2 && e->type<=4 ? e->type-2 : 0;
        v[5]=raw ? (slot ? 0 : 4) : e->quality;
        v[7]=!raw && e->heif ? e->heif-1 : 255;
        v[10]=pair ? image : 0;
        v[12]=pair ? e->size : 3;
        v[13]=pair ? e->quality : 4;
        v[14]=slot && pair ? 0 : 10;
        v[15]=pair && e->heif ? e->heif-1 : 255;
        v[16]=pair ? 0 : UINT32_MAX;
    }
    config[18]=pair ? 2 : 1;
    return memcmp(saved,config,sizeof(config)) ? set(config) : 0;
}

// A single SD worker publishes jobs. One pin per source, additional
// references only via DMM. Never unmap on a timeout or a late callback.
int native_record(const struct exposure *e, FILE *src, FILE *dst, unsigned strip, unsigned bytes,
                  struct still_result *result) {
    int (*empty)(void)=dlsym(RTLD_DEFAULT,"_ZN3mpr11IsFifoEmptyEv");
    int (*capture)(void *,void *)=dlsym(RTLD_DEFAULT,"_ZN3mpr7CaptureERKNS_14captureInParamEPNS_15captureOutParamE");
    int (*record)(const void *,void *)=dlsym(RTLD_DEFAULT,"_ZN3mpr11RecordStillERKNS_18recordStillInParamEPNS_19recordStillOutParamE");
    Dl_info info;
    if (!empty || !capture || !record || !dladdr((void *)record,&info) ||
        (void *)record!=(uint8_t *)info.dli_fbase+0xeb260 ||
        (void *)capture!=(uint8_t *)info.dli_fbase+0xeb948 || !empty()) return -20;
    pthread_mutex_lock(&lock);
    if (active && complete()) {
        active=0;
        release_pool();
    }
    pthread_mutex_unlock(&lock);
    if (active || serial>=0xfffff || !e->number || e->number>99999) return -21;
    memcpy(&job.pool.mapbase,(char *)info.dli_fbase+0x3d82a0,8);
    job.pool.generation=++serial;
    job.count=bytes && e->image_bytes ? 2 : 1;
    if ((bytes && prepare_raw(e,src,strip,bytes)) ||
        (e->image_bytes && prepare_image(e,src,bytes!=0))) { release_pool(); return -22; }
    unsigned year,month,day,hour,min,sec;
    if (sscanf(e->date,"%u:%u:%u %u:%u:%u",&year,&month,&day,&hour,&min,&sec)!=6) {
        release_pool(); return -23;
    }
    _Alignas(8) unsigned char input[32]={0};
    input[6]=year; input[7]=year>>8; input[8]=month; input[9]=day;
    input[10]=hour; input[11]=min; input[12]=sec;
    _Alignas(8) unsigned output[16]={0};
    if (configure(e)) { release_pool(); return -28; }
    int rc=capture(input,output);
    if (rc || empty()) { release_pool(); return -24; }
    const void *params[0x150/8]={0};
    unsigned folder=output[10]&65535, number=output[12]&65535;
    // Consume a reservation with empty input on an incompatible destination.
    if (folder!=100 || number!=e->number) {
        record(params,output);
        release_pool();
        return -25;
    }
    int (*open_file)(const char *,uint64_t *,unsigned)=dlsym(RTLD_NEXT,"Fsys_Open");
    int (*close_file)(uint64_t)=dlsym(RTLD_NEXT,"Fsys_Close");
    for (unsigned i=0;i<job.count;i++) {
        snprintf(job.files[i].path,sizeof(job.files[i].path),"A:/DCIM/100MSDCF/DSC%05u.%s",number,bytes && !i ? "ARW" : e->heif ? "HIF" : "JPG");
        uint64_t handle=0;
        if (!open_file || !close_file || !open_file(job.files[i].path,&handle,1)) {
            if (handle && close_file) close_file(handle);
            record(params,output);
            release_pool();
            return -29;
        }
    }
    if (bytes) params[3]=&job.raw;
    if (e->image_bytes) params[e->heif ? 5 : 1]=&job.image;
    pthread_mutex_lock(&lock);
    active=1;
    pthread_mutex_unlock(&lock);
    rc=record(params,output);
    for (unsigned i=0;i<1500;i++) {
        pthread_mutex_lock(&lock);
        int unsubmitted=rc && !job.files[0].cookie && !job.files[1].cookie;
        int done=complete() || (unsubmitted && !outstanding(&job.pool));
        if (done) active=0;
        pthread_mutex_unlock(&lock);
        if (done) {
            int status=rc ? -26 : job.error ? job.error : read_card(dst);
            if (!status) {
                result->length=job.files[0].bytes;
                result->companion=job.files[1].bytes;
                result->shares=job.pool.shares;
                result->releases=job.pool.releases;
                result->refs=outstanding(&job.pool);
                for (unsigned j=0;j<job.count;j++) {
                    result->callbacks+=job.files[j].callback;
                    result->finished+=job.files[j].finished;
                }
            }
            release_pool();
            return status;
        }
        usleep(10000);
    }
    return -27;
}
