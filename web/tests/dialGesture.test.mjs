import { test } from 'vite-plus/test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { dialGesture, dialAngles } from '../src/dialGesture.ts';
import { createBodyControls } from '../src/cameraControls.ts';

const rect = { left: 25, top: 50, width: 800, height: 800 };
function fixture(dial, view, start) {
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.set(...view);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const screen = (point) => {
    const { x, y } = point.clone().project(camera);
    return [425 + x * 400, 450 - y * 400];
  };
  const move = dialGesture(dial, new THREE.Object3D(), start, camera, rect, ...screen(start));
  return (point) => move(...screen(point));
}

for (const dial of ['cycle-mode', 'step-drive', 'step-ev', 'step-eye', 'step-iso']) {
  test(dial + ' follows projected circular travel through the seam and in reverse', () => {
    const rear = dial === 'step-eye' || dial === 'step-iso';
    const axis = rear ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    const start = new THREE.Vector3(dial === 'step-eye' ? 0.25 : 1, 0, 0);
    const move = fixture(dial, rear ? [3, 2, -10] : [3, 10, -4], start);
    const count = dial === 'step-drive' ? 2 : Math.round((2 * Math.PI) / Math.abs(dialAngles[dial]));
    for (const direction of [1, -1]) {
      let steps = 0;
      for (let i = 1; i <= 96; ++i) {
        const t = direction === 1 ? i / 96 : 1 - i / 96;
        const delta = move(start.clone().applyAxisAngle(axis, dialAngles[dial] * count * t));
        assert.ok(delta * direction >= 0);
        steps += delta;
      }
      assert.equal(steps, count * direction);
    }
  });
}

for (const [dial, side] of [
  ['step-aperture', 1],
  ['step-speed', -1],
]) {
  test(dial + ' follows the visible rim and ignores perpendicular movement', () => {
    const start = new THREE.Vector3(0, 0, side);
    const move = fixture(dial, [0, 0, 10 * side], start);
    assert.equal(move(new THREE.Vector3(0, 0.5, side)), 0);
    const steps = move(new THREE.Vector3(0.3 * side, 0.5, side));
    assert.equal(steps, side * 3);
    assert.equal(move(start), -steps);
  });
}

test('crossing the hub does not produce a half turn', () => {
  const move = fixture('step-iso', [0, 0, -10], new THREE.Vector3(1, 0, 0));
  assert.equal(move(new THREE.Vector3()), 0);
  assert.equal(move(new THREE.Vector3(-1, 0, 0)), 0);
});

test('mechanical stops do not click again until direction changes', () => {
  let clicks = 0;
  const body = createBodyControls(() => clicks++);
  body.changeDrive(2);
  body.changeDrive(1);
  body.changeEye(-8);
  body.changeEye(-1);
  assert.equal(clicks, 2);
  body.changeDrive(-1);
  body.changeEye(1);
  assert.deepEqual([body.drive, body.eye, clicks], [1, -7, 4]);
});
