import { test } from 'vite-plus/test';
import assert from 'node:assert/strict';
import { layoutColumn } from '../src/calloutLayout.ts';

function label(id, sx, sy) {
  return { id, sx, sy, ly: sy, isRight: true, isSel: false };
}

test('a single label stays within the viewport even if its anchor is at the edge', () => {
  for (const [y, expected] of [
    [0, 28],
    [400, 356],
  ]) {
    const item = label('menu', 600, y);
    layoutColumn([item], 800, 400, 0, false);
    assert.equal(item.ly, expected);
    assert.equal(item.sy, y);
  }
});

test('dense labels share the available height without overlap', () => {
  const items = Array.from({ length: 6 }, (_, i) => label(String(i), 640, 140));
  layoutColumn(items, 800, 172, 0, false);
  assert.deepEqual(
    items.map((item) => item.ly),
    [28, 48, 68, 88, 108, 128],
  );
});

test('a top view routes the mode dial above the shutter', () => {
  const mode = label('mode-dial', 500, 190);
  const shutter = label('shutter', 680, 155);
  layoutColumn([mode, shutter], 800, 400, 0.8, false);
  assert.ok(mode.ly <= shutter.ly - 42);
});

test('narrow lens views leave the barrel clear', () => {
  const items = [label('switch', 215, 300), label('focus', 245, 290)];
  layoutColumn(items, 375, 600, 0, true);
  assert.deepEqual(
    items.map((item) => [item.id, item.ly]),
    [
      ['focus', 126],
      ['switch', 474],
    ],
  );
});
