import assert from 'node:assert/strict';
import { test } from 'vite-plus/test';
import { PlaybackZoom } from '../src/playbackZoom.ts';

test('playback starts at the captured point and clamps the entire crop inside the photo', () => {
  const zoom = new PlaybackZoom({ x: 0, y: 0.7 });
  assert.deepEqual([zoom.scale, zoom.x, zoom.y], [4, 0.125, 0.7]);
  zoom.move(100, -100);
  assert.deepEqual([zoom.x, zoom.y], [0.875, 0.125]);
  zoom.turn(-50);
  assert.deepEqual([zoom.scale, zoom.x, zoom.y], [1, 0.5, 0.5]);
});

test('zoom is reversible and bounded, and panning is relative to the visible region', () => {
  const zoom = new PlaybackZoom();
  zoom.turn(2);
  zoom.move(1, -1);
  assert.deepEqual([zoom.scale, zoom.x, zoom.y], [8, 0.525, 0.475]);
  zoom.turn(-2);
  assert.equal(zoom.scale, 4);
  zoom.turn(99);
  assert.equal(zoom.scale, 16);
});
