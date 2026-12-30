#!/usr/bin/env bash
set -euo pipefail

CONTAINER="${A7C2_CC_CONTAINER:-a7c2-cc}"

SHIM_DIR="$(cd "$(dirname "$0")/../shim" && pwd)"
out=$(mktemp -d "$SHIM_DIR/.build.XXXXXX")
trap 'rm -rf "$out"' EXIT

# The compiler container may have another checkout mounted at /work.
echo "[build] Compiling shims from $SHIM_DIR..."
COPYFILE_DISABLE=1 tar -C "$SHIM_DIR" -cf - libosal_uipc.c libsony_preload.c gpe_fb_bridge.c virtual_sd.c virtual_playback.c arw.c raw_codec.h record_still.c record_still.h still_dmm.h |
docker exec -i "$CONTAINER" sh -ec '
  tmp=$(mktemp -d)
  trap "rm -rf $tmp" EXIT
  cd "$tmp"
  tar -xf -
  # Neither guest library links compiler-rt for out-of-line atomic helpers.
  clang -shared -fPIC -O2 -mno-outline-atomics -Wall -Wno-unused-function -nostdlib \
    -o libosal_uipc.so libosal_uipc.c \
    /syslib/libc-2.25.so /syslib/libpthread-2.25.so /syslib/libdl-2.25.so \
    -Wl,--allow-shlib-undefined
  clang -shared -fPIC -O2 -mno-outline-atomics -Wall -Wno-unused-function -Wno-unused-variable -nostdlib \
    -I/ref -o libsony_preload.so \
    libsony_preload.c gpe_fb_bridge.c virtual_sd.c virtual_playback.c arw.c record_still.c \
    /ref/gpe-raster.c /ref/gpe-sprite.c /ref/sony-lz77.c /ref/device-models/virtual-lens-hud.c \
    /syslib/libc-2.25.so /syslib/libpthread-2.25.so /syslib/libdl-2.25.so \
    -Wl,--allow-shlib-undefined
  tar -cf - libosal_uipc.so libsony_preload.so
' | tar -C "$out" -xf -

for lib in libosal_uipc.so libsony_preload.so; do
  if ! cmp -s "$out/$lib" "$SHIM_DIR/$lib"; then
    mv -f "$out/$lib" "$SHIM_DIR/$lib"
  fi
done
echo "[build] Done."
