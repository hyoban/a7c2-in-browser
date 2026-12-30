#!/usr/bin/env bash
# Build the standalone 10-bit HEVC sensor encoder. No firmware files are mounted.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dest="$root/web/public/hevc"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work"
if [[ -f "$root/x265.tar.gz" ]]; then
  cp "$root/x265.tar.gz" .
else
  curl --fail --location --retry 3 --output x265.tar.gz \
    https://bitbucket.org/multicoreware/x265_git/get/4.1.tar.gz
fi
echo '7d23cdcdbd510728202c0dfbf7c51eda26a395de2096c504c2b10d6035711102  x265.tar.gz' | shasum -a 256 -c -
cp "$root/codec/encode.cpp" .
mkdir x
tar -xzf x265.tar.gz --strip-components=1 -C x
# emcmake reports i686, which makes x265 add incompatible x86 code generation flags.
docker run -i --rm --platform linux/amd64 -v "$work:/work" -w /work emscripten/emsdk:4.0.12 bash -es <<'BUILD'
sed -i 's/string(TOLOWER "${CMAKE_SYSTEM_PROCESSOR}" SYSPROC)/set(SYSPROC wasm32)/' x/source/CMakeLists.txt
emcmake cmake -S x/source -B out -DCMAKE_BUILD_TYPE=Release -DENABLE_ASSEMBLY=OFF \
  -DENABLE_CLI=OFF -DENABLE_SHARED=OFF -DENABLE_LIBNUMA=OFF -DHIGH_BIT_DEPTH=ON \
  -DCMAKE_CXX_FLAGS="-pthread -msimd128 -Wno-error" -DCMAKE_C_FLAGS="-pthread -msimd128"
cmake --build out --target x265-static -j6
em++ -O3 -pthread -msimd128 -Ix/source -Iout encode.cpp out/libx265.a \
  -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=worker -sPTHREAD_POOL_SIZE=5 \
  -sALLOW_MEMORY_GROWTH -sINITIAL_MEMORY=67108864 -sSTACK_SIZE=2097152 \
  -sDEFAULT_PTHREAD_STACK_SIZE=2097152 -sEXPORTED_FUNCTIONS=_encode,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8 -o encoder.mjs
BUILD
mkdir -p "$dest"
cp encoder.mjs encoder.wasm x/COPYING "$dest/"
# Provide the matching sources and build instructions alongside the module.
mkdir -p source/{scripts,codec}
cp "$root/scripts/build-hevc.sh" source/scripts/
cp encode.cpp source/codec/
cp x265.tar.gz x/COPYING source/
tar -czf "$dest/source.tar.gz" source
