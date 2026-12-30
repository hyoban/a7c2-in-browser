import type { ReportProgress } from './bootProgress.ts';
import { bootPacks, chunkSize, diskPacks } from './bootRanges.ts';

// A pack may contain unrelated ext4 pages. The guest always addresses the
// original partition, including short reads at the end of the final page.
export function staticDisk(
  size: number,
  urls: string[],
  load: (url: string, bytes: number) => Promise<Uint8Array>,
  onWarm?: ReportProgress,
) {
  const packs = diskPacks(size);
  if (packs.length !== urls.length) throw new Error('Firmware pack index mismatch');
  const owner = new Uint16Array(Math.ceil(size / chunkSize));
  packs.forEach((pages, index) => {
    for (const page of pages) owner[page] = index;
  });
  const cache = new Map<number, Uint8Array>();
  const pending = new Map<number, Promise<void>>();

  function ensure(index: number) {
    const pages = packs[index];
    if (cache.has(pages[0])) return;
    const active = pending.get(index);
    if (active) return active;
    const task = load(urls[index], pages.length * chunkSize)
      .then((data) => {
        pages.forEach((page, i) => cache.set(page, data.subarray(i * chunkSize, (i + 1) * chunkSize)));
      })
      .finally(() => pending.delete(index));
    pending.set(index, task);
    return task;
  }

  // Read a demanded page immediately, even if prefetch has not reached it.
  let next = 0;
  let warmed = 0;
  const warmCount = 1 + bootPacks().length;
  const warm = async () => {
    while (next < warmCount) {
      try {
        await ensure(next++);
      } catch {
        /* Retry on demand. */
      }
      onWarm?.(++warmed, warmCount);
    }
  };
  for (let i = 0; i < 5; i++) void warm();

  function read(offset: number, length: number): Uint8Array | Promise<Uint8Array> {
    if (offset < 0 || length < 0 || offset + length > size) throw new RangeError('Outside firmware disk');
    if (!length) return new Uint8Array();
    const start = Math.floor(offset / chunkSize);
    const end = Math.floor((offset + length - 1) / chunkSize);
    const first = cache.get(start);
    if (start === end && first) return first.subarray(offset % chunkSize, (offset % chunkSize) + length);
    const waits = new Set<Promise<void>>();
    for (let i = start; i <= end; i++) {
      const task = ensure(owner[i]);
      if (task) waits.add(task);
    }
    if (waits.size) return Promise.all(waits).then(() => read(offset, length));
    const bytes = new Uint8Array(length);
    for (let i = start; i <= end; i++) {
      const relative = i * chunkSize - offset;
      bytes.set(cache.get(i)!.subarray(Math.max(0, -relative), length - relative), Math.max(0, relative));
    }
    return bytes;
  }
  return { size, read };
}
