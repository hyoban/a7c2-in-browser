import * as THREE from 'three';

export const BAY_X = -4.54;
export const BAY_Z = 0.49;
export const HINGE_X = -2.87;

// The grip, chassis and baseplate overlap. Trim them to the same sleeve,
// retaining the UVs of the leather and the normals of the moulded corners.
// Inputs are non-indexed meshes in body coordinates.
export function cutBatteryWell(geometry: THREE.BufferGeometry) {
  const { position, normal, uv } = geometry.attributes;
  const planes = [
    [0, 1, BAY_X - 1.24],
    [0, -1, BAY_X + 1.24],
    [2, 1, BAY_Z - 2.05],
    [2, -1, BAY_Z + 2.05],
    [1, -1, 1.91],
  ];
  const points: number[] = [],
    normals: number[] = [],
    coords: number[] = [];
  function emit(v: number[]) {
    points.push(v[0], v[1], v[2]);
    normals.push(v[3], v[4], v[5]);
    coords.push(v[6], v[7]);
  }
  for (let i = 0; i < position.count; i += 3) {
    // Most triangles, especially on the leather, miss the well completely.
    const misses = planes.some(
      ([axis, sign, bound]) =>
        (position.getComponent(i, axis) - bound) * sign <= 0 &&
        (position.getComponent(i + 1, axis) - bound) * sign <= 0 &&
        (position.getComponent(i + 2, axis) - bound) * sign <= 0,
    );
    if (misses) {
      for (let j = i; j < i + 3; j++) {
        points.push(position.getX(j), position.getY(j), position.getZ(j));
        normals.push(normal.getX(j), normal.getY(j), normal.getZ(j));
        coords.push(uv.getX(j), uv.getY(j));
      }
      continue;
    }
    let polygon = [i, i + 1, i + 2].map((j) => [
      position.getX(j),
      position.getY(j),
      position.getZ(j),
      normal.getX(j),
      normal.getY(j),
      normal.getZ(j),
      uv.getX(j),
      uv.getY(j),
    ]);
    for (const [axis, sign, bound] of planes) {
      const inside: number[][] = [],
        outside: number[][] = [];
      for (let j = 0; j < polygon.length; j++) {
        const a = polygon[j],
          b = polygon[(j + 1) % polygon.length];
        const da = (a[axis] - bound) * sign,
          db = (b[axis] - bound) * sign;
        if (da >= 0) inside.push(a);
        if (da <= 0) outside.push(a);
        if (da * db < 0) {
          const hit = a.map((value, k) => THREE.MathUtils.lerp(value, b[k], da / (da - db)));
          outside.push(hit);
          inside.push(hit);
        }
      }
      for (let j = 2; j < outside.length; j++) {
        emit(outside[0]);
        emit(outside[j - 1]);
        emit(outside[j]);
      }
      polygon = inside;
      if (polygon.length < 3) break;
    }
  }
  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  result.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  result.setAttribute('uv', new THREE.Float32BufferAttribute(coords, 2));
  return result;
}

// The small tongue on the inboard side carries the pivot. The wider front
// corner follows the round end of the handgrip.
export function batteryCover() {
  const path = new THREE.Shape();
  path.moveTo(-1.28, -1.79);
  path.quadraticCurveTo(-1.28, -2.085, -0.96, -2.085);
  path.lineTo(0.978, -2.085);
  path.bezierCurveTo(1.25, -2.085, 1.18, -1.74, 1.42, -1.74);
  path.lineTo(1.61, -1.74);
  path.lineTo(1.61, -0.085);
  path.lineTo(1.28, -0.085);
  path.lineTo(1.28, 1.49);
  path.quadraticCurveTo(1.24, 2.085, 0.8, 2.085);
  path.lineTo(-0.82, 2.085);
  path.quadraticCurveTo(-1.28, 2.085, -1.28, 1.49);
  path.closePath();
  return path;
}

// The stop holds the cell until the catch clears. Slide sideways only after
// the entire 51.7 mm pack has cleared the bottom lip.
export function batteryTravel(t: number) {
  const out = THREE.MathUtils.smoothstep(t, 1.52, 1.81);
  const turn = THREE.MathUtils.smoothstep(t, 1.81, 2);
  const slide = THREE.MathUtils.smoothstep(t, 0.15, 1);
  return {
    catchOffset: THREE.MathUtils.smoothstep(t, 0, 0.14) * 0.33,
    drop: 2.24 * slide + 3.36 * THREE.MathUtils.smoothstep(t, 1, 1.52) - 2.3 * turn,
    shift: -4.94 * out,
    rotation: -2.21 * turn,
  };
}
