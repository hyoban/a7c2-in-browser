import { test } from 'vite-plus/test';
import assert from 'node:assert/strict';
import { changeBay, openBay } from '../src/compartments.ts';
import {
  audioLevelKey,
  blankFnSelection,
  creativeAdjustKey,
  creativeLookKey,
  fnDetailKey,
  fnTouchKey,
  guideKey,
  languageSelection,
  touchKey,
  whiteBalanceKey,
  whiteBalanceShiftKey,
} from '../src/lcdTouch.ts';
import { SONY_KEY as K } from '../src/constants/sonyKeys.ts';

test('closing and reopening an empty battery bay keeps the battery outside', () => {
  const id = 'battery-base';
  let state = openBay({}, id);
  for (const action of ['battery', 'removed', undefined]) state = changeBay(state, id, action);
  assert.deepEqual(state[id], { open: false, items: ['removed'] });
  state = changeBay(state, id);
  assert.deepEqual(state[id], { open: true, items: ['removed'] });
  assert.deepEqual(changeBay(state, id, 'battery')[id].items, []);
});

for (const [id, first, second] of [
  ['io-ports', 'usb', 'mic'],
  ['hdmi', 'hdmi', 'phones'],
]) {
  test(id + ' cable connections are independent', () => {
    const state = changeBay(changeBay(openBay({}, id), id, first), id, second);
    assert.deepEqual(state[id].items, [first, second]);
    assert.deepEqual(changeBay(state, id, second)[id].items, [first]);
    assert.deepEqual(changeBay(state, id, first)[id].items, [second]);
  });
}

// Synthetic 640 × 480 firmware frame. No camera assets or guest VM required.
function frame(left, top, width, height) {
  const pixels = new Uint8ClampedArray(640 * 480 * 4);
  for (let y = top; y < top + height; y++) {
    for (let x = left; x < left + width; x++) pixels.set([172, 59, 0, 255], 4 * (y * 640 + x));
  }
  return pixels;
}

test('language selection navigates to the tapped row before confirming', () => {
  const pixels = frame(80, 135, 480, 56);
  pixels.set([90, 90, 90, 255], 4 * (93 * 640 + 80));
  assert.equal(touchKey(pixels, 320, 93), K.UP);
  assert.equal(touchKey(pixels, 320, 163), K.ENTER);
  assert.equal(touchKey(pixels, 320, 16), undefined);
  assert.equal(touchKey(pixels, 12, 163), undefined);
});

test('main menu taps can move across columns and rows', () => {
  const pixels = frame(138, 43, 124, 76);
  assert.equal(touchKey(pixels, 300, 80), K.RIGHT);
  assert.equal(touchKey(pixels, 200, 150), K.DOWN);
  assert.equal(touchKey(pixels, 200, 80), K.ENTER);
  assert.equal(touchKey(pixels, 590, 452), K.MENU);
});

test('date arrows apply exactly one adjustment and do not accept the date', () => {
  const pixels = frame(230, 253, 70, 58);
  assert.deepEqual(touchKey(pixels, 265, 211), { once: K.UP });
  assert.equal(touchKey(pixels, 265, 280), undefined);
  assert.equal(touchKey(pixels, 590, 450), K.ENTER);
});

test('Fn taps follow the selected tile across both rows and six columns', () => {
  for (let col = 0; col < 6; col++) {
    for (let row = 0; row < 2; row++) {
      const x = Math.round((col * 640) / 6);
      const y = 306 + 60 * row;
      const pixels = frame(x, y, 105, 58);
      assert.equal(fnTouchKey(pixels, x + 50, y + 30), K.ENTER);
      assert.equal(fnTouchKey(pixels, x + 50, 396 - 60 * row), row ? K.UP : K.DOWN);
      if (col > 0) assert.equal(fnTouchKey(pixels, 50, y + 30), K.LEFT);
      if (col < 5) assert.equal(fnTouchKey(pixels, 590, y + 30), K.RIGHT);
      assert.equal(fnTouchKey(pixels, 320, 260), undefined);
      assert.equal(fnTouchKey(pixels, 590, 450), K.MENU);
      assert.equal(fnTouchKey(pixels, 500, 450), K.C2);
    }
  }
  assert.equal(fnTouchKey(frame(150, 240, 280, 40), 50, 336), undefined);
});

test('Fn detail controls step once and separate help, cancel and confirmation', () => {
  const pixels = frame(32, 193, 48, 40);
  assert.deepEqual(fnDetailKey(pixels, 50, 145), { once: K.UP });
  assert.deepEqual(fnDetailKey(pixels, 50, 280), { once: K.DOWN });
  assert.equal(fnDetailKey(pixels, 50, 212), K.ENTER);
  assert.equal(fnDetailKey(pixels, 300, 452), K.C2);
  assert.equal(fnDetailKey(pixels, 430, 452), K.MENU);
  assert.equal(fnDetailKey(pixels, 595, 452), K.ENTER);
  assert.equal(fnDetailKey(pixels, 250, 30), undefined);
});

test('movie recording volume reacts to the two buttons and ignores the meter', () => {
  const pixels = new Uint8ClampedArray();
  assert.deepEqual(audioLevelKey(pixels, 117, 350), { once: K.LEFT });
  assert.deepEqual(audioLevelKey(pixels, 524, 350), { once: K.RIGHT });
  assert.equal(audioLevelKey(pixels, 320, 350), undefined);
  assert.equal(audioLevelKey(pixels, 215, 450), K.C2);
  assert.equal(audioLevelKey(pixels, 595, 450), K.ENTER);
});

test('Fn guide only accepts the visible OK button', () => {
  const pixels = new Uint8ClampedArray();
  assert.equal(guideKey(pixels, 480, 450), undefined);
  assert.equal(guideKey(pixels, 593, 450), K.ENTER);
});

test('white balance adjustment separates each arrow, reset and cancel', () => {
  const pixels = new Uint8ClampedArray();
  assert.deepEqual(whiteBalanceKey(pixels, 154, 212), { once: K.RIGHT });
  assert.equal(fnDetailKey(pixels, 154, 212), undefined);
  for (const [x, y, key] of [
    [368, 263, K.LEFT],
    [584, 263, K.RIGHT],
    [477, 145, K.UP],
    [477, 381, K.DOWN],
    [260, 452, K.C2],
  ]) {
    assert.deepEqual(whiteBalanceShiftKey(pixels, x, y), { once: key });
  }
  assert.equal(whiteBalanceShiftKey(pixels, 477, 263), undefined);
  assert.equal(whiteBalanceShiftKey(pixels, 422, 452), K.MENU);
  assert.equal(whiteBalanceShiftKey(pixels, 592, 452), K.ENTER);
});

test('Creative Look selects a parameter without confirming or changing its value', () => {
  const pixels = frame(159, 350, 67, 56);
  // The black glyph cuts across the highlight in actual firmware frames.
  pixels.fill(0, 363 * 640 * 4, 390 * 640 * 4);
  assert.deepEqual(creativeLookKey(pixels, 288, 371), { once: K.RIGHT });
  assert.equal(creativeAdjustKey(pixels, 120, 375), K.LEFT);
  assert.equal(creativeAdjustKey(pixels, 190, 375), undefined);
  assert.equal(creativeAdjustKey(pixels, 590, 375), K.RIGHT);
  assert.deepEqual(creativeAdjustKey(pixels, 589, 45), { once: K.UP });
  assert.deepEqual(creativeAdjustKey(pixels, 589, 300), { once: K.DOWN });
  assert.equal(creativeAdjustKey(pixels, 48, 210), K.MENU);
});

test('Fn guide distinguishes an empty selection from a visible icon on either row', () => {
  for (const [x, y] of [
    [0, 306],
    [427, 366],
  ]) {
    const pixels = frame(x, y, 106, 59);
    assert.equal(blankFnSelection(pixels, true), false);
    for (let dy = 0; dy < 59; dy++) {
      for (let dx = 0; dx < 106; dx++) pixels.set([170, 51, 0, 255], 4 * ((y + dy) * 640 + x + dx));
    }
    assert.equal(blankFnSelection(pixels, true), true);
    pixels.set([0, 0, 0, 255], 4 * ((y + 30) * 640 + x + 53));
    assert.equal(blankFnSelection(pixels, true), false);
  }
  const values = frame(25, 140, 52, 30);
  assert.equal(blankFnSelection(values, false), true);
  values.set([255, 255, 255, 255], (210 * 640 + 55) * 4);
  assert.equal(blankFnSelection(values, false), false);
});

test('Spot AF taps step between sizes and stop on the selected size', () => {
  const data = frame(0, 0, 0, 0);
  assert.equal(fnDetailKey(data, 380, 357), undefined);
  for (let i = 0; i < 3; i++) {
    data.set(i === 1 ? [221, 85, 51, 255] : [221, 221, 221, 255], (351 * 640 + 277 + 88 * i) * 4);
  }
  assert.equal(fnDetailKey(data, 204, 357), undefined);
  assert.deepEqual(fnDetailKey(data, 292, 357), { once: K.LEFT });
  assert.equal(fnDetailKey(data, 380, 357), undefined);
  assert.deepEqual(fnDetailKey(data, 468, 357), { once: K.RIGHT });
  assert.deepEqual(fnDetailKey(data, 610, 357), { once: K.RIGHT });
});

test('removed SD card remains out across lid closure and reopens with an empty slot', () => {
  const id = 'sd-card';
  let state = openBay({}, id);
  state = changeBay(state, id, 'card');
  assert.deepEqual(state[id].items, ['card']);
  state = changeBay(state, id, 'removed');
  state = changeBay(state, id);
  assert.deepEqual(state[id], { open: false, items: ['removed'] });
  state = openBay(state, id);
  assert.deepEqual(changeBay(state, id, 'card')[id].items, []);
});

test('factory boot waits for the full language selection, not the early scrollbar', () => {
  const pixels = new Uint8ClampedArray(640 * 480 * 4);
  const rect = (x, y, w, h, color) => {
    for (let row = y; row < y + h; row++)
      for (let col = x; col < x + w; col++) pixels.set(color, (row * 640 + col) * 4);
  };
  rect(615, 65, 8, 350, [85, 85, 85, 255]);
  rect(80, 65, 480, 2, [85, 85, 85, 255]);
  assert.equal(languageSelection(pixels), undefined);
  rect(80, 135, 480, 56, [170, 51, 0, 255]);
  for (const top of [65, 135, 205, 275]) rect(300, top + 10, 40, 25, [221, 221, 221, 255]);
  assert.equal(languageSelection(pixels), undefined);
  rect(300, 355, 40, 25, [221, 221, 221, 255]);
  assert.equal(languageSelection(pixels), 135);
});
