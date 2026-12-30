import { MOUNT_LANDS } from './mountLayout';
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

// The rounded shell is extruded vertically. Retain the rolled edges and
// re-triangulate only its planar front, leaving a real opening into the body.
export function openChassis(slab: THREE.BufferGeometry, gate: THREE.Shape, frontZ: number) {
  const p = slab.getAttribute('position');
  const keep: number[] = [];
  const bounds = new THREE.Box2();
  for (let i = 0; i < p.count; i += 3) {
    const face = [i, i + 1, i + 2];
    if (face.every((j) => Math.abs(p.getZ(j) - frontZ) < 1e-5)) {
      for (const j of face) bounds.expandByPoint(new THREE.Vector2(p.getX(j), p.getY(j)));
    } else keep.push(...face);
  }
  const { min, max } = bounds;
  const skin = new THREE.Shape();
  skin.moveTo(min.x, min.y);
  skin.lineTo(max.x, min.y);
  skin.lineTo(max.x, max.y);
  skin.lineTo(min.x, max.y);
  skin.closePath();
  skin.holes.push(gate);
  const panel = new THREE.ShapeGeometry(skin, 8).translate(0, 0, frontZ);
  slab.setIndex(keep);
  return mergeGeometries([slab.toNonIndexed(), panel.toNonIndexed()]);
}

// Equal point counts on each section allow the flocked walls to flare
// continuously between the sensor mask and the wider bayonet opening.
export function lightWell(sections: [number, THREE.Shape][]) {
  const points: number[] = [],
    indices: number[] = [];
  for (const [row, [z, shape]] of sections.entries()) {
    const path = shape.getPoints(8);
    path.pop();
    const n = path.length;
    for (const [i, point] of path.entries()) {
      points.push(point.x, point.y, z);
      if (!row) continue;
      const a = row * n + i,
        b = row * n + ((i + 1) % n);
      indices.push(a - n, a, b, a - n, b, b - n);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geo.setIndex(indices);
  return toCreasedNormals(geo);
}

// Cross sections run from the dial shelf down to the rubber foot. Keep the
// outside edge nearly vertical, with a deeper index-finger pocket on the inside.
export function gripSkin(profile: THREE.Shape) {
  const geo = new THREE.ExtrudeGeometry(profile, {
    depth: 5.42,
    bevelThickness: 0.1,
    bevelSize: 0.095,
    bevelSegments: 5,
    curveSegments: 16,
    steps: 32,
  }).rotateX(Math.PI / 2);
  const p = geo.attributes.position,
    uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      drop = -p.getY(i),
      z = p.getZ(i);
    const inside = THREE.MathUtils.smoothstep(x, -5.9, -2.95);
    const wrap = THREE.MathUtils.smoothstep(z, 1.1, 3.42);
    const pocket = Math.exp(-(((drop - 0.68) / 0.46) ** 2));
    const palm = Math.exp(-(((drop - 3.3) / 1.55) ** 2));
    const foot = THREE.MathUtils.smoothstep(drop, 4.3, 5.5);
    p.setX(i, x - inside * (0.18 * pocket + 0.045 * foot) + 0.032 * palm * (2 * inside - 1));
    p.setZ(i, z + wrap * (0.042 * palm - 0.065 - pocket * (0.08 + 0.33 * inside) + 0.055 * foot));
    // Cylindrical mapping keeps grain continuous around both shoulders.
    uv.setXY(i, 1.62 * Math.atan2(x + 4.55, z - 1.46), -drop);
  }
  return toCreasedNormals(geo);
}

// Turned button cap, local Y axis. The crown and rim stay separate from
// the fixed socket when a button is depressed.
export function buttonCap(radius: number, height: number, crownDown = false) {
  const half = height / 2,
    bevel = Math.min(0.046, radius * 0.16);
  const geo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0, -half),
      new THREE.Vector2(radius, -half),
      new THREE.Vector2(radius, half - bevel),
      new THREE.Vector2(radius - bevel * 0.28, half - bevel * 0.32),
      new THREE.Vector2(radius - bevel, half - 0.005),
      new THREE.Vector2(radius * 0.63, half),
      new THREE.Vector2(0, half),
    ],
    40,
  );
  return crownDown ? geo.rotateX(Math.PI) : geo;
}

// Front view, measured counter-clockwise from the right. The shorter
// upper-right land keys the cap. Turn its index from twelve o'clock to
// the white dot before translating it through the gaps.
export function bayonetLands(cap: boolean) {
  const inner = cap ? 2.118 : 2.207;
  const outer = cap ? 2.244 : 2.334;
  const pieces = MOUNT_LANDS.map(([start, end]) => {
    const a = THREE.MathUtils.degToRad(start + (cap ? 2 : 0));
    const b = THREE.MathUtils.degToRad(cap ? start + 30 : end);
    const section = new THREE.Shape();
    section.absarc(0, 0, outer, a, b, false);
    section.absarc(0, 0, inner, b, a, true);
    section.closePath();
    const arc = new THREE.ExtrudeGeometry(section, {
      depth: cap ? 0.058 : 0.091,
      bevelSize: 0.012,
      bevelThickness: 0.012,
      bevelSegments: 2,
      curveSegments: 12,
    });
    return toCreasedNormals(arc.translate(0, 0, cap ? -0.359 : -0.269));
  });
  return mergeGeometries(pieces);
}

// Each fastener sits in a bored hole. Keep the four screw heads and
// recesses batched independently so the steel can reflect the studio.
export function bayonetFlange(lensSide = false) {
  const ring = new THREE.Shape();
  ring.absarc(0, 0, 2.875, 0, 2 * Math.PI, false);
  const bore = (x: number, y: number, r: number) => {
    const hole = new THREE.Path();
    hole.absarc(x, y, r, 0, 2 * Math.PI, true);
    ring.holes.push(hole);
  };
  bore(0, 0, lensSide ? 2.08 : 2.32);
  const heads: THREE.BufferGeometry[] = [],
    recesses: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const a = (lensSide ? 0.33 : Math.PI / 4) + (i * Math.PI) / 2;
    const x = Math.cos(a) * 2.615,
      y = Math.sin(a) * 2.615;
    bore(x, y, 0.186);
    heads.push(
      buttonCap(0.159, 0.072)
        .rotateX(Math.PI / 2)
        .translate(x, y, -0.051),
    );
    recesses.push(
      new THREE.CylinderGeometry(0.184, 0.184, 0.04, 32).rotateX(Math.PI / 2).translate(x, y, -0.092),
    );
    for (const angle of [a, a + Math.PI / 2]) {
      recesses.push(
        new THREE.BoxGeometry(0.187, 0.033, 0.006).rotateZ(angle + i * 0.32).translate(x, y, -0.012),
      );
    }
  }
  const pinAngle = Math.PI + 0.55;
  const pinX = Math.cos(pinAngle) * 2.69,
    pinY = Math.sin(pinAngle) * 2.69;
  // The lens face turns around Y to face the camera. Mirror its socket
  // before the turn so that it receives the body pin at the locked angle.
  bore(lensSide ? -pinX : pinX, pinY, lensSide ? 0.132 : 0.113);
  const plate = new THREE.ExtrudeGeometry(ring, {
    depth: 0.135,
    bevelThickness: 0.021,
    bevelSize: 0.018,
    bevelSegments: 3,
    curveSegments: 32,
  }).translate(0, 0, -0.156);
  return { plate, heads: mergeGeometries(heads), recesses: mergeGeometries(recesses), pinX, pinY };
}

export function releasePaddle(radius: number, depth: number) {
  const profile = new THREE.Shape();
  profile.absarc(0, 0, radius, -0.07, Math.PI + 0.07, false);
  profile.quadraticCurveTo(0, 0.036, radius * Math.cos(0.07), -radius * Math.sin(0.07));
  return toCreasedNormals(
    new THREE.ExtrudeGeometry(profile, {
      depth,
      bevelSegments: 3,
      bevelSize: 0.032,
      bevelThickness: 0.032,
      curveSegments: 16,
    }),
  );
}

export function turnedSteel() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xdeddd8, metalness: 0.89, roughness: 0.36 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 toolTangent; varying vec2 tooling;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n tooling = position.xy; toolTangent = normalMatrix * vec3(-position.y, position.x, 0.);',
      );
    shader.fragmentShader =
      'varying vec3 toolTangent; varying vec2 tooling;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        vec3 tangent = normalize(toolTangent);
        float lobe = dot(tangent, normalize(normalize(vViewPosition) + vec3(.45,.62,.65)));
        float grooves = length(tooling) * 294.;
        float detail = sin(grooves) * (1. - smoothstep(1., 3., fwidth(grooves)));
        outgoingLight *= .32 + .95 * exp(-10. * lobe * lobe) + .042 * detail;
        #include <opaque_fragment>
      `,
      );
  };
  return mat;
}

// Sweep a rounded rectangular section around the optical window. The outer
// cushion rolls over towards the eye, then narrows into the lens surround.
export function eyecup() {
  const sections = [
    // half-width, half-height, corner radius, rearward distance, horizontal offset
    [1.34, 0.74, 0.15, 0, 0],
    [1.42, 0.81, 0.18, 0.07, 0],
    [1.43, 0.82, 0.2, 0.32, 0],
    [1.46, 0.84, 0.22, 0.59, 0],
    [1.43, 0.82, 0.21, 0.72, 0],
    [1.37, 0.77, 0.18, 0.79, 0],
    [1.29, 0.7, 0.15, 0.81, 0],
    [1.08, 0.665, 0.15, 0.808, 0.125],
    [0.91, 0.64, 0.125, 0.79, 0.145],
    [0.84, 0.59, 0.11, 0.75, 0.145],
    [0.76, 0.505, 0.074, 0.62, 0.145],
    [0.73, 0.48, 0.06, 0.49, 0.145],
    [0.73, 0.48, 0.06, 0, 0.145],
  ];
  const positions: number[] = [],
    indices: number[] = [];
  const n = 36;
  sections.forEach(([w, h, r, depth, offset], row) => {
    for (let i = 0; i < n; i++) {
      const corner = Math.floor(i / 9);
      const angle = ((corner + (i % 9) / 8) * Math.PI) / 2;
      const x = (corner === 0 || corner === 3 ? w - r : r - w) + Math.cos(angle) * r;
      const y = (corner < 2 ? h - r : r - h) + Math.sin(angle) * r;
      const roll = 0.045 * depth * (y / h + (x / w) ** 2);
      positions.push(x + offset, y, -depth - roll);
      if (row === 0) continue;
      const a = row * n + i,
        b = row * n + ((i + 1) % n);
      indices.push(a - n, a, b, a - n, b, b - n);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// Loft the thumb cushion across the wheel cutout. Each ring starts at
// the seam behind the leather so its visible grain wraps over both lips.
export function thumbCushion() {
  const sections = [
    // height, inside edge, outside edge, protrusion
    [-3.19, -5.79, -5.91, 0.04],
    [-3.16, -5.62, -6.01, 0.105],
    [-3.07, -5.55, -6.08, 0.14],
    [-2.91, -5.54, -6.09, 0.15],
    [-1.48, -5.54, -6.09, 0.16],
    [-1.19, -5.53, -6.09, 0.17],
    [-0.87, -5.48, -6.09, 0.18],
    [-0.56, -5.37, -6.09, 0.2],
    [-0.27, -5.17, -6.09, 0.23],
    [-0.045, -4.92, -6.09, 0.25],
    [0.105, -4.64, -6.09, 0.27],
    [0.205, -4.29, -6.09, 0.285],
    [0.26, -4.115, -6.09, 0.3],
    [0.35, -4.025, -6.09, 0.31],
    [0.5, -4.0, -6.09, 0.325],
    [0.96, -4.0, -6.09, 0.37],
    [1.4, -4.0, -6.09, 0.43],
    [1.87, -4.0, -6.09, 0.47],
    [2.08, -4.01, -6.08, 0.46],
    [2.21, -4.055, -6.06, 0.42],
    [2.29, -4.15, -6.0, 0.35],
    [2.33, -4.25, -5.93, 0.225],
    [2.345, -4.32, -5.86, 0.055],
  ];
  const positions: number[] = [],
    uv: number[] = [],
    indices: number[] = [];
  const n = 40;
  sections.forEach(([y, inside, outside, depth], row) => {
    const half = (inside - outside) / 2;
    const soft = (x: number) => Math.sign(x) * Math.pow(Math.abs(x), 0.47);
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      const u = soft(Math.sin(a)),
        v = soft(Math.cos(a));
      const x = inside - half * (1 - u);
      const z =
        (0.11 - depth) / 2 + ((0.11 + depth) * v) / 2 + Math.min(1, half) * (0.105 * u + 0.055 * (1 - u * u));
      positions.push(x, y, z);
      uv.push(x + u * Math.abs(z) * 0.38, y);
      if (!row) continue;
      const k = row * n + i,
        next = row * n + ((i + 1) % n);
      indices.push(k - n, next - n, k, next - n, next, k);
    }
  });
  const end = (sections.length - 1) * n;
  for (let i = 1; i < n - 1; i++) {
    indices.push(0, i + 1, i, end, end + i, end + i + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// Fine stipple shared by the cast shell and painted top. Use physical units
// so the grain keeps the same pitch across extrusions and the sensor gate.
export function paintGrain() {
  const size = 256;
  const pixels = new Uint8Array(size * size);
  let seed = 491;
  for (let i = 0; i < pixels.length; i++) {
    seed = (seed * 16807) % 2147483647;
    pixels[i] = (255 * seed) / 2147483647;
  }
  const map = new THREE.DataTexture(pixels, size, size, THREE.RedFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(0.34, 0.34);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function projectPaint(geo: THREE.BufferGeometry) {
  const p = geo.attributes.position;
  const uv = geo.attributes.uv;
  // Project each flat face separately. The rolled corners use their local
  // dominant axis to avoid stretching the finish into streaks.
  for (let i = 0; i < p.count; i += 3) {
    const n = geo.attributes.normal;
    const x = Math.abs(n.getX(i)),
      y = Math.abs(n.getY(i)),
      z = Math.abs(n.getZ(i));
    for (let j = i; j < i + 3; j++) {
      uv.setXY(j, x > y && x > z ? p.getZ(j) : p.getX(j), y >= x && y > z ? p.getZ(j) : p.getY(j));
    }
  }
}

// Raised slanted alpha with an open counter and a flared right stroke.
export function alphaBadge() {
  const outline = new THREE.Shape();
  outline.moveTo(0.13, 0.155);
  outline.bezierCurveTo(0.04, 0.345, -0.31, 0.241, -0.32, -0.055);
  outline.bezierCurveTo(-0.33, -0.277, -0.072, -0.311, 0.054, -0.164);
  outline.quadraticCurveTo(0.069, -0.265, 0.253, -0.223);
  outline.lineTo(0.272, -0.167);
  outline.quadraticCurveTo(0.113, -0.179, 0.198, -0.018);
  outline.lineTo(0.344, 0.224);
  outline.lineTo(0.18, 0.224);
  outline.closePath();
  const hole = new THREE.Path();
  hole.moveTo(0.065, 0.07);
  hole.bezierCurveTo(0.051, 0.259, -0.147, 0.178, -0.162, -0.065);
  hole.bezierCurveTo(-0.169, -0.244, 0.015, -0.167, 0.065, 0.07);
  outline.holes.push(hole);
  return toCreasedNormals(
    new THREE.ExtrudeGeometry(outline, {
      depth: 0.023,
      bevelSize: 0.007,
      bevelThickness: 0.006,
      bevelSegments: 2,
      curveSegments: 12,
    }),
  );
}

// Split the deck at the start of the slope before lowering the lip.
// Otherwise triangles spanning the full top plate pull its flat face down.
// The extruded mesh is unindexed and gets fresh UVs from projectPaint.
export function taperShoulder(deck: THREE.ExtrudeGeometry) {
  const cut = -1.38;
  const source = deck.attributes.position;
  const vertices: number[] = [];
  const emit = (p: THREE.Vector3) => {
    const fall = 1 - THREE.MathUtils.smoothstep(p.x, -2.76, cut);
    const height = THREE.MathUtils.smoothstep(p.y, -0.432, 0);
    vertices.push(p.x, p.y - 0.249 * fall * height, p.z);
  };
  for (let i = 0; i < source.count; i += 3) {
    const face = [0, 1, 2].map((j) => new THREE.Vector3().fromBufferAttribute(source, i + j));
    if (!face.some((p) => p.x < cut) || !face.some((p) => p.x > cut)) {
      face.forEach(emit);
      continue;
    }
    const left: THREE.Vector3[] = [],
      right: THREE.Vector3[] = [];
    face.forEach((a, j) => {
      const b = face[(j + 1) % 3];
      if (a.x <= cut) left.push(a);
      if (a.x >= cut) right.push(a);
      if ((a.x - cut) * (b.x - cut) < 0) {
        const hit = a.clone().lerp(b, (cut - a.x) / (b.x - a.x));
        left.push(hit);
        right.push(hit);
      }
    });
    for (const polygon of [left, right]) {
      for (let j = 2; j < polygon.length; j++) {
        emit(polygon[0]);
        emit(polygon[j - 1]);
        emit(polygon[j]);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((vertices.length / 3) * 2), 2));
  return toCreasedNormals(geometry);
}
