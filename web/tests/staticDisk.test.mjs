import { test } from 'vite-plus/test';
import assert from 'node:assert/strict';
import manifest from '../firmware-manifest.json' with { type: 'json' };
import { bootPacks, chunkSize, diskPacks } from '../src/bootRanges.ts';
import { staticDisk } from '../src/staticDisk.ts';

const { size } = manifest.files.nflasha15;
const packs = diskPacks(size);
const urls = packs.map((_, index) => String(index));
const last = packs.length - 1;

test('every firmware page has one owner and production packs stay below the asset limit', () => {
  const pages = packs.flat().sort((a, b) => a - b);
  assert.equal(pages.length, Math.ceil(size / chunkSize));
  pages.forEach((page, index) => assert.equal(page, index));
  assert.ok(packs.every((pages) => pages.length * chunkSize <= 8 * 1024 * 1024));
});

test('scattered pages, concurrent reads, failed fetch recovery and the last short page', async () => {
  const calls = new Map();
  const disk = staticDisk(size, urls, async (id, length) => {
    const index = Number(id);
    const count = (calls.get(index) ?? 0) + 1;
    calls.set(index, count);
    if (index === last && count === 1) throw new Error('offline');
    const bytes = new Uint8Array(length);
    packs[index].forEach((page, i) => {
      bytes[i * chunkSize] = page % 256;
      bytes[(i + 1) * chunkSize - 1] = page % 256;
    });
    return bytes;
  });
  const offset = 2 * chunkSize - 1;
  assert.deepEqual([...(await disk.read(offset, 2))], [1, 2]);
  assert.equal(calls.has(1 + bootPacks().length), false);
  await assert.rejects(disk.read(size - 1, 1), /offline/);
  const [a, b] = await Promise.all([disk.read(size - 1, 1), disk.read(size - 10, 10)]);
  assert.equal(a.length, 1);
  assert.equal(b.length, 10);
  assert.equal(calls.get(last), 2);
  assert.throws(() => disk.read(size, 1), RangeError);
});
