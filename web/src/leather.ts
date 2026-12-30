import * as THREE from 'three';

// Generate both finishes from the same periodic cell boundaries. The distance
// to the second closest grain determines the width and depth of the creases.
export function leatherTextures() {
  const size = 512;
  const cells = 36;
  const rows = cells + 12;
  const angle = (2 * Math.PI) / size;
  let seed = 1337;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // Keep neighbouring centres apart to avoid solid ink spots at near-coincident sites.
  const jitter = () => 0.1 + random() * 0.8;
  const sites = Array.from({ length: cells * rows }, () => [jitter(), jitter(), random()]);
  const ink = new Uint8Array(size * size * 4);
  const height = new Uint8Array(ink.length);
  for (let y = 0; y < size; y++) {
    const drift = 0.12 * Math.sin(y * angle * 27);
    for (let x = 0; x < size; x++) {
      const u = (x * cells) / size + drift + 0.042 * Math.sin((x * 63 + y * 81) * angle);
      const v =
        (y * rows) / size + 0.42 * Math.cos(x * angle * 5) + 0.08 * Math.cos((x * 47 - y * 23) * angle);
      const col = Math.floor(u),
        row = Math.floor(v);
      let nearest = Infinity,
        second = Infinity,
        tone = 0;
      for (let j = row - 1; j <= row + 1; j++) {
        for (let i = col - 1; i <= col + 1; i++) {
          const site = sites[((j + rows) % rows) * cells + ((i + cells) % cells)];
          const d = (u - i - site[0]) ** 2 + (v - j - site[1]) ** 2;
          if (d < nearest) {
            second = nearest;
            nearest = d;
            tone = site[2];
          } else second = Math.min(second, d);
        }
      }
      const gap = Math.sqrt(second) - Math.sqrt(nearest);
      const relief = 1 - Math.exp(-gap * 5);
      const line = 250 - Math.max(0, 1 - gap * 10) * (95 + tone * 108);
      const bump = 108 + relief * (75 + tone * 44) + random() * 27;
      const k = (y * size + x) * 4;
      ink[k] = ink[k + 1] = ink[k + 2] = line;
      height[k] = height[k + 1] = height[k + 2] = bump;
      ink[k + 3] = height[k + 3] = 255;
    }
  }
  const texture = (data: Uint8Array) => {
    const map = new THREE.DataTexture(data, size, size);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(0.32, 0.32);
    map.generateMipmaps = true;
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.anisotropy = 4;
    map.needsUpdate = true;
    return map;
  };
  const paper = texture(ink);
  paper.colorSpace = THREE.SRGBColorSpace;
  return { paper, bump: texture(height) };
}
