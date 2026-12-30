// Firmware 2.01 screen 0x54 paints an orange tick inside the grey box.
export function checkedOnScreen(pixels: Uint8ClampedArray) {
  let count = 0;
  for (let y = 204; y < 237; y++) {
    for (let x = 20; x < 51; x++) {
      const i = (640 * y + x) * 4;
      if (pixels[i] > 120 && pixels[i] > pixels[i + 1] * 1.6 && pixels[i + 2] < 60) count++;
    }
  }
  return count > 30;
}

// Translate taps relative to the firmware's orange focus frame. Sony can
// insert date rows, so there is no fixed mapping from tile to file number.
export function indexFocus(pixels: Uint8ClampedArray, calendar = false) {
  const orange = (x: number, y: number) => {
    const i = (640 * y + x) * 4;
    // Exclude the Sunday heading and yellow/green photos.
    return pixels[i] >= 170 && pixels[i + 1] <= 110 && pixels[i + 2] < 17;
  };
  const layouts = calendar
    ? [[98, 70, 7, 68, 56]]
    : [
        [87, 165, 3, 168, 128],
        [45, 98, 6, 100, 78],
      ];
  for (const [start, step, columns, width, height] of layouts) {
    for (let col = 0; col < columns; col++) {
      const left = start + step * col;
      for (let top = calendar ? 80 : 35; top + height <= 428; top += calendar ? 58 : 1) {
        if (
          !orange(left + 8, top) ||
          !orange(left + width - 12, top) ||
          !orange(left + 8, top + height - 2) ||
          !orange(left + width - 12, top + height - 2)
        )
          continue;
        return { left, top, width, height };
      }
    }
  }
  // The month/date strip glows orange while it owns the cursor.
  const bar = calendar ? 55 : 6;
  for (let row = 54; row < 424; row++) {
    const i = (640 * row + bar) * 4;
    if (pixels[i] < 150 || pixels[i + 1] > 95 || pixels[i + 2] > 50) continue;
    return { left: 0, top: 0, width: 0, height: 0 };
  }
}

export function indexTouch(
  pixels: Uint8ClampedArray,
  nx: number,
  ny: number,
  calendar = false,
  focus = indexFocus(pixels, calendar),
) {
  const x = nx * 640,
    y = ny * 480;
  if (calendar && (x < 52 || x >= 588 || y < 50 || y >= 426)) return;
  if (!calendar && ny >= 0.91) return nx > 0.7 ? 'MENU' : undefined;
  if (!focus) return;
  const { left, top, width, height } = focus;
  const onStrip = x < (calendar ? 96 : 46);
  if (!width) {
    if (!onStrip) return 'RIGHT';
    if (y < 135) return 'UP';
    if (y > 345) return 'DOWN';
    return 'ENTER';
  }
  if (onStrip) return 'LEFT';
  if (calendar && y < 80) return;
  if (y < top) return 'UP';
  if (y >= top + height) return 'DOWN';
  if (x < left) return 'LEFT';
  if (x >= left + width) return 'RIGHT';
  return 'ENTER';
}

// Hardware JPEG decode output for one firmware thumbnail. The guest owns
// the cache entries, layout, labels, navigation and final composition.
export function thumbnailPixels(image: HTMLImageElement) {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 120;
  const ctx = canvas.getContext('2d')!;
  const scale = Math.min(160 / image.naturalWidth, 120 / image.naturalHeight);
  const w = image.naturalWidth * scale,
    h = image.naturalHeight * scale;
  ctx.drawImage(image, (160 - w) / 2, (120 - h) / 2, w, h);
  return packThumbnail(ctx.getImageData(0, 0, 160, 120).data);
}

export function packThumbnail(rgba: Uint8ClampedArray) {
  const pixels = new Uint8Array(rgba.length / 2);
  for (let i = 0; i < rgba.length; i += 4) {
    pixels[i / 2] = (rgba[i + 2] & 240) | 15;
    pixels[i / 2 + 1] = (rgba[i] & 240) | (rgba[i + 1] >> 4);
  }
  return pixels;
}
