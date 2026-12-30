import assert from 'node:assert/strict';
import { test } from 'vite-plus/test';
import { elementary } from '../src/heif.ts';

// 640x480 x265 intra parameter sets followed by a synthetic IDR slice.
function picture(chroma, padding = 0) {
  const prefix = Buffer.from(
    chroma === 1
      ? '0000001740010c01ffff0408000003009da800000300005aba0240000000214201010408000003009da800000300005aa0050201e1365ba4a4c2e6e021a0a008000000064401c0718112'
      : '0000001740010c01ffff0408000003009d2800000300005aba0240000000214201010408000003009d2800000300005ab0050201e1365ba4a4c2e6e021a0a008000000064401c0718112',
    'hex',
  );
  const input = new Uint8Array(4096 - padding);
  input.set(prefix);
  new DataView(input.buffer).setUint32(prefix.length, input.length - prefix.length - 4);
  input.set([40, 1], prefix.length + 4);
  return input;
}

for (const chroma of [1, 2]) {
  test('HEIF descriptors preserve 10-bit HEVC and align chroma format ' + chroma, () => {
    for (const padding of [0, 1, 6, 7, 255]) {
      const input = picture(chroma, padding);
      const saved = input.slice();
      const bytes = elementary(640, 480, chroma, input);
      const view = new DataView(bytes.buffer);
      assert.equal(view.getUint32(4, true), 640);
      assert.equal(view.getUint32(8, true), 480);
      assert.equal(view.getUint32(32, true), 4096);
      assert.equal(view.getUint32(56, true), input.length - 74);
      assert.equal(bytes[0x19f] >> 6, chroma);
      assert.equal(bytes[0x1a0] >> 5, 2);
      assert.equal(bytes[0x1a1] >> 5, 2);
      assert.equal(bytes.length % 4096, 0);
      const filler = view.getUint16(0x1a8, true);
      assert.equal(bytes.length, 4096 + input.length + filler);
      if (filler) {
        assert.ok(filler >= 7);
        assert.equal(view.getUint32(bytes.length - filler), filler - 4);
        assert.equal(bytes[bytes.length - filler + 4] >> 1, 38);
        assert.equal(bytes.at(-1), 128);
      }
      assert.deepEqual(input, saved);
      assert.deepEqual(bytes.subarray(4096, 4096 + input.length), saved);
    }
  });
}

test('incorrect format, dimensions and malformed NALs never reach HEIFLib', () => {
  const input = picture(1);
  assert.throws(() => elementary(640, 480, 2, input));
  assert.throws(() => elementary(640, 482, 1, input));
  assert.throws(() => elementary(640, 480, 1, input.slice(0, -1)));
  assert.throws(() => elementary(640, 480, 1, input.slice(0, 74)));
  input[4] = 0;
  assert.throws(() => elementary(640, 480, 1, input));
});
