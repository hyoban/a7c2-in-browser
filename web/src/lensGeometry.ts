import * as THREE from 'three';
import { LENS_SPECS, type LensId } from './cameraTelemetry';

// Axial stations measured from the flange in 10 mm units. The overall
// dimensions are from Sony. Intermediate transitions follow the product views.
type Station = [z: number, radius: number];
interface Housing {
  profile: Station[];
  bands: [start: number, end: number, radius: number][];
  controls: Station;
  aperture: Station;
  glass: number;
  inscription: string;
  filter: string;
  zoom?: {
    scale: Station;
    marks: number[];
    travel: number;
    tube: Station[];
  };
}

export const HOUSINGS: Record<LensId, Housing> = {
  fe2070g: {
    profile: [
      [0.22, 3.02],
      [1.08, 3.02],
      [1.54, 3.47],
      [2.56, 3.47],
      [2.65, 3.72],
      [3.08, 3.72],
      [3.13, 3.61],
      [5.03, 3.61],
      [5.11, 3.68],
      [6.61, 3.68],
      [6.72, 3.76],
      [8.85, 3.76],
      [8.89, 3.72],
      [8.89, 3.51],
      [6.12, 3.51],
      [6.08, 1.4],
    ],
    bands: [
      [2.17, 2.61, 3.58],
      [3.1, 5.02, 3.82],
      [6.75, 8.81, 3.89],
    ],
    controls: [5.86, 3.68],
    aperture: [1.92, 3.49],
    glass: 3.08,
    inscription: 'FE 4/20-70 G',
    filter: 'Ø72',
    zoom: {
      scale: [2.88, 3.745],
      marks: [20, 24, 28, 35, 50, 70],
      travel: 2.18,
      tube: [
        [6.18, 3.48],
        [8.91, 3.48],
        [8.94, 3.75],
        [9.11, 3.91],
      ],
    },
  },
  fe40g: {
    profile: [
      [0.11, 2.96],
      [0.17, 3.04],
      [1.02, 3.04],
      [1.23, 3.17],
      [2.25, 3.17],
      [2.27, 3.125],
      [2.305, 3.17],
      [2.82, 3.17],
      [2.88, 3.28],
      [3.135, 3.28],
      [3.19, 3.14],
      [3.36, 3.14],
      [3.405, 3.21],
      [4.21, 3.21],
      [4.26, 3.1],
    ],
    bands: [
      [2.84, 3.16, 3.4],
      [3.39, 4.23, 3.32],
    ],
    controls: [1.73, 3.17],
    aperture: [2.56, 3.185],
    glass: 0.97,
    inscription: 'FE 2.5/40 G',
    filter: '0.28m/0.92ft',
  },
  fe50gm: {
    profile: [
      [0.28, 3.02],
      [1.01, 3.02],
      [1.68, 3.74],
      [2.83, 3.74],
      [3.01, 3.86],
      [5.28, 3.86],
      [5.43, 3.92],
      [8.46, 3.92],
      [8.6, 3.81],
      [9.04, 3.81],
    ],
    bands: [
      [2.4, 2.92, 3.85],
      [5.55, 8.4, 4.03],
    ],
    controls: [4.32, 3.86],
    aperture: [2.155, 3.76],
    glass: 2.64,
    inscription: 'FE 1.4/50 GM',
    filter: 'Ø67',
  },
  fe2470gm2: {
    profile: [
      [0.24, 3.02],
      [1.26, 3.02],
      [1.81, 3.66],
      [2.935, 3.66],
      [3.01, 3.94],
      [3.52, 3.94],
      [3.58, 3.81],
      [5.98, 3.81],
      [6.11, 3.88],
      [7.92, 3.88],
      [8.02, 3.96],
      [10.78, 3.96],
      [10.82, 3.9],
      [10.82, 3.78],
      [7.32, 3.78],
      [7.28, 1.4],
    ],
    zoom: {
      scale: [3.323, 3.961],
      marks: [24, 35, 50, 70],
      travel: 2.65,
      tube: [
        [7.38, 3.75],
        [10.825, 3.75],
        [10.84, 3.96],
        [10.9, 4.08],
        [11.06, 4.31],
      ],
    },
    bands: [
      [2.54, 2.99, 3.76],
      [3.54, 5.93, 3.96],
      [8.06, 10.78, 4.1],
    ],
    controls: [7.03, 3.88],
    aperture: [2.285, 3.68],
    glass: 3.57,
    inscription: 'FE 2.8/24-70 GM II',
    filter: 'Ø82',
  },
};

export function revolved(stations: Station[], segments = 96, arc = Math.PI * 2) {
  const points = stations.map(([z, radius]) => new THREE.Vector2(radius, z));
  return new THREE.LatheGeometry(points, segments, 0, arc).rotateX(Math.PI / 2);
}

export function outerBarrel(id: LensId) {
  const spec = LENS_SPECS[id];
  const length = spec.barrelLengthMm / 10;
  const rim = spec.barrelDiameterMm / 20 - 0.09;
  const { profile, glass } = HOUSINGS[id];
  if (HOUSINGS[id].zoom) {
    return revolved([[0, 2.83], [0.06, 2.89], ...profile, [0.19, 1.4], [0.19, 2.83], [0, 2.83]]);
  }
  return revolved([
    [0, 2.83],
    [0.06, 2.89],
    ...profile,
    [length - 0.24, rim],
    [length - 0.045, rim],
    [length, rim - 0.05],
    [length, rim - 0.18],
    [length - 0.045, rim - 0.23],
    [length - 0.16, rim - 0.23],
    [length - 0.18, glass],
    [length - 1.1, glass],
    [length - 1.16, 1.4],
    [0.19, 1.4],
    [0.19, 2.83],
    [0, 2.83],
  ]);
}

// The opening is a rounded polygon. Sweep each edge outwards along a curved
// blade seam, updating the shared buffers in place as the iris stops down.
export function makeIris(count: number, radius: number) {
  const slices = 8,
    rows = 6;
  const positions = new THREE.BufferAttribute(new Float32Array(count * (slices + 1) * (rows + 1) * 3), 3);
  const faces = new THREE.BufferGeometry();
  const lines = new THREE.BufferGeometry();
  const triangles: number[] = [],
    edges: number[] = [];
  for (let i = 0; i < positions.count; i++) {
    const col = i % (slices + 1),
      row = Math.floor(i / (slices + 1)) % (rows + 1);
    if (row && !col) edges.push(i - slices - 1, i);
    if (!row && col) edges.push(i - 1, i);
    if (row && col) {
      const j = i - slices - 1;
      triangles.push(j - 1, i - 1, i, j - 1, i, j);
    }
  }
  faces.setAttribute('position', positions);
  faces.setIndex(triangles);
  lines.setAttribute('position', positions);
  lines.setIndex(edges);
  const pitch = (2 * Math.PI) / count;
  const update = (ratio: number) => {
    let index = 0;
    for (let blade = 0; blade < count; blade++) {
      for (let row = 0; row <= rows; row++) {
        const t = row / rows;
        for (let col = 0; col <= slices; col++) {
          const u = col / slices;
          // Tuck each trailing edge under the next leaf, including the wraparound.
          const overlap = 0.42 * t * (2 - t);
          const angle = (blade + u * (1 + overlap)) * pitch + (0.72 - ratio * 0.49) * (2 * t - t * t);
          const flat = Math.cos(pitch / 2) / Math.cos((u - 0.5) * pitch);
          const inner = ratio * 0.91 * THREE.MathUtils.lerp(flat, 1, ratio * 0.8);
          const r = radius * THREE.MathUtils.lerp(inner, 1.015, t);
          positions.setXYZ(index++, r * Math.cos(angle), r * Math.sin(angle), -0.018 * t * u);
        }
      }
    }
    positions.needsUpdate = true;
    faces.computeVertexNormals();
  };
  update(1);
  return { faces, lines, update };
}

// A short inward taper on the pancake prime and scalloped bayonet hoods
// on the larger lenses. These profiles are illustrative, in centimetres.
export function hoodShell(id: LensId) {
  const r = LENS_SPECS[id].barrelDiameterMm / 20 + 0.06;
  if (id === 'fe40g')
    return revolved([
      [-0.25, r],
      [0.15, r],
      [0.88, 2.56],
      [0.92, 2.5],
      [0.92, 2.32],
      [0.81, 2.32],
      [0.05, r - 0.11],
      [-0.25, r - 0.11],
      [-0.25, r],
    ]);
  if (id === 'fe2070g') {
    // ALC-SH174. The shallow diagonal cutouts clear the corners at 20 mm.
    // Vary the flare with depth so the short petals don't bulge outwards.
    const shell = revolved(
      [
        [-0.32, r + 0.09],
        [-0.26, r + 0.15],
        [0.32, r + 0.15],
        [0.4, r + 0.18],
        [0.96, r + 0.18],
        [1, r + 0.14],
        [1, r + 0.04],
        [0.96, r],
        [0.4, r],
        [-0.32, r],
        [-0.32, r + 0.09],
      ],
      144,
    );
    const p = shell.attributes.position;
    for (let i = 0; i < p.count; i++) {
      if (p.getZ(i) < 0.9) continue;
      const x = p.getX(i),
        y = p.getY(i);
      const angle = Math.atan2(y, x);
      const petal = Math.cos(2 * angle);
      const depth = 0.88 + petal ** 2 * (petal > 0 ? 0.72 : 1.8);
      const flare = 1 + ((depth - 0.4) * 0.36) / Math.hypot(x, y);
      p.setXYZ(i, x * flare, y * flare, depth + p.getZ(i) - 1);
    }
    shell.computeVertexNormals();
    return shell;
  }
  const wide = !!HOUSINGS[id].zoom;
  const lip = r + (wide ? 0.85 : 0.49);
  const geo = revolved(
    [
      [-0.22, r],
      [0.42, r],
      [1, lip],
      [1, lip - 0.12],
      [0.42, r - 0.12],
      [-0.22, r - 0.12],
      [-0.22, r],
    ],
    144,
  );
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    if (p.getZ(i) < 0.9) continue;
    const a = Math.atan2(p.getY(i), p.getX(i));
    const petals = Math.pow(Math.abs(Math.cos(2 * a)), 1.6);
    p.setZ(i, (wide ? 1.45 : 2.55) + petals * (0.68 + Math.sin(a) ** 2 * 0.94));
  }
  geo.computeVertexNormals();
  return geo;
}

// Illustrative travel of the internal extension tube, not a measured cam curve.
export function zoomExtension(id: LensId, focalMm: number) {
  const { zoom } = HOUSINGS[id];
  if (!zoom) return 0;
  const { focalMinMm, focalMaxMm } = LENS_SPECS[id];
  const t = THREE.MathUtils.clamp((focalMm - focalMinMm) / (focalMaxMm - focalMinMm), 0, 1);
  return zoom.travel * t;
}

// Rear to front. Sony publishes group/element counts. The signed surface
// sags, doublet locations and travel here are illustrative, not prescriptions.
type GlassGroup = [radius: number, back: number, front: number, joint?: number];
export const OPTICAL_GROUPS: Record<LensId, GlassGroup[]> = {
  fe2070g: [
    [1.5, -0.19, -0.09],
    [1.37, 0.13, 0.04],
    [1.29, -0.18, 0.1, -0.04],
    [1.18, -0.06, -0.18],
    [1.35, -0.07, 0.24],
    [1.47, 0.09, 0.04, 0.15],
    [1.64, -0.14, 0.14],
    [1.79, 0.11, 0.25],
    [1.91, 0.22, 0.05, 0.13],
    [2.04, -0.15, 0.17],
    [2.33, 0.26, 0.09],
    [2.71, -0.13, 0.23],
    [3.08, 0.31, 0.48],
  ],
  fe40g: [
    [1.34, -0.12, -0.06],
    [1.21, 0.14, 0.04],
    [1.15, -0.18, 0.12],
    [0.94, -0.09, -0.16],
    [0.82, 0.07, 0.19],
    [0.93, 0.13, 0.05],
    [1.07, -0.13, 0.11],
    [1.02, -0.06, -0.2],
    [0.97, 0.14, 0.27],
  ],
  fe50gm: [
    [1.61, -0.21, -0.1],
    [1.56, 0.17, 0.05],
    [1.68, -0.15, 0.23, 0.09],
    [1.76, 0.06, 0.27],
    [1.82, 0.18, -0.01, 0.04],
    [1.98, -0.21, 0.04],
    [2.1, 0.13, 0.29],
    [2.24, 0.25, 0.08, 0.16],
    [2.34, -0.18, 0.13],
    [2.47, 0.29, 0.21],
    [2.64, 0.17, 0.41],
  ],
  fe2470gm2: [
    [1.55, -0.2, -0.11],
    [1.42, 0.16, 0.05],
    [1.36, -0.21, 0.11, -0.05],
    [1.24, -0.07, -0.21],
    [1.45, -0.08, 0.25],
    [1.6, 0.1, 0.04, 0.16],
    [1.81, -0.16, 0.15],
    [1.88, 0.12, 0.28],
    [2.03, 0.23, 0.06, 0.14],
    [2.16, -0.16, 0.18],
    [2.21, 0.02, 0.25, 0.18],
    [2.42, 0.28, 0.1],
    [2.78, -0.14, 0.24],
    [3.12, 0.33, 0.16, 0.24],
    [3.57, 0.35, 0.56],
  ],
};

export function glassElement(radius: number, back: number, front: number) {
  const rear: Station[] = [],
    forward: Station[] = [];
  for (let i = 0; i <= 12; i++) {
    const r = i / 12;
    const height = (sag: number) =>
      (2 * radius * sag * (1 - r * r)) /
      (radius -
        (sag * sag) / radius +
        Math.sqrt((radius + (sag * sag) / radius) ** 2 - 4 * sag * sag * r * r));
    rear.push([height(back), radius * r]);
    forward.unshift([0.26 + height(front), radius * r]);
  }
  // Lathe winding follows the outer wall from back to front.
  const profile = [...rear, ...forward];
  const contour = profile.map(([z, r]) => new THREE.Vector2(z, r));
  contour.push(
    ...profile
      .slice(1, -1)
      .reverse()
      .map(([z, r]) => new THREE.Vector2(z, -r)),
  );
  const section = new THREE.ShapeGeometry(new THREE.Shape(contour)).rotateY(-Math.PI / 2);
  return { shell: revolved(profile, 40, Math.PI), section };
}

// One indexed shell for all the ribs. The narrow valleys and chamfered
// ends catch the studio lights even when the ring is seen edge-on.
export function ribbedBand(start: number, end: number, radius: number, ribs: number, depth: number) {
  const positions: number[] = [],
    indices: number[] = [],
    uv: number[] = [];
  const sections = [
    [start, radius - 0.245, 0],
    [start + 0.018, radius - depth, 0],
    [start + 0.041, radius, depth],
    [end - 0.041, radius, depth],
    [end - 0.018, radius - depth, 0],
    [end, radius - 0.245, 0],
  ];
  const n = ribs * 4;
  for (const [row, [z, outer, cut]] of sections.entries()) {
    for (let i = 0; i <= n; i++) {
      const u = (Math.floor(i / 4) + [0, 0.26, 0.39, 0.87][i % 4]) / ribs;
      const a = u * 2 * Math.PI;
      const r = outer - (i % 4 < 2 ? cut : 0);
      positions.push(r * Math.cos(a), r * Math.sin(a), z);
      uv.push(u, (z - start) / (end - start));
      if (row && i) {
        const d = row * (n + 1) + i,
          b = d - n - 1;
        indices.push(b - 1, b, d, b - 1, d, d - 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// The scale turns under a fixed index on top of the barrel. A full stop
// changes the f-number by sqrt(2). The zoom cam follows axial travel.
export const apertureAngle = (ratio: number) => Math.log2(1 / ratio) * 0.51;
export const autoIrisAngle = (spec: (typeof LENS_SPECS)[LensId]) =>
  apertureAngle(spec.apertureMinX100 / spec.apertureMaxX100) + 0.255;
export const zoomAngle = (extension: number) => extension * 0.56;

export function barrelScale(id: LensId, zoom: boolean) {
  const spec = LENS_SPECS[id];
  const smallest = spec.apertureMinX100 / 100;
  const cam = zoom && HOUSINGS[id].zoom;
  const stops = cam
    ? cam.marks
    : [smallest, 2, 2.8, 4, 5.6, 8, 11, 16, 22].filter(
        (v, i) => !i || (v > smallest * 1.14 && v <= spec.apertureMaxX100 / 100),
      );
  const angle = (v: number) => (zoom ? zoomAngle(zoomExtension(id, v)) : apertureAngle(smallest / v));
  const last = angle(stops[stops.length - 1]);
  const arc = last + (zoom ? 0.46 : 0.73);
  const canvas = document.createElement('canvas');
  canvas.width = 1536;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '500 54px Arial';
  const pixel = (a: number) => canvas.width * (1 - (a + 0.23) / arc);
  const mark = (a: number, label: string) => {
    const x = pixel(a);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - 3, 69, 6, 27);
    if (label === 'A') ctx.fillStyle = '#ef5143';
    ctx.fillText(label, x, 35);
  };
  for (const [i, v] of stops.entries()) {
    mark(angle(v), String(v));
    if (!zoom && i) {
      const prev = angle(stops[i - 1]);
      for (const t of i === 1 && smallest === 2.5 ? [0.25, 0.5, 0.75] : [1 / 3, 2 / 3])
        ctx.fillRect(pixel(THREE.MathUtils.lerp(prev, angle(v), t)) - 2, 83, 4, 13);
    }
  }
  if (!zoom) mark(autoIrisAngle(spec), 'A');
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const [z, r] = cam ? cam.scale : HOUSINGS[id].aperture;
  // CylinderGeometry starts at -Y after rotation, with U increasing CCW.
  const geometry = new THREE.CylinderGeometry(
    r,
    r,
    zoom ? 0.365 : 0.44,
    80,
    1,
    true,
    Math.PI + 0.23 - arc,
    arc,
  )
    .rotateX(Math.PI / 2)
    .translate(0, 0, z);
  return { geometry, map, z, r };
}
