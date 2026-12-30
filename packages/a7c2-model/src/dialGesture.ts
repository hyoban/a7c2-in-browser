import * as THREE from 'three';

export const dialAngles = {
  'cycle-mode': Math.PI / 4,
  'step-drive': -0.38,
  'step-eye': 0.25,
  'step-iso': Math.PI / 12,
  'step-ev': Math.PI / 14,
  'step-speed': -Math.PI / 14,
  'step-aperture': Math.PI / 14,
};

export type Dial = keyof typeof dialAngles;

// Freeze the projected dial plane at pointer-down. Rotation of the mesh
// during a gesture must not feed back into the pointer measurement.
export function dialGesture(
  dial: Dial,
  mesh: THREE.Object3D,
  point: THREE.Vector3,
  camera: THREE.Camera,
  rect: DOMRect,
  x: number,
  y: number,
) {
  const project = (p: THREE.Vector3) => {
    p.project(camera);
    return new THREE.Vector2(
      rect.left + ((1 + p.x) * rect.width) / 2,
      rect.top + ((1 - p.y) * rect.height) / 2,
    );
  };
  const normal =
    dial === 'step-eye' || dial === 'step-iso' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  const center = mesh.getWorldPosition(new THREE.Vector3());
  const radial = point.clone().sub(center);
  center.addScaledVector(normal, radial.dot(normal));
  const origin = project(center.clone());
  const axis = new THREE.Vector3(1, 0, 0);
  const u = project(center.clone().add(axis)).sub(origin);
  const v = project(center.clone().add(normal.clone().cross(axis))).sub(origin);
  const area = u.cross(v);
  const units = dialAngles[dial];
  const fromCenter = new THREE.Vector2(x, y).sub(origin);
  const tangent = normal.clone().cross(radial);
  const rim =
    dial === 'step-aperture' ||
    dial === 'step-speed' ||
    Math.abs(area) < 0.35 * Math.max(u.lengthSq(), v.lengthSq());
  // Only a strip of each command dial is exposed. Follow its projected
  // tangent. A press near the centre of a face also needs a linear fallback.
  if (rim || fromCenter.length() < 4) {
    const path = rim
      ? project(point.clone().add(tangent.normalize())).sub(project(point.clone())).normalize()
      : new THREE.Vector2(Math.sign(units), 0);
    const pitch = dial === 'cycle-mode' || dial === 'step-drive' ? 22 : 14;
    return detents((px, py) => {
      const delta = (((px - x) * path.x + (py - y) * path.y) * Math.sign(units)) / pitch;
      x = px;
      y = py;
      return delta;
    });
  }
  // Invert the two projected axes before taking atan2, so an oblique
  // dial can be followed around the ellipse in either direction.
  const angle = (dx: number, dy: number) => Math.atan2(u.x * dy - u.y * dx, dx * v.y - dy * v.x);
  let previous: number | undefined = angle(fromCenter.x, fromCenter.y);
  const deadZone = Math.max(3, fromCenter.length() * 0.24);
  return detents((px, py) => {
    const dx = px - origin.x,
      dy = py - origin.y;
    if (Math.hypot(dx, dy) < deadZone) {
      previous = undefined;
      return 0;
    }
    const next = angle(dx, dy);
    const delta = next - (previous ?? next);
    previous = next;
    const arc = Math.atan2(Math.sin(delta), Math.cos(delta));
    return Math.abs(arc) > Math.PI / 2 ? 0 : arc / units;
  });
}

function detents(travel: (x: number, y: number) => number) {
  let residual = 0;
  return (x: number, y: number) => {
    residual += travel(x, y);
    // Slight hysteresis prevents repeated clicks at the same boundary.
    const count = Math.sign(residual) * Math.floor(Math.abs(residual) + 0.35);
    residual -= count;
    return count;
  };
}
