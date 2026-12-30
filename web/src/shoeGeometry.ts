import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

// Model units are centimetres. The foot must clear the rear of the rails
// before the cover can lift. Both the drag gesture and animation use this path.
export const SHOE = { x: 1.16, y: 3.535, z: -0.39, slide: 2.64, lift: 0.78, release: 0.82, contacts: 21 };

export function shoeTravel(progress: number) {
  const t = THREE.MathUtils.clamp(progress, 0, 1);
  return {
    z: -SHOE.slide * Math.min(t / SHOE.release, 1),
    y: SHOE.lift * THREE.MathUtils.smoothstep(t, SHOE.release, 1),
  };
}

// Folded steel channels, with relief under the inward-facing flanges.
// The tongue travels between y=3.314 and 3.359 in the assembled position.
export function shoeRails() {
  return mergeGeometries(
    [-1, 1].map((side) => {
      const profile = new THREE.Shape(
        [
          [0.835, 3.197],
          [0.984, 3.197],
          [0.984, 3.372],
          [0.956, 3.398],
          [0.663, 3.398],
          [0.652, 3.378],
          [0.677, 3.372],
          [0.835, 3.372],
        ].map(([x, y]) => new THREE.Vector2(side * x, y)),
      );
      const channel = new THREE.ExtrudeGeometry(profile, {
        depth: 1.685,
        bevelSize: 0.006,
        bevelThickness: 0.012,
        bevelSegments: 2,
      });
      return toCreasedNormals(channel.translate(0, 0, -1.208));
    }),
  );
}

// Form the compliant leaves as a single mesh. The tips sit behind the
// insulating nose, ahead of the front stop on the removable foot.
export function contactBank() {
  const profile = new THREE.Shape(
    [
      [0.288, 3.283],
      [0.335, 3.309],
      [0.406, 3.338],
      [0.458, 3.338],
      [0.458, 3.318],
      [0.41, 3.318],
      [0.32, 3.283],
    ].map(([z, y]) => new THREE.Vector2(-z, y)),
  );
  const leaf = new THREE.ExtrudeGeometry(profile, { depth: 0.032, bevelEnabled: false }).rotateY(Math.PI / 2);
  return mergeGeometries(
    Array.from({ length: SHOE.contacts }, (_, i) =>
      leaf.clone().translate((i - (SHOE.contacts - 1) / 2) * 0.058 - 0.016, 0, 0),
    ),
  );
}
