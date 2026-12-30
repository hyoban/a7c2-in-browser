// Standalone WebAssembly encoder for the virtual sensor. x265 is built
// at 10-bit depth. One call produces one length-prefixed intra picture.
#include <stdint.h>
#include <string.h>
#include <stdlib.h>
#include <x265.h>

static uint16_t sample(int value) {
    return value < 0 ? 0 : value > 1023 ? 1023 : value;
}

// Full-range BT.601, as indicated by the 2.01 HEIF writer. Round only
// after conversion and chroma averaging, without an intermediate I420 frame.
static void convert(const uint8_t *rgba, int w, int h, int step, uint16_t *y) {
    uint16_t *u = y + w*h, *v = u + w*h/(2*step);
    for (int row=0; row<h; row+=step) {
        for (int x=0; x<w; x+=2) {
            int r=0, g=0, b=0;
            for (int dy=0; dy<step; ++dy) {
                int i = (row+dy)*w+x;
                for (int dx=0; dx<2; ++dx, ++i) {
                    const uint8_t *p = rgba + i*4;
                    r+=p[0]; g+=p[1]; b+=p[2];
                    y[i] = ((299*p[0] + 587*p[1] + 114*p[2])*1023 + 127500)/255000;
                }
            }
            double scale = 1023.0/(2*step*255);
            *u++ = sample(int(512.5 + scale*(-.168736*r - .331264*g + .5*b)));
            *v++ = sample(int(512.5 + scale*(.5*r - .418688*g - .081312*b)));
        }
    }
}

extern "C" int encode(uint8_t *buffer, int w, int h, int chroma, int qp) {
    if (!buffer || w<64 || h<64 || w>4096 || h>4096 || (w|h)&1 ||
        (chroma!=1 && chroma!=2) || qp<0 || qp>51) return -1;
    x265_param p;
    if (x265_param_default_preset(&p, "ultrafast", "zerolatency")) return -2;
    p.logLevel = X265_LOG_ERROR;
    p.internalCsp = chroma==2 ? X265_CSP_I422 : X265_CSP_I420;
    p.sourceWidth = w;
    p.sourceHeight = h;
    p.fpsNum = p.fpsDenom = 1;
    p.frameNumThreads = 1;
    p.bEnableWavefront = 1;
    p.lookaheadSlices = p.lookaheadThreads = 0;
    strcpy(p.numaPools, "4");
    p.bRepeatHeaders = 1;
    p.bAnnexB = p.bEmitInfoSEI = p.bEmitVUITimingInfo = p.bEmitVUIHRDInfo = 0;
    p.vui.bEnableVideoSignalTypePresentFlag = 1;
    p.vui.bEnableVideoFullRangeFlag = 1;
    p.vui.bEnableColorDescriptionPresentFlag = 1;
    p.vui.colorPrimaries = 1;
    p.vui.transferCharacteristics = 13;
    p.vui.matrixCoeffs = 5;
    p.rc.rateControlMode = X265_RC_CQP;
    p.rc.qp = qp;
    if (x265_param_apply_profile(&p, chroma==2 ? "main422-10-intra" : "main10-intra")) return -3;
    int step = chroma==2 ? 1 : 2;
    int capacity = w*h*4;
    uint16_t *y = (uint16_t *)malloc(capacity);
    if (!y) return -4;
    convert(buffer,w,h,step,y);
    x265_encoder *enc = x265_encoder_open(&p);
    if (!enc) { free(y); return -5; }
    x265_picture pic;
    x265_picture_init(&p,&pic);
    pic.bitDepth = 10;
    pic.planes[0] = y;
    pic.planes[1] = y+w*h;
    pic.planes[2] = y+w*h+w*h/(2*step);
    pic.stride[0] = w*2;
    pic.stride[1] = pic.stride[2] = w;
    x265_nal *nal;
    uint32_t count = 0;
    int rc = x265_encoder_encode(enc,&nal,&count,&pic,nullptr);
    if (!rc) rc = x265_encoder_encode(enc,&nal,&count,nullptr,nullptr);
    int size = 0;
    if (rc==1) for (uint32_t i=0; i<count; ++i) {
        if (nal[i].sizeBytes > unsigned(capacity-size)) { size=0; break; }
        memcpy(buffer+size,nal[i].payload,nal[i].sizeBytes);
        size += nal[i].sizeBytes;
    }
    x265_encoder_close(enc);
    free(y);
    return size ? size : -6;
}
