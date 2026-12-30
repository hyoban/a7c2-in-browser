import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { test, afterAll } from 'vite-plus/test';
import assert from 'node:assert/strict';
import { arwPreview, negativeName, rawDimensions, rawExposure } from '../src/sensorRaw.ts';

const shot = {
  width: 2,
  height: 2,
  timestamp: '2026-12-30 12:00:00',
  iso: 400,
  shutter: { num: 1, den: 125 },
  apsC: false,
  evComp: -1 / 3,
};
const jpeg = Uint8Array.of(255, 216, 255, 217);

// Exercise the same C producer compiled into the ARM64 guest. No Sony
// libraries are needed for the pixel stream tests.
const dir = mkdtempSync(tmpdir() + '/a7c2-raw-');
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const binary = dir + '/codec';
execFileSync(
  'cc',
  [
    '-std=c11',
    '-O2',
    '-Wall',
    '-Werror',
    '-I',
    fileURLToPath(new URL('../../shim/', import.meta.url)),
    '-x',
    'c',
    '-',
    '-o',
    binary,
  ],
  {
    input: `#include "raw_codec.h"
    int main(void) {
      unsigned header[40];
      if (fread(header, 4, 40, stdin) != 40 || header[3] != 4) return 1;
      for (unsigned i = 0; i < 2; i++) if (fgetc(stdin) != 255 || fgetc(stdin) != 216 || fgetc(stdin) != 255 || fgetc(stdin) != 217) return 2;
      return raw_strip(stdin, stdout, header[0], header[1], header[2]) != 0;
    }`,
  },
);
const encode = (input) => new Uint8Array(execFileSync(binary, [], { input }));

test('guest receives exposure, preview and uncompressed GRBG for every preset', () => {
  const rgba = () => Uint8ClampedArray.of(0, 255, 0, 255, 0, 255, 255, 255, 0, 0, 255, 255, 255, 0, 255, 255);
  const request = rawExposure(shot, jpeg, 0, rgba, jpeg);
  assert.equal(arwPreview(request), undefined);
  assert.deepEqual(request.slice(160, 164), jpeg);
  assert.deepEqual([...new Uint16Array(request.buffer, 168)], [16383, 0, 16383, 0]);
  assert.equal(new DataView(request.buffer).getInt32(28, true), -2);
  assert.deepEqual(encode(request), request.slice(168));
  for (const type of [2, 3, 4])
    assert.deepEqual(rawExposure(shot, jpeg, type, rgba, jpeg).slice(160), request.slice(160));
  assert.throws(() => encode(request.slice(0, -1)));
  assert.throws(() => encode(Uint8Array.from([...request, 0])));
});

test('ARW2 packs each colour independently, including flat blocks', () => {
  const frame = new Uint8ClampedArray(32 * 2 * 4);
  for (let i = 0; i < 32; i++) frame[i * 4 + 1] = 255;
  const request = rawExposure({ ...shot, width: 32 }, jpeg, 5, () => frame, jpeg);
  const data = encode(request);
  assert.equal(data.length, 64);
  const view = new DataView(data.buffer);
  for (const pos of [0, 16, 32, 48]) {
    const v = view.getUint32(pos, true);
    assert.equal(v & 2047, pos ? 0 : 2047);
    assert.equal((v >> 11) & 2047, v & 2047);
    assert.notEqual((v >> 22) & 15, (v >> 26) & 15);
  }
  assert.throws(() => rawExposure(shot, jpeg, 5, () => frame, jpeg), /dimensions/);
  assert.throws(() => rawExposure(shot, jpeg, 1, () => frame, jpeg), /Unknown/);
});

test('SOF3 differences recover every GRBG sample across row and readback boundaries', () => {
  const width = 64,
    height = 70;
  const frame = (type) =>
    rawExposure(
      { ...shot, width, height },
      jpeg,
      type,
      (y, n) =>
        Uint8ClampedArray.from({ length: n * width * 4 }, (_, i) => (i * 77 + y * 31 + (i >> 7)) & 255),
      jpeg,
    );
  const samples = new Uint16Array(frame(0).buffer, 168);
  for (const type of [2, 3, 4]) {
    const data = encode(frame(type));
    const start = 0;
    assert.deepEqual(Array.from(data.subarray(start, start + 4)), [255, 216, 255, 195]);
    assert.deepEqual(Array.from(data.subarray(-2)), [255, 217]);
    let pos = start + 2;
    while (data[pos + 1] !== 218) pos += 2 + data[pos + 2] * 256 + data[pos + 3];
    pos += 2 + data[pos + 2] * 256 + data[pos + 3];
    let left = 0,
      byte;
    const read = (n) => {
      let bits = 0;
      while (n--) {
        if (!left) {
          byte = data[pos++];
          if (byte === 255) assert.equal(data[pos++], 0);
          left = 8;
        }
        bits = bits * 2 + ((byte >> --left) & 1);
      }
      return bits;
    };
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        for (const c of [0, 1, width, width + 1]) {
          const i = y * width + x + c;
          const prev = x ? samples[i - 2] : y ? samples[i - width * 2] : 8192;
          const n = read(1) ? read(4) + 1 : 0;
          const v = read(n);
          assert.equal(prev + (v < 2 ** (n - 1) ? v + 1 - 2 ** n : v), samples[i]);
        }
      }
    }
    assert.equal(pos, data.length - 2);
  }
});

test('ARW linearization retains all 256 input codes across bounded row reads', () => {
  const rows = [];
  const file = rawExposure(
    { ...shot, width: 256, height: 66 },
    jpeg,
    0,
    (y, count) => {
      rows.push([y, count]);
      return Uint8ClampedArray.from({ length: count * 256 * 4 }, (_, i) => (i >> 2) % 256);
    },
    jpeg,
  );
  assert.deepEqual(rows, [
    [0, 64],
    [64, 2],
  ]);
  const view = new DataView(file.buffer, file.length - 512);
  const table = Array.from({ length: 256 }, (_, i) => view.getUint16(i * 2, true));
  assert.equal(table[0], 0);
  assert.equal(table.at(-1), 16383);
  assert.ok(table.every((v, i) => !i || v > table[i - 1]));
  assert.throws(() => rawExposure(shot, jpeg, 0, () => new Uint8ClampedArray(0), jpeg));
});

test('RAW dimensions follow the sensor and RAW preset independently of JPEG size', () => {
  for (const type of [0, 2, 5]) {
    assert.deepEqual(rawDimensions(false, type), { width: 7008, height: 4672 });
    assert.deepEqual(rawDimensions(true, type), { width: 4608, height: 3072 });
  }
  assert.equal(rawDimensions(false, 3).width, 4608);
  assert.equal(rawDimensions(false, 4).width, 3504);
});

test('RAW companions preserve DCF names and existing DNG records', () => {
  assert.equal(negativeName('DSC00001.JPG', 'ARW'), 'DSC00001.ARW');
  assert.equal(negativeName('DSC00002.ARW', 'ARW'), 'DSC00002.ARW');
  assert.equal(negativeName('DSC00003.HIF', undefined), 'DSC00003.DNG');
});

test('DMM handles survive a shared release and expire with their generation', () => {
  const dmm = dir + '/dmm';
  execFileSync(
    'cc',
    [
      '-std=c11',
      '-Wall',
      '-Werror',
      '-I',
      fileURLToPath(new URL('../../shim/', import.meta.url)),
      '-x',
      'c',
      '-',
      '-o',
      dmm,
    ],
    {
      input: `#include "still_dmm.h"
      #include <assert.h>
      #include <stdlib.h>
      int main(void) {
        unsigned size = 7008 * 4672 * 2;
        uint8_t *data = malloc(size), reply[64] = {0};
        assert(data);
        struct pool p = {.generation=1, .mapbase=0x1000};
        p.spans[PIXELS]=(struct span){data,size,1,1};
        unsigned h=token(&p,PIXELS);
        assert(reserve(&p,0x21,2,h,1,reply));
        assert(!reserve(&p,0x21,1,h,1,reply));
        assert(!reserve(&p,0x23,1,h,2,reply));
        assert(!reserve(&p,0x2a,1,h,0,reply));
        uint64_t alias;
        memcpy(&alias,reply+24,8);
        assert(resolve_alias(&p,alias+size-2,2)==data+size-2);
        assert(!resolve_alias(&p,alias+size-2,3));
        assert(!resolve_alias(&p,alias-1,1));
        assert(!reserve(&p,0x23,1,h,2,reply));
        assert(!resolve_alias(&p,alias,1));
        assert(reserve(&p,0x23,1,h,2,reply));
        assert(p.shares==1 && p.releases==2 && !outstanding(&p));
        p.generation++;
        p.spans[PIXELS].refs=1;
        assert(reserve(&p,0x23,1,h,2,reply));
        p.spans[RAW_HEADER]=(struct span){reply,sizeof(reply),0x80561,0};
        assert(!reserve(&p,0x20,0x80561,0,1,reply));
        assert(reserve(&p,0x20,0x80561,0,1,reply));
        assert(outstanding(&p)==2);
        free(data);
      }`,
    },
  );
  execFileSync(dmm);
});
