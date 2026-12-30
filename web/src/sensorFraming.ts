// All image sources first cover a 3:2 full-frame sensor at the widest
// supported focal length. A narrower aspect crops, never expands, that field.
export function sensorCrop(width: number, height: number, focalMm: number, apsC = false) {
  const zoom = Math.max(1, focalMm / 20) * (apsC ? 1.5 : 1);
  const aspect = width / height;
  return {
    width: Math.min(1, aspect / 1.5) / zoom,
    height: Math.min(1, 1.5 / aspect) / zoom,
  };
}

export function sourceRect(width: number, height: number, crop: ReturnType<typeof sensorCrop>) {
  const fullWidth = Math.min(width, height * 1.5);
  const w = fullWidth * crop.width;
  const h = (fullWidth / 1.5) * crop.height;
  return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}

export function lcdFrame(width: number, height: number) {
  const scale = Math.min(640 / width, 480 / height);
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  return { x: Math.floor((640 - w) / 2), y: Math.floor((480 - h) / 2), w, h };
}

// Firmware contacts stay in native LCD coordinates. Only the virtual sensor
// uses image-relative coordinates for focusing and playback magnification.
export function imagePoint(frame: ReturnType<typeof lcdFrame>, nx: number, ny: number) {
  const x = (nx * 640 - frame.x) / frame.w;
  const y = (ny * 480 - frame.y) / frame.h;
  if (x >= 0 && x <= 1 && y >= 0 && y <= 1) return { afX: x, afY: y };
}
