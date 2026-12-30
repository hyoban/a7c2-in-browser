import { test } from 'vite-plus/test';
import assert from 'node:assert/strict';
import { playbackHistogram } from '../src/histogram.ts';

test('the playback graphs count luminance and RGB separately, including clipped highlights', () => {
  const channels = playbackHistogram(
    new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]),
  );
  for (const channel of channels)
    assert.equal(
      channel.reduce((a, b) => a + b),
      4,
    );
  for (const bin of [38, 74, 14, 127]) assert.equal(channels[0][bin], 1);
  for (const channel of channels.slice(1)) {
    assert.equal(channel[0], 2);
    assert.equal(channel[127], 2);
  }
});
