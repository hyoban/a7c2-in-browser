// A 512 MiB FAT16 superfloppy. The guest owns its sectors for one boot.
// Allocate only written pages, so an empty card costs a few KiB.
const PAGE = 16384;
const SIZE = 512 * 1024 * 1024;
export class SdImage {
  private pages = new Map<number, Uint8Array>();
  constructor() {
    const boot = new Uint8Array(512);
    const v = new DataView(boot.buffer);
    const label = (offset: number, text: string) => boot.set(new TextEncoder().encode(text), offset);
    boot.set([0xeb, 0x3c, 0x90]);
    label(3, 'MSDOS5.0');
    v.setUint16(11, 512, true);
    boot[13] = 16; // sectors per cluster
    v.setUint16(14, 1, true);
    boot[16] = 2;
    v.setUint16(17, 512, true);
    boot[21] = 0xf8;
    v.setUint16(22, 256, true); // sectors per FAT
    v.setUint16(24, 32, true);
    v.setUint16(26, 64, true);
    v.setUint32(32, SIZE / 512, true);
    boot[36] = 0x80;
    boot[38] = 0x29;
    v.setUint32(39, 0x7c020201, true);
    label(43, 'SONY       FAT16   ');
    v.setUint16(510, 0xaa55, true);
    this.write(0, boot);
    for (const sector of [1, 257]) this.write(sector * 512, Uint8Array.of(0xf8, 255, 255, 255));
  }

  private space() {
    // Fsys_FormatV2 replaces the initial superfloppy with partitioned FAT16.
    const sector = (lba: number) => new DataView(this.read(lba * 512, 512).buffer);
    const first = sector(0);
    const start = first.getUint16(11, true) === 512 ? 0 : first.getUint32(454, true);
    if (start >= SIZE / 512) return 0;
    const boot = start ? sector(start) : first;
    if (boot.getUint16(11, true) !== 512 || boot.getUint16(510, true) !== 0xaa55) return 0;
    const count = boot.getUint16(19, true) || boot.getUint32(32, true);
    const reserved = boot.getUint16(14, true);
    const copies = boot.getUint8(16);
    const sectors = boot.getUint16(22, true);
    const root = Math.ceil(boot.getUint16(17, true) / 16);
    const stride = boot.getUint8(13);
    const clusters = Math.floor((count - reserved - copies * sectors - root) / stride);
    if (
      !reserved ||
      !copies ||
      !stride ||
      stride > 128 ||
      stride & (stride - 1) ||
      start + count > SIZE / 512 ||
      clusters < 4085 ||
      clusters >= 65525 ||
      clusters + 2 > sectors * 256
    )
      return 0;
    const fat = new DataView(this.read((start + reserved) * 512, (clusters + 2) * 2).buffer);
    let free = 0;
    for (let n = 2; n < clusters + 2; n++) if (!fat.getUint16(n * 2, true)) free++;
    return { available: free * stride * 512, cluster: stride * 512 };
  }

  freeBytes() {
    const space = this.space();
    return space && space.available;
  }

  canFit(...lengths: number[]) {
    const space = this.space();
    if (!space || !lengths.length || lengths.some((n) => !Number.isSafeInteger(n) || n < 0)) return false;
    // Each stream (including the negative in RAW+JPEG) has its own cluster chain.
    const required = lengths.reduce((sum, n) => sum + Math.ceil(n / space.cluster) * space.cluster, 0);
    return required > 0 && required <= space.available;
  }

  getattr() {
    return { type: 'file' as const, size: SIZE, mode: 0o600 };
  }

  read(offset: number, length: number) {
    const out = new Uint8Array(Math.max(0, Math.min(SIZE - offset, length)));
    for (let i = 0; i < out.length;) {
      const start = (offset + i) % PAGE;
      const n = Math.min(PAGE - start, out.length - i);
      const page = this.pages.get(Math.floor((offset + i) / PAGE));
      if (page) out.set(page.subarray(start, start + n), i);
      i += n;
    }
    return out;
  }

  write(offset: number, data: Uint8Array) {
    if (offset < 0 || offset + data.length > SIZE)
      throw Object.assign(new Error('SD card full'), { code: 'ENOSPC' });
    for (let i = 0; i < data.length;) {
      const index = Math.floor((offset + i) / PAGE);
      const start = (offset + i) % PAGE;
      const n = Math.min(PAGE - start, data.length - i);
      let page = this.pages.get(index);
      if (!page) this.pages.set(index, (page = new Uint8Array(PAGE)));
      page.set(data.subarray(i, i + n), start);
      i += n;
    }
    return data.length;
  }
}

// Fsys uses local FAT dates and two-second time units.
export function fatTimestamp(timestamp: string) {
  const parts = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(timestamp);
  if (!parts) return '';
  const [, year, month, day, hour, minute, second] = parts.map(Number);
  if (
    year < 1980 ||
    year > 2107 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > new Date(Date.UTC(year, month, 0)).getUTCDate() ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    return '';
  return `${((year - 1980) << 9) | (month << 5) | day} ${(hour << 11) | (minute << 5) | (second >> 1)}`;
}

// Fsys accepts DOS names on this volume. Keep the original download name
// and extension in the gallery. WBM is a private alias for WebM on the card.
export function cardName(filename: string, id: string, collision = 0) {
  const name = filename.toUpperCase().replace(/\.WEBM$/, '.WBM');
  if (!collision && /^[A-Z0-9_-]{1,8}\.[A-Z0-9]{1,3}$/.test(name)) return name;
  const ext = name.match(/\.([A-Z0-9]{1,3})$/)?.[1] ?? 'BIN';
  let hash = 0;
  for (const char of id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return 'V' + ((hash + collision) >>> 0).toString(36).toUpperCase().padStart(7, '0') + '.' + ext;
}

// Keep each format in separate cache slots even for identical file numbers.
export function stillPath(key: number) {
  if (!Number.isInteger(key) || key <= 0 || key >= 300000 || key % 100000 === 0) return '';
  return (
    '/DCIM/100MSDCF/DSC' +
    String(key % 100000).padStart(5, '0') +
    ['.JPG', '.HIF', '.ARW'][Math.floor(key / 100000)]
  );
}

// An edit applies only to the exact revision the camera was displaying.
// The host must never clear unmatched or still-pending gallery files.
export function formattedIds(files: ReadonlyMap<string, string>, mirror: ReadonlyMap<string, string>) {
  if (files.size !== mirror.size) return;
  for (const [path, id] of files) if (mirror.get(path) !== id) return;
  return new Set(files.values());
}
