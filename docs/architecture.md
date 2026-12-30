# Implementation notes

## Viewer performance

The SolidJS viewer mounts a single Three.js scene. Camera controls update individual model properties. The viewport sleeps after movement settles, and LCD-only frames reuse the existing label layout. The canvas fills the window. A camera view offset keeps the model centered in the area left free by the toolbar and part card. Studio lighting is generated on first use. In dark mode the technical drawing pass inverts lightness but keeps the hue. The LCD and finder write zero alpha to stay out of that inversion. The SD popover mounts media rows only while open.

The viewer loads the VM on demand. Development uses HTTP range requests. The [static build](deployment.md) serves indexed, compressed disk packs.

Boot progress has three steps. The first counts decoded bytes of the kernel and startup files, and the last counts the prefetched parts of the application partition. Starting the kernel cannot be measured, so it shows no percentage.

## Interface text

Text lives beside its use as `tr('中文', 'English')`. Data created once, such as part descriptions and model targets, stores a `[Chinese, English]` pair that `say()` resolves when it is displayed.

## Guest runtime

The browser compiles the kernel while fetching the shims and opening the read-only ext4 partitions over HTTP Range. For the profiled v2.01 `nflasha15` size and UUID, three workers read common startup ranges into the in-memory disk cache. Other images use demand reads. The [range list](../web/src/bootRanges.ts) contains offsets and counts in 128 KiB units, with no firmware bytes.

Rebuild the shims after updating. The factory language screen needs the UPM reply for command `0x920204`. For detailed message tracing set `UIPC_SHIM_LOG=1` in the guest environment before launching `im.elf`.

The [framebuffer bridge](../shim/gpe_fb_bridge.c) renders GPE RGBA4444 and Sony LZ77 graphics. It preserves transparency so the firmware display can sit over the live viewfinder.

The browser saves BK4 `Backup_write` updates (`op=0x9` and `0xa`) from [the UIPC shim](../shim/libosal_uipc.c) to IndexedDB.

For v2.01, the device bridge aligns the libObj condition-variable clock during graphics initialization so the guest sleeps while waiting. The input bridge waits for appFw relocation before installing the UI hooks.

## Recording

### JPEG and HEIF recording on firmware 2.01

The standalone encoder in `codec/encode.cpp` converts RGBA into full-range 10-bit YUV with the selected chroma sampling and encodes an intra picture. The worker uses four wavefront threads. The bridge reads the HEVC sequence parameter set and rejects a mismatch in dimensions, chroma or bit depth before submitting the shot.

The browser sends a 160-byte exposure record and a JPEG thumbnail for single-image capture. The primary encoded payload travels in `/still_image`. For JPEG the shim removes the start marker so the Sony writer can supply its own header. For HEIF the payload starts with the big-endian main stream size followed by main and thumbnail streams. Each has a 4 KiB descriptor, parameter sets and length-prefixed HEVC data. Filler NALs keep Fsys ranges aligned. The shim checks tile counts, dimensions and lengths before passing HifInfo to RecordStill. The Sony writer builds the container, EXIF and references. Full-size playback still uses a browser preview for HIF.

### RAW recording on firmware 2.01

Rebuild the ARM64 shims when upgrading. BK4 field `0x1da` selects the RAW preset.

The browser sends a 160-byte exposure record, a 960 × 640 JPEG preview, a 160 × 106 JPEG thumbnail and uncompressed GRBG samples. A full-size frame has 65,482,752 bytes of samples regardless of the selected compression.

1. The ARM64 worker streams pairs of sensor rows through `raw_codec.h`. It writes uncompressed words, ARW2 blocks or four-component SOF3 lossless JPEG to a seekable staging file. The guest places the pixel stream at a 4 KiB boundary.
2. The worker describes the thumbnail, preview and pixel spans as `RawInfo` areas 9, 17 and 18. The original `mpr::stillrecord::_check_error` at `libmpr.so+0xe3938` checks the descriptors. The Chrome regression removes area 9, verifies the native result of −5 and then takes a valid shot in the same boot.
3. The SD worker synchronizes the output formats with `GetStillRecParam` and `SetStillRecParam`, then reserves a file number with `mpr::Capture` at `0xeb948`. The firmware's `mpr::RecordStill` at `0xeb260` receives shared RAW and optional JPEG or HEIF buffers. The virtual DMM service maps each handle to a generation, CPU address, DMA alias, capacity and reference count. Firmware threads can share and release the same allocation across messages. The DMA shim copies between mapped spans.
4. Sony's workers build the metadata and submit each file via `Fsys_WriteDirectFileAsyncV2`. The shim tracks the request cookie until both `fsys_callbackfunc` and `_write_finished` return for every file and DMM references reach zero. A timed-out job retains its buffers until a later shot can safely reclaim them. Only one exposure can use the pool at a time.
5. The worker flushes the volume and reads each file back through Fsys. The browser persists those bytes and marks the matching files as already written. The trace reports callbacks, completions, shares, releases and remaining references. Releases include initial allocations as well as shares.

**Scope.** Sony's writer consumes a prepared pixel stream. The virtual sensor and ARM64 RAW codec supply the Bayer stream. Browser encoders supply JPEG and HEVC data. Low space or a mismatched file number reservation can select the staged SD path before native submission. That path uses the compact TIFF serializer for RAW and JPEG for the rendered image. There is no automatic retry after native submission. The native 2.01 template omits BitsPerSample in the RAW directory and the simulation lacks physical sensor calibration. LibRaw can decode the full-resolution output. The [a7c2-qemu sensor report](https://github.com/chocotan/a7c2-qemu/tree/ce18ff7c89ee822e7b3f1c9e7772df57c714bffa/report/virtual-sensor) and [device models](https://github.com/chocotan/a7c2-qemu/tree/ce18ff7c89ee822e7b3f1c9e7772df57c714bffa/runtime/analysis/device-models) informed the buffer layout and DMM protocol.

## Directory Layout

```text
a7c2-in-browser/
├── shim/
│   ├── arw.c                # RAW staging, input check and compact fallback
│   ├── record_still.c       # Capture, RecordStill, Fsys receipts and readback
│   ├── still_dmm.h          # Shared guest buffers and reference counts
│   ├── raw_codec.h          # ARM64 guest software ARW2 and lossless JPEG codecs
│   ├── gpe_fb_bridge.c      # GPE RGBA4444/LZ77 software raster bridge, live HUD and key input
│   ├── libosal_uipc.c       # OSAL UIPC/msgq/utimer + BK4 Backup.bin live write-back shim
│   ├── virtual_playback.c   # Firmware 2.01 still playback queue and decoder handoff
│   ├── virtual_sd.c         # Firmware SD mount tracking and gallery synchronization
│   └── libsony_preload.c    # LD_PRELOAD DDR mmap & device node virtualization
├── scripts/
│   ├── build-hevc.sh        # Build the optional x265 WebAssembly encoder
│   └── build-shims.sh       # Cross-compile ARM64 shim .so libraries via Docker container
├── packages/
│   └── a7c2-model/          # Published to npm as @hyoban/a7c2-model, no SolidJS or firmware code
│       └── src/
│           ├── index.ts           # Public API
│           ├── a7c2Model.ts       # Procedural Sony α7C II 3D model + spring mechanical actuators
│           ├── modelMaterials.ts  # Surface textures, materials and studio lighting
│           ├── technicalDrawing.ts # Line-art render pass
│           └── lenses.ts          # E-mount lens specs and exposure mode names
└── web/
    ├── firmware-files.mjs   # Shared paths for local development and static packaging
    ├── vite.config.ts       # COOP/COEP headers + HTTP Range server for local firmware partitions
    └── src/
        ├── App.tsx                  # SolidJS manual, LCD compositor and camera controls
        ├── A7C2ThreeViewport.tsx    # 360° 3D CAD line-art & studio viewport + raycasted interactions
        ├── modelCallouts.ts         # SVG labels, projection and occlusion
        ├── opticsController.ts      # Lens controls, metering and firmware telemetry
        ├── cameraParts.ts           # Part descriptions, categories and default views
        ├── guestRuntime.ts          # Lazy VM import and host filesystem adapter
        ├── guestSetup.sh            # Guest filesystem and process setup
        ├── firmware.ts              # unkernel.wasm VM lifecycle, keybus, telemetry & NVRAM sync
        ├── viewfinder.ts            # Live webcam / optical 33MP CMOS sim, digital level & JPG capture
        ├── cameraTelemetry.ts       # Exposure stops & brightness calculation
        └── nvram.ts                 # IndexedDB persistence for Backup.bin & virtual SD gallery
```
