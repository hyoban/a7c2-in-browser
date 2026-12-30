import { test } from 'vite-plus/test';
import assert from 'node:assert/strict';
import { SdImage, fatTimestamp, formattedIds } from '../src/sdImage.ts';

test('the virtual card has a FAT16 boot sector and two initialized FATs', () => {
  const image = new SdImage();
  const boot = new DataView(image.read(0, 512).buffer);
  assert.equal(boot.getUint16(510, true), 0xaa55);
  const sector = boot.getUint16(11, true);
  const sectors = boot.getUint32(32, true);
  const reserved = boot.getUint16(14, true);
  const fatSize = boot.getUint16(22, true);
  const rootSize = Math.ceil((boot.getUint16(17, true) * 32) / sector);
  const copies = boot.getUint8(16);
  const clusters = Math.floor((sectors - reserved - fatSize * copies - rootSize) / boot.getUint8(13));
  assert.equal(sectors * sector, image.getattr().size);
  assert.ok(clusters >= 4085 && clusters < 65525);
  assert.ok((clusters + 2) * 2 <= sector * fatSize);
  assert.equal(copies, 2);
  for (let i = 0; i < copies; ++i) {
    assert.deepEqual([...image.read((reserved + i * fatSize) * sector, 6)], [248, 255, 255, 255, 0, 0]);
  }
});

test('sparse sector writes cross pages, stop at capacity and are isolated per boot', () => {
  const image = new SdImage();
  const end = image.getattr().size;
  const offset = end - 16385;
  assert.equal(image.write(offset, Uint8Array.of(1, 2, 3)), 3);
  assert.deepEqual([...image.read(offset - 1, 5)], [0, 1, 2, 3, 0]);
  assert.deepEqual([...new SdImage().read(offset, 3)], [0, 0, 0]);
  assert.throws(() => image.write(end - 1, Uint8Array.of(1, 2)), { code: 'ENOSPC' });
  assert.deepEqual([...image.read(end - 1, 512)], [0]);
});

test('FAT timestamps preserve local capture dates and round down to two seconds', () => {
  assert.equal(fatTimestamp('1980-01-01 00:00:00'), '33 0');
  assert.equal(fatTimestamp('2024-02-29 23:59:59'), '22621 49021');
  for (const invalid of ['2023-02-29 00:00:00', '2026-01-01 24:00:00', '2108-01-01 00:00:00', '']) {
    assert.equal(fatTimestamp(invalid), '');
  }
});

test('free space follows the FAT16 partition created by Sony Fsys', () => {
  const image = new SdImage();
  const boot = new DataView(image.read(0, 512).buffer);
  const mbr = new DataView(new ArrayBuffer(512));
  mbr.setUint32(454, 223, true);
  mbr.setUint16(510, 0xaa55, true);
  image.write(0, new Uint8Array(mbr.buffer));
  boot.setUint32(32, 1048576 - 223, true);
  boot.setUint8(13, 32);
  boot.setUint16(22, 128, true);
  image.write(223 * 512, new Uint8Array(boot.buffer));
  const clusters = Math.floor((1048576 - 223 - 1 - 256 - 32) / 32);
  // The old superfloppy FAT copy overlaps the new FAT, so initialize it.
  image.write(224 * 512, new Uint8Array(128 * 512));
  assert.equal(image.freeBytes(), clusters * 16384);
  image.write(224 * 512 + 4, Uint8Array.of(255, 255));
  assert.equal(image.freeBytes(), (clusters - 1) * 16384);
  image.write(224 * 512 + 4, new Uint8Array((clusters - 1) * 2).fill(255));
  assert.equal(image.canFit(16384), true);
  assert.equal(image.canFit(1, 1), false);
  assert.equal(image.canFit(16385), false);
  image.write(454, Uint8Array.of(255, 255, 255, 255));
  assert.equal(image.freeBytes(), 0);
});

test('format requires an exact mirror and counts a JPEG and its negative once', () => {
  const files = new Map([
    ['1.JPG', 'one'],
    ['1.DNG', 'one'],
    ['2.JPG', 'two'],
  ]);
  const mirror = new Map(files);
  assert.deepEqual(formattedIds(files, mirror), new Set(['one', 'two']));
  mirror.delete('1.DNG');
  assert.equal(formattedIds(files, mirror), undefined);
  mirror.set('1.DNG', 'old');
  assert.equal(formattedIds(files, mirror), undefined);
  assert.deepEqual(formattedIds(new Map(), new Map()), new Set());
});
