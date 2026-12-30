import { test } from 'vite-plus/test';
import assert from 'node:assert/strict';
import { checkedOnScreen, indexTouch, packThumbnail } from '../src/photoIndex.ts';

test('thumbnail decoder packs opaque little-endian RGBA4444 without swapping channels', () => {
  const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0]);
  assert.deepEqual([...packThumbnail(rgba)], [15, 240, 15, 15, 255, 0, 15, 0]);
});

test('touch follows the native selection frame and ignores missing or partial frames', () => {
  const frame = new Uint8ClampedArray(640 * 480 * 4);
  const paint = (y) => {
    for (let x = 253; x <= 418; x++) frame.set([255, 102, 0, 255], (y * 640 + x) * 4);
  };
  assert.equal(indexTouch(frame, 0.5, 0.5), undefined);
  paint(170);
  assert.equal(indexTouch(frame, 0.5, 0.5), undefined);
  paint(296);
  assert.equal(indexTouch(frame, 0.5, 0.5), 'ENTER');
  assert.equal(indexTouch(frame, 0.5, 0.2), 'UP');
  assert.equal(indexTouch(frame, 0.5, 0.8), 'DOWN');
  assert.equal(indexTouch(frame, 0.2, 0.5), 'LEFT');
  assert.equal(indexTouch(frame, 0.8, 0.5), 'RIGHT');
  assert.equal(indexTouch(frame, 0.9, 0.95), 'MENU');
});

test('only a tick inside the firmware selection box counts as a mark', () => {
  const frame = new Uint8ClampedArray(640 * 480 * 4);
  frame.fill(180);
  const tick = (x) => {
    for (let y = 210; y < 225; y++) {
      for (let dx = 0; dx < 4; dx++) frame.set([188, 58, 0, 255], (y * 640 + x + dx) * 4);
    }
  };
  tick(500);
  assert.equal(checkedOnScreen(frame), false);
  tick(28);
  assert.equal(checkedOnScreen(frame), true);
});

test('30-image grid follows the smaller frame, including the last column and date strip', () => {
  const frame = new Uint8ClampedArray(640 * 480 * 4);
  for (const y of [342, 343, 418, 419]) {
    for (let x = 536; x <= 633; x++) frame.set([187, 51, 0, 255], (y * 640 + x) * 4);
  }
  assert.equal(indexTouch(frame, 0.9, 0.8), 'ENTER');
  assert.equal(indexTouch(frame, 0.75, 0.8), 'LEFT');
  assert.equal(indexTouch(frame, 0.9, 0.35), 'UP');
  assert.equal(indexTouch(frame, 0.03, 0.5), 'LEFT');
  frame.fill(0);
  frame.set([204, 51, 0, 255], (220 * 640 + 6) * 4);
  assert.equal(indexTouch(frame, 0.03, 0.5), 'ENTER');
  assert.equal(indexTouch(frame, 0.5, 0.5), 'RIGHT');
});

test('calendar distinguishes the day cursor, Sunday heading and month navigation', () => {
  const frame = new Uint8ClampedArray(640 * 480 * 4);
  const tap = (x, y) => indexTouch(frame, x / 640, y / 480, true);
  for (let x = 98; x < 166; x++) frame.set([153, 51, 34, 255], (50 * 640 + x) * 4);
  assert.equal(tap(130, 55), undefined);
  for (const y of [312, 366]) {
    for (let x = 309; x < 375; x++) frame.set([187, 51, 0, 255], (y * 640 + x) * 4);
  }
  assert.equal(tap(345, 350), 'ENTER');
  assert.equal(tap(70, 75), 'LEFT');
  assert.equal(tap(420, 340), 'RIGHT');
  assert.equal(tap(340, 410), 'DOWN');
  assert.equal(tap(340, 240), 'UP');
  frame.fill(0);
  frame.set([204, 51, 0, 255], (220 * 640 + 55) * 4);
  assert.equal(tap(70, 75), 'UP');
  assert.equal(tap(70, 400), 'DOWN');
  assert.equal(tap(200, 110), 'RIGHT');
});
