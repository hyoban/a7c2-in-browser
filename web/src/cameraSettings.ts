// Read the fixed-size BK4 fields observed on ILCE-7CM2 v2.01. Do not write
// guest settings here: appFw owns the backup and must apply its own validation.
function field(view: DataView, index: number, bytes = 1) {
  for (const base of [0, 0xed000]) {
    if (base + 256 > view.byteLength || view.getUint32(base + 12) !== 0x424b3400) continue;
    const sections = view.getUint32(base + 16, true);
    const properties = view.getUint32(base + 20, true);
    const start = view.getUint32(base + 24, true);
    const end = start + view.getUint32(base + 28, true);
    const section = base + 256 + 0x2cf * 6;
    const table = 256 + sections * 6;
    if (sections <= 0x2cf || table + properties * 6 > start || base + end > view.byteLength) continue;
    const entry = view.getUint32(section + 2, true) + index;
    if (index >= view.getUint16(section, true) || entry >= properties) continue;
    const ptr = view.getUint32(base + table + entry * 6 + 2, true);
    const offset = ptr & 0xffffff;
    if (ptr >>> 24 === bytes && offset >= start && offset + bytes <= end)
      return bytes === 4 ? view.getInt32(base + offset, true) : view.getUint8(base + offset);
  }
}

// BK4 shares one scale across the 1/3 and 1/2 EV step settings.
// Neutral = 20, +1/3 = 21, +1/2 = 22, +2/3 = 23, +1 = 24.
export function exposureBias(code: number | undefined) {
  if (code === undefined || code < 0 || code > 40) return 0;
  const distance = Math.abs(code - 20);
  return Math.sign(code - 20) * (Math.floor(distance / 4) + [0, 1 / 3, 1 / 2, 2 / 3][distance % 4]);
}

export function cameraSettings(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const read = (index: number) => field(view, index);
  const whiteBalance = read(0x365) ?? 0;
  const look = read(0x36f) ?? 0;
  // On 2.01 each preset has its own pair of fields. The horizontal
  // WB step is 500 (A0.5) and the vertical step is 250 (G0.25).
  const adjustment = (index: number, preset: number, low: number, high: number, fallback = 0) => {
    const value = field(view, index + preset * 2, 4);
    return value !== undefined && value >= low && value <= high ? value : fallback;
  };
  const lookValue = (index: number, low = -9, high = 9, fallback = 0) =>
    look < 16 ? adjustment(index, look, low, high, fallback) : fallback;
  return {
    aspect: read(0x1fc) ?? 0,
    // 2.01 APS-C S35 Shooting: On 0, Auto 1, Off 2. All current lenses are FE.
    apsC: read(0x284) === 0,
    size: read(0x1e0) ?? 1,
    quality: read(0x1dc) ?? 1,
    heif: read(0x1d6) ?? 0,
    // 0 uncompressed, 2/3/4 lossless L/M/S, 5 compressed.
    rawType: read(0x1da) ?? 5,
    format: read(0x1d8) ?? 3,
    focus: read(0x379),
    focusArea: read(0xe66) ?? 0,
    spotSize: read(0xe5a) ?? 1,
    focusMap: read(0x3ad) === 0, // 2.01 stores On as 0, Off as 1
    iso: read(0x332),
    evComp: exposureBias(read(0x33e)),
    // 2.01 fields measured by changing one item at a time on the camera.
    whiteBalance,
    look,
    amber: whiteBalance < 15 ? adjustment(0xc4b, whiteBalance, -9000, 9000) / 1000 : 0,
    green: whiteBalance < 15 ? adjustment(0xc69, whiteBalance, -9000, 9000) / 1000 : 0,
    contrast: lookValue(0xcdc),
    highlights: lookValue(0xcfc),
    shadows: lookValue(0xd1c),
    fade: lookValue(0xd3c, 0),
    saturation: lookValue(0xd5c),
    sharpness: lookValue(0xd7c, 0, 9, 4),
    sharpnessRange: lookValue(0xd9c, 1, 5, 3),
    clarity: lookValue(0xdbc, 0, 9, 1),
    metering: read(0x34e) ?? 0,
    silent: read(0x2d1) === 0,
    // Audio Signal(Shooting) on 2.01 writes 0 for On and 3 for Off.
    shootingAudio: read(0x48b) === 0,
    requireLens: read(0x2df) === 1,
    drive: read(0x2b3) ?? 0,
    timer: read(0x4be) ?? 0,
    timerBurst: read(0x4c2) ?? 0,
    movieFormat: read(0x1fe),
    hdRate: read(0x206),
    intraRate: read(0x208),
    sqRate: read(0x240),
    sqCapture: read(0x246),
  };
}

export type CameraSettings = ReturnType<typeof cameraSettings>;
export const defaultSettings = cameraSettings(new Uint8Array());

// ILCE-7CM2 Help Guide, JPEG Image Size/HEIF Image Size. Sony aligns
// the edges to pixels, so the encoded ratios are not always exact.
const imageSizes = [
  [
    [7008, 4672],
    [4608, 3072],
    [3504, 2336],
  ],
  [
    [6224, 4672],
    [4096, 3072],
    [3120, 2336],
  ],
  [
    [7008, 3944],
    [4608, 2592],
    [3504, 1968],
  ],
  [
    [4672, 4672],
    [3072, 3072],
    [2336, 2336],
  ],
] as const;

export function jpegOptions(settings: CameraSettings) {
  const sizes = imageSizes[settings.aspect] ?? imageSizes[0];
  const size = settings.apsC && settings.size === 0 ? 1 : settings.size;
  const [width, height] = sizes[size] ?? sizes[1];
  return {
    width,
    height,
    quality: [0.97, 0.92, 0.82, 0.68][settings.quality] ?? 0.92,
  };
}

export function capturePlan(settings: CameraSettings) {
  if (settings.drive === 5) return { delay: [10, 5, 2][settings.timer] ?? 10, count: 1 };
  if (settings.drive === 7) {
    const burst = [[10, 3], [10, 5], [], [5, 3], [5, 5], [2, 3], [2, 5]][settings.timerBurst];
    return { delay: burst?.[0] ?? 10, count: burst?.[1] ?? 3 };
  }
  return { delay: 0, count: 1 };
}

export function videoTiming(settings: CameraSettings, slowQuick: boolean) {
  const rate = slowQuick
    ? settings.sqRate
    : settings.movieFormat === 9
      ? settings.intraRate
      : settings.hdRate;
  const playback = rate === 6 ? 100 : rate === 1 ? 50 : 25;
  const fps: Record<number, number> = { 3: 100, 5: 50, 7: 25, 9: 12, 11: 6, 13: 3, 14: 2, 15: 1 };
  return { playback, capture: slowQuick ? (fps[settings.sqCapture ?? 3] ?? 100) : playback };
}

// Meter a downsampled 16×12 frame relative to the default multi pattern.
// Ratios avoid feeding the current exposure compensation back into itself.
export function meteringGain(data: Uint8ClampedArray, mode: number) {
  let total = 0,
    center = 0,
    spot = 0,
    peak = 0;
  for (let i = 0; i < 192; i++) {
    const v = data[i * 4] * 0.213 + data[i * 4 + 1] * 0.715 + data[i * 4 + 2] * 0.072;
    const dx = (i % 16) - 7.5,
      dy = Math.floor(i / 16) - 5.5;
    if (Math.abs(dx) < 4 && Math.abs(dy) < 3) center += v / 48;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) spot += v / 4;
    total += v / 192;
    peak = Math.max(peak, v);
  }
  const multi = total * 0.75 + center * 0.25;
  const measured = [multi, center * 0.75 + total * 0.25, spot, total, peak][mode] ?? multi;
  return Math.max(0.5, Math.min(2, (multi + 4) / (measured + 4)));
}
