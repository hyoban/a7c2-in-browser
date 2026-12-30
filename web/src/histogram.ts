import type { CapturedPhoto } from './viewfinder';

export function playbackHistogram(pixels: Uint8ClampedArray) {
  const channels = Array.from({ length: 4 }, () => new Uint32Array(128));
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i],
      g = pixels[i + 1],
      b = pixels[i + 2];
    channels[0][(77 * r + 150 * g + 29 * b) >> 9]++;
    channels[1][r >> 1]++;
    channels[2][g >> 1]++;
    channels[3][b >> 1]++;
  }
  return channels;
}

// The camera draws the OSD. Supply the missing image processor plane once
// per decoded JPEG, aligned to the four 128-bin plots on screen 0x28.
const planes = new WeakMap<HTMLImageElement, HTMLCanvasElement>();
export function histogramPlane(image: HTMLImageElement, photo: CapturedPhoto) {
  const cached = planes.get(image);
  if (cached) return cached;
  const plane = document.createElement('canvas');
  plane.width = 640;
  plane.height = 480;
  const ctx = plane.getContext('2d')!;
  const scale = Math.min(400 / image.naturalWidth, 210 / image.naturalHeight);
  const w = Math.round(image.naturalWidth * scale);
  const h = Math.round(image.naturalHeight * scale);
  const x = Math.round(275 - w / 2),
    y = Math.round(150 - h / 2);
  ctx.drawImage(image, x, y, w, h);
  const channels = playbackHistogram(ctx.getImageData(x, y, w, h).data);
  channels.forEach((bins, i) => {
    const top = 96 + i * 100;
    ctx.fillStyle = ['white', '#ff6060', '#50e080', '#599aff'][i];
    const peak = Math.max(1, ...bins);
    bins.forEach((n, bin) => ctx.fillRect(497 + bin, top + 68, 1, -Math.ceil((68 * n) / peak)));
  });
  ctx.fillStyle = '#fff';
  ctx.font = '20px sans-serif';
  [
    photo.shutter + '     ' + photo.aperture + '     ' + photo.iso,
    photo.lens,
    image.naturalWidth + ' × ' + image.naturalHeight,
    photo.timestamp,
  ].forEach((line, i) => ctx.fillText(line, 26, 298 + i * 50, 440));
  planes.set(image, plane);
  return plane;
}
