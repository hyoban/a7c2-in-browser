import { test } from 'vite-plus/test';
import assert from 'node:assert/strict';
import { defaultSettings, jpegOptions } from '../src/cameraSettings.ts';
import { imagePoint, lcdFrame, sensorCrop, sourceRect } from '../src/sensorFraming.ts';

test('Sony aligns full-frame still dimensions even for non-exact nominal ratios', () => {
  for (const [aspect, expected] of [
    ['7008x4672', '4608x3072', '3504x2336'],
    ['6224x4672', '4096x3072', '3120x2336'],
    ['7008x3944', '4608x2592', '3504x1968'],
    ['4672x4672', '3072x3072', '2336x2336'],
  ].entries()) {
    assert.deepEqual(
      [0, 1, 2].map((size) => {
        const { width, height } = jpegOptions({ ...defaultSettings, aspect, size });
        return width + 'x' + height;
      }),
      expected,
    );
  }
});

test('20–70 mm crops about the same center by 3.5x, regardless of input aspect', () => {
  for (const [w, h] of [
    [1280, 720],
    [640, 480],
    [720, 1280],
  ]) {
    const wide = sourceRect(w, h, sensorCrop(3, 2, 20));
    const tele = sourceRect(w, h, sensorCrop(3, 2, 70));
    const square = sourceRect(w, h, sensorCrop(1, 1, 20));
    const movie = sourceRect(w, h, sensorCrop(16, 9, 20));
    assert.ok(Math.abs(wide.w / tele.w - 3.5) < 1e-10);
    assert.equal(wide.h, square.h);
    assert.equal(wide.w, movie.w);
    for (const rect of [wide, tele, square, movie]) {
      assert.equal(rect.x * 2 + rect.w, w);
      assert.equal(rect.y * 2 + rect.h, h);
      assert.ok(rect.x >= 0 && rect.y >= 0);
    }
  }
});

test('focus coordinates ignore bars and map to pixels within the image', () => {
  const movie = lcdFrame(16, 9);
  const square = lcdFrame(1, 1);
  assert.deepEqual(movie, { x: 0, y: 60, w: 640, h: 360 });
  assert.equal(imagePoint(movie, 0.5, 0.1), undefined);
  assert.equal(imagePoint(square, 0.9, 0.5), undefined);
  assert.deepEqual(imagePoint(movie, 0.25, 0.3125), { afX: 0.25, afY: 0.25 });
  assert.deepEqual(imagePoint(square, 0.3125, 0.5), { afX: 0.25, afY: 0.5 });
});

test('APS-C crops FE lenses by 1.5x and only reduces L output to M', () => {
  const crop = sensorCrop(3, 2, 20, true);
  assert.deepEqual(crop, sensorCrop(3, 2, 30));
  for (const aspect of [0, 1, 2, 3]) {
    for (const size of [0, 1, 2]) {
      const settings = { ...defaultSettings, aspect, size };
      assert.deepEqual(
        jpegOptions({ ...settings, apsC: true }),
        jpegOptions({ ...settings, size: Math.max(1, size) }),
      );
    }
  }
});
