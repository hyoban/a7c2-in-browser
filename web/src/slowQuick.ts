// One keyframe-led VP8 cluster per second. Explicit timestamps let S&Q
// preserve frame order and change duration without recording a microphone.
const bytes = (...values: number[]) => Uint8Array.from(values);
const uint = (value: number) => bytes(value >>> 24, value >>> 16, value >>> 8, value);
function element(id: number, data: Uint8Array) {
  const tag = uint(id);
  const key = tag.subarray(tag.findIndex((x) => x !== 0));
  if (data.length >= 0x0fffffff) throw new Error('Oversize WebM element');
  return join([key, uint(0x10000000 + data.length), data]);
}
function join(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
const group = (id: number, ...parts: Uint8Array[]) => element(id, join(parts));
const text = (id: number, value: string) => element(id, new TextEncoder().encode(value));

export function slowQuickEncoder(canvas: HTMLCanvasElement, playback: number) {
  const { width, height } = canvas;
  const clusters: Uint8Array<ArrayBuffer>[] = [];
  let blocks: Uint8Array[] = [];
  let count = 0,
    start = 0,
    failed = false;
  const flush = () => {
    if (blocks.length) clusters.push(group(0x1f43b675, element(0xe7, uint(start)), ...blocks));
    blocks = [];
  };
  const encoder = new VideoEncoder({
    error: () => {
      failed = true;
    },
    output(chunk) {
      const ms = Math.round(chunk.timestamp / 1000);
      if (chunk.type === 'key') {
        flush();
        start = ms;
      }
      const data = new Uint8Array(chunk.byteLength + 4);
      data.set([0x81, (ms - start) >> 8, (ms - start) & 255, chunk.type === 'key' ? 128 : 0]);
      chunk.copyTo(data.subarray(4));
      blocks.push(element(0xa3, data));
    },
  });
  try {
    encoder.configure({ codec: 'vp8', width, height, framerate: playback, bitrate: 4_000_000 });
  } catch (error) {
    encoder.close();
    throw error;
  }
  return {
    capture() {
      if (failed) throw new Error('VP8 encoding failed');
      if (encoder.encodeQueueSize > 6) return;
      const frame = new VideoFrame(canvas, { timestamp: Math.round((count * 1e6) / playback) });
      try {
        encoder.encode(frame, { keyFrame: count % playback === 0 });
        count++;
      } finally {
        frame.close();
      }
    },
    async finish() {
      try {
        await encoder.flush();
        if (failed || !count) return null;
        flush();
        const length = new Uint8Array(8);
        new DataView(length.buffer).setFloat64(0, (count * 1000) / playback);
        const header = group(
          0x1a45dfa3,
          element(0x4286, bytes(1)),
          element(0x42f7, bytes(1)),
          element(0x42f2, bytes(4)),
          element(0x42f3, bytes(8)),
          text(0x4282, 'webm'),
          element(0x4287, bytes(2)),
          element(0x4285, bytes(2)),
        );
        const info = group(
          0x1549a966,
          element(0x2ad7b1, uint(1_000_000)),
          element(0x4489, length),
          text(0x4d80, 'Virtual camera'),
          text(0x5741, 'Virtual camera'),
        );
        const tracks = group(
          0x1654ae6b,
          group(
            0xae,
            element(0xd7, bytes(1)),
            element(0x73c5, bytes(1)),
            element(0x83, bytes(1)),
            text(0x86, 'V_VP8'),
            element(0x23e383, uint(Math.round(1e9 / playback))),
            group(0xe0, element(0xb0, uint(width)), element(0xba, uint(height))),
          ),
        );
        return new Blob([header, bytes(0x18, 0x53, 0x80, 0x67, 0xff), info, tracks, ...clusters], {
          type: 'video/webm',
        });
      } finally {
        if (encoder.state !== 'closed') encoder.close();
      }
    },
  };
}
