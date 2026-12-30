import * as THREE from 'three';

// Coordinates are in a 32 × 32 print cell. Use paths for tiny pictograms
// so their strokes don't depend on the browser's installed symbol fonts.
const symbols = {
  play: ['M3 6H29V26H3Z', 'M12 10L22 16L12 22Z'],
  bin: ['M4 8H28 M12 8V4H20V8 M7 11L9 28H23L25 11 M13 13L14 24 M19 13L18 24'],
  magnify: ['M23 13A10 10 0 1 1 3 13A10 10 0 1 1 23 13 M13 7V19 M7 13H19 M20 20L29 29'],
  send: ['M13 10V3H27V29H13V24', 'M2 17L12 8V13H15Q22 13 23 23Q19 18 12 20V25Z'],
  timer: ['M22 5A12 12 0 1 1 9 6 M12 2L18 16 M18 16A2 2 0 1 1 14 16A2 2 0 1 1 18 16'],
  frames: ['M3 5H24V21H3Z M7 25H28V9 M11 29H31V13'],
  index: ['', 'M2 4H30V28H2Z M6 8V14H14V8Z M18 8V14H26V8Z M6 18V24H14V18Z M18 18V24H26V18Z'],
};

type SymbolName = keyof typeof symbols;
export function rearPrint(key: 'play' | 'bin' | 'housing') {
  const canvas = document.createElement('canvas');
  const housing = key === 'housing';
  canvas.width = housing ? 768 : 128;
  canvas.height = housing ? 1216 : 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = ctx.strokeStyle = 'white';
  ctx.lineWidth = 3;
  ctx.lineJoin = ctx.lineCap = 'round';
  const stamp = (name: SymbolName, x: number, y: number, size: number) => {
    const [lines, fill] = symbols[name];
    ctx.save();
    ctx.translate(x - size / 2, y - size / 2);
    ctx.scale(size / 32, size / 32);
    if (lines) ctx.stroke(new Path2D(lines));
    if (fill) ctx.fill(new Path2D(fill), 'evenodd');
    ctx.restore();
  };
  if (housing) {
    // Origin at the wheel centre, 256 pixels per model unit.
    ctx.translate(384, 832);
    ctx.scale(256, 256);
    stamp('magnify', -1.356, -3.018, 0.263);
    stamp('send', -1.32, -2.06, 0.31);
    stamp('timer', -1.265, -0.19, 0.33);
    stamp('frames', -1.265, 0.22, 0.31);
    stamp('index', 0, 1.26, 0.32);
    ctx.font = '600 58px Arial';
    ctx.scale(1 / 256, 1 / 256);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('DISP', 0, -321);
    ctx.fillText('ISO', 333, 0);
    ctx.fillText('C2', 267, 288);
  } else stamp(key, 64, 64, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
}
