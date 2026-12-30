# Local firmware setup

The [3D viewer](../README.md) runs without Sony files. To power on the camera locally, use a desktop browser with WebAssembly JSPI and your own ILCE-7CM2 2.01 files. Firmware versions are significant because the shims use version-specific offsets and layouts.

## Files for local development

By default Vite looks in the repository root. To use a separate directory, set `A7C2_FW_ROOT` to the absolute path of the directory **containing both** `unpacked/` and `shim/` before starting Vite.

```text
$A7C2_FW_ROOT/
├── shim/
│   ├── Backup.bin
│   ├── libIMDB.so
│   ├── libosal_uipc.so
│   └── libsony_preload.so
└── unpacked/firmware-root/
    ├── 0700_part_image/dev/
    │   ├── nflasha7
    │   └── nflasha15
    └── 0800_appli/
        ├── setting/
        │   ├── DmmCfg.bin
        │   └── ulogio.bin
        └── tmp/images/
            ├── MYingHeiC-GB18030-SJ_wIcon.ltt
            └── MYingHeiC-Big5-SJ_wIcon.ltt
```

The two partitions, configuration files, fonts and `libIMDB.so` come from the firmware. Use a 2,390,264-byte initial settings file for `Backup.bin`. A saved browser backup takes precedence on subsequent boots. Keep personal backups out of the repository and the public build.

```sh
# From the repository root after pnpm install
export A7C2_FW_ROOT=/absolute/path/to/camera-files
pnpm dev
```

Keep the server bound to loopback. It exposes the files above on local `/fw/` routes, including the initial settings file. If boot fails with a missing-file error, compare the failing request with [the route map](../web/firmware-files.mjs). Restart Vite after changing the root. The [static build](deployment.md) uses the same root but reads its factory settings from `unpacked/firmware-root/0110_backup/SYSIPSX-DSLR/PP/CX89701_ALLLANG.bin`.

## Rebuilding the ARM64 shims

The repository includes source for `libosal_uipc.so` and `libsony_preload.so`. The [build script](../scripts/build-shims.sh) expects an existing, running ARM64 Docker container named `a7c2-cc` (override with `A7C2_CC_CONTAINER`). A Docker image and the Sony libraries are not included.

The container needs Clang, a linker, tar, ARM64 headers and these inputs

- `/syslib/libc-2.25.so`, `/syslib/libpthread-2.25.so` and `/syslib/libdl-2.25.so` from the target environment.
- [a7c2-qemu runtime/analysis](https://github.com/chocotan/a7c2-qemu/tree/ce18ff7c89ee822e7b3f1c9e7772df57c714bffa/runtime/analysis) under `/ref`, including the GPE renderer, LZ77 decoder, virtual lens HUD and their headers.

Run `./scripts/build-shims.sh` from the repository root. It always writes to the checkout’s `shim/` directory. If using an external firmware root, copy the two outputs into its `shim/` directory.

## Optional HEIF encoder

Run `pnpm build:hevc` at the repository root with Docker, curl and shasum available. The [script](../scripts/build-hevc.sh) builds x265 4.1 with Emscripten. The encoder loads on HEIF capture and requires SIMD, pthreads and cross-origin isolation. Keep the generated module, WebAssembly, license and corresponding source archive together under `web/public/hevc/` when deploying.
