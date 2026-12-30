import type { Shot } from './captureExif';

// Virtual ARW. The source is an 8-bit browser frame. Linearize
// before quantizing to 14-bit samples, without claiming extra sensor precision.
const linear = Uint16Array.from({ length: 256 }, (_, index) => {
  const v = index / 255;
  return Math.round(16383 * (v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
});

// Galleries created before ARW support contain DNGs without a format flag.
export function negativeName(filename: string, format: 'ARW' | undefined) {
  return filename.replace(/\.[^.]+$/, '.' + (format ?? 'DNG'));
}

export function rawDimensions(apsC: boolean, rawType: number) {
  if (rawType === 4) return { width: 3504, height: 2336 };
  if (apsC || rawType === 3) return { width: 4608, height: 3072 };
  return { width: 7008, height: 4672 };
}

function exposureHeader(
  request: Uint8Array,
  shot: Shot,
  preview: Uint8Array,
  rawType: number,
  thumbnail: Uint8Array,
) {
  const { width, height, lens } = shot;
  const view = new DataView(request.buffer);
  const values = [
    width,
    height,
    rawType,
    preview.length,
    shot.shutter.num,
    shot.shutter.den,
    shot.iso,
    Math.round(shot.evComp * 6),
    lens?.apertureX100 ?? 0,
    lens?.focalMm ?? 0,
    lens ? Math.round(lens.focalMm * (shot.apsC ? 1.5 : 1)) : 0,
  ];
  values.forEach((value, i) => view.setUint32(i * 4, value, true));
  const encoder = new TextEncoder();
  encoder.encodeInto(shot.timestamp.replaceAll('-', ':'), request.subarray(44, 63));
  if (lens) encoder.encodeInto(lens.name, request.subarray(64, 131));
  view.setUint32(156, thumbnail.length, true);
  request.set(preview, 160);
  request.set(thumbnail, 160 + preview.length);
}

export function imageExposure(shot: Shot, thumbnail: Uint8Array) {
  const request = new Uint8Array(160 + thumbnail.length);
  exposureHeader(request, shot, new Uint8Array(), 0, thumbnail);
  return request;
}

// Guest exposure ABI (shim/arw.c), then JPEG preview, thumbnail and GRBG.
// The host never sends a TIFF template or a compressed RAW stream.
export function rawExposure(
  shot: Shot,
  preview: Uint8Array,
  rawType: number,
  readRows: (y: number, rows: number) => Uint8ClampedArray,
  thumbnail: Uint8Array,
) {
  const { width, height } = shot;
  if (
    ![width, height].every((n) => Number.isInteger(n) && n > 0 && n % 2 === 0) ||
    width > 7008 ||
    height > 4672 ||
    (rawType === 5 && width % 32)
  )
    throw new Error('Invalid sensor dimensions');
  if (![0, 2, 3, 4, 5].includes(rawType)) throw new Error('Unknown RAW type');
  if (preview.length < 4 || preview.length > 2 * 1024 * 1024 || preview[0] !== 255 || preview[1] !== 216)
    throw new Error('Invalid ARW preview');
  if (thumbnail.length < 4 || thumbnail.length > 65536 || thumbnail[0] !== 255 || thumbnail[1] !== 216)
    throw new Error('Invalid ARW thumbnail');
  const pixels = 160 + preview.length + thumbnail.length;
  const request = new Uint8Array(pixels + width * height * 2);
  exposureHeader(request, shot, preview, rawType, thumbnail);
  const view = new DataView(request.buffer);
  let at = pixels;
  for (let y = 0; y < height; y += 64) {
    const rows = Math.min(64, height - y);
    const rgba = readRows(y, rows);
    if (rgba.length !== width * rows * 4) throw new Error('Sensor frame size mismatch');
    for (let row = 0; row < rows; row++) {
      for (let i = row * width * 4, end = i + width * 4; i < end; i += 8) {
        view.setUint16(at, linear[rgba[i + (row & 1) + 1]], true);
        view.setUint16(at + 2, linear[rgba[i + (row & 1) + 4]], true);
        at += 4;
      }
    }
  }
  return request;
}

// Only our virtual ARW layout is accepted. Strip data never enters the
// browser JPEG decoder or the thumbnail cache.
export function arwPreview(bytes: Uint8Array) {
  if (bytes.length < 2048) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (view.getUint32(0, true) !== 0x2a4949 || view.getUint32(4, true) !== 8) return;
  const count = view.getUint16(8, true);
  if (14 + count * 12 > 2048) return;
  let start = 0,
    length = 0;
  for (let i = 0; i < count; i++) {
    const at = 10 + i * 12;
    if (view.getUint16(at + 2, true) !== 4 || view.getUint32(at + 4, true) !== 1) continue;
    const tag = view.getUint16(at, true);
    if (tag === 513) start = view.getUint32(at + 8, true);
    if (tag === 514) length = view.getUint32(at + 8, true);
  }
  if (
    start >= 2048 &&
    start <= 4 * 1024 * 1024 &&
    length >= 4 &&
    length <= 2 * 1024 * 1024 &&
    start + length <= bytes.length
  )
    return bytes.subarray(start, start + length);
}
