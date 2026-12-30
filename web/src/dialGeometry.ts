import * as THREE from 'three';

// A single indexed mesh per wheel. The roots and crests taper into chamfered
// shoulders, so the silhouette remains serrated at grazing angles.
export function flutedWheel(radius: number, height: number, teeth: number) {
  const depth = Math.min(0.032, radius * 0.055);
  const half = height / 2;
  const segments = 4 * teeth;
  const points: number[] = [],
    indices: number[] = [],
    uv: number[] = [];
  const profile = [
    [-half, radius - 1.4 * depth, 0],
    [-half + depth, radius, 1],
    [half - depth, radius, 1],
    [half, radius - 1.4 * depth, 0],
  ];
  for (const [row, [y, outer, cut]] of profile.entries()) {
    for (let i = 0; i <= segments; i++) {
      const angle = (2 * Math.PI * i) / segments;
      const r = outer - (i % 4 < 2 ? cut * depth : 0);
      points.push(r * Math.sin(angle), y, r * Math.cos(angle));
      uv.push(i / segments, 0.5 + y / height);
      if (row && i) {
        const d = points.length / 3 - 1;
        const b = d - segments - 1;
        indices.push(b - 1, b, d, b - 1, d, d - 1);
      }
    }
  }
  for (let i = 1; i < segments - 1; i++) {
    const top = 3 * (segments + 1);
    indices.push(0, i + 1, i, top, top + i, top + i + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Cross-cut metal. Four flat facets per raised diamond, with alternating
// rows shifted half a tooth. The complete rim is a single indexed draw.
export function diamondRim(radius: number, height: number, teeth: number, rows: number) {
  const points: number[] = [],
    indices: number[] = [],
    uv: number[] = [];
  const half = height / 2,
    shoulder = 0.023;
  const steps = teeth * 2;
  for (let j = -1; j <= rows * 2 + 1; j++) {
    const end = j < 0 || j > rows * 2;
    const y = end ? Math.sign(j) * half : (j / rows - 1) * (half - shoulder);
    for (let i = 0; i <= steps; i++) {
      const theta = (2 * Math.PI * i) / steps;
      const crest = (i + j) % 2 === 1 && j > 0 && j < rows * 2;
      const r = radius - (end ? 0.043 : crest ? 0 : 0.023);
      points.push(Math.sin(theta) * r, y, Math.cos(theta) * r);
      uv.push(i / steps, 0.5 + y / height);
      if (i && j >= 0) {
        const d = points.length / 3 - 1,
          b = d - steps - 1;
        if ((i + j) % 2) indices.push(b - 1, b, d - 1, b, d, d - 1);
        else indices.push(b - 1, b, d, b - 1, d, d - 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// The rear wheel has tapered, swept flutes that fade into a smooth inner
// land. A continuous annulus keeps the valleys solid at grazing angles.
export function rearWheel() {
  const teeth = 36;
  const relief = [0, 0.025, 0.94, 1, 0.94, 0.025];
  const count = teeth * relief.length;
  const profile = [
    // Radius, height above the rear housing, ridge height, angular sweep
    [0.43, 0.045, 0, 0],
    [0.43, 0.119, 0, 0],
    [0.472, 0.141, 0, 0],
    [0.603, 0.137, 0, 0],
    [0.635, 0.128, 0.007, 0.002],
    [0.694, 0.104, 0.077, 0.008],
    [0.883, 0.107, 0.104, 0.024],
    [0.947, 0.129, 0.072, 0.032],
    [0.982, 0.146, 0.026, 0.035],
    [0.997, 0.138, 0, 0.035],
    [1.006, 0.117, 0, 0.035],
    [1.006, 0.012, 0, 0.035],
  ];
  const vertices: number[] = [],
    indices: number[] = [];
  profile.forEach(([radius, height, amplitude, sweep], row) => {
    for (let i = 0; i < count; i++) {
      const a = (i * 2 * Math.PI) / count + sweep;
      vertices.push(
        radius * Math.cos(a),
        radius * Math.sin(a),
        -height - amplitude * relief[i % relief.length],
      );
      if (!row) continue;
      const v = row * count + i,
        next = row * count + ((i + 1) % count);
      indices.push(v - count, next - count, next, v - count, next, v);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
