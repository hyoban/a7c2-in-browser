// Relative distances in the virtual studio, from the tabletop to infinity.
// Reuse the same ridge as the color pass so the dots follow the landscape.
export const ridge = [
  [0, 0.72],
  [0.16, 0.54],
  [0.34, 0.63],
  [0.56, 0.46],
  [0.78, 0.61],
  [1, 0.52],
] as const;

export function studioDepth(x: number, y: number) {
  if (Math.hypot((x - 0.5) * 1.5, y - 0.52) <= 0.13) return 50;
  if (y >= 0.74) return 32 - (y - 0.74) * 100;
  for (let i = 1; i < ridge.length; i++) {
    const [x1, y1] = ridge[i];
    if (x > x1) continue;
    const [x0, y0] = ridge[i - 1];
    return y >= y0 + ((y1 - y0) * (x - x0)) / (x1 - x0) ? 80 : 100;
  }
  return 100;
}

export function focusFrame(area: number, size: number, x: number, y: number) {
  // Wide, Zone, Center Fix, Spot (S/M/L), Expand Spot
  const width = [0.14, 0.32, 0.12, [0.048, 0.08, 0.12][size] ?? 0.08, 0.16][area] ?? 0.14;
  return { x: area === 2 ? 0.5 : x, y: area === 2 ? 0.5 : y, width };
}

export function focusMapLayer(
  w: number,
  h: number,
  plane: number,
  aperture: number,
  crop: { width: number; height: number },
) {
  const layer = document.createElement('canvas');
  layer.width = w;
  layer.height = h;
  const ctx = layer.getContext('2d')!;
  const tolerance = Math.max(4, aperture / 65);
  for (let y = 2; y < h; y += 5) {
    for (let x = y % 2 ? 4 : 2; x < w; x += 5) {
      const delta = studioDepth(0.5 + (x / w - 0.5) * crop.width, 0.5 + (y / h - 0.5) * crop.height) - plane;
      const distance = Math.abs(delta) - tolerance;
      if (distance <= 0) continue;
      ctx.fillStyle =
        delta < 0 ? (distance > 28 ? '#ff4630' : '#ffac40') : distance > 28 ? '#5486ff' : '#36ddff';
      ctx.globalAlpha = Math.min(0.88, 0.3 + distance / 60);
      ctx.fillRect(x, y, 2, 2);
    }
  }
  return layer;
}

// 2.01 renders this outlined cancel-touch-focus button on the live OSD.
// Do not infer focus from a tap alone (the panel can be disabled or in a menu).
export function touchFocusVisible(rgba: Uint8ClampedArray) {
  for (const y of [40, 75]) {
    let bright = 0;
    for (let x = 452; x < 508; x++) {
      const i = (640 * y + x) * 4;
      if (rgba[i] > 110 && rgba[i + 1] > 110 && rgba[i + 2] > 110 && rgba[i + 3]) bright++;
    }
    if (bright < 48) return false;
  }
  return true;
}

// Estimate whether a small image patch contains usable contrast. This is
// a virtual sensor result, independent of key acknowledgement.
export function focusContrast(pixels: Uint8ClampedArray) {
  let low = 255,
    high = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const luma = (pixels[i] + pixels[i + 1] * 2 + pixels[i + 2]) / 4;
    low = Math.min(low, luma);
    high = Math.max(high, luma);
  }
  return high - low >= 18;
}
