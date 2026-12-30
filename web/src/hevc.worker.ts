// This worker owns a short-lived encoder instance and its pthread pool.
// The generated module is only requested for HEIF stills.
interface Encoder {
  HEAPU8: Uint8Array;
  _malloc(n: number): number;
  _free(p: number): void;
  _encode(p: number, w: number, h: number, chroma: number, qp: number): number;
}

const path = new URL('/hevc/encoder.mjs', self.location.origin).href;
let instance: Encoder | undefined;
self.onmessage = async ({ data: { rgba, width, height, chroma, qp } }) => {
  try {
    const enc: Encoder = (instance ??= await (await import(/* @vite-ignore */ path)).default());
    const p = enc._malloc(rgba.byteLength);
    if (!p) throw new Error('HEVC allocation failed');
    try {
      enc.HEAPU8.set(rgba, p);
      const size = enc._encode(p, width, height, chroma, qp);
      if (size <= 0) throw new Error('HEVC encoder returned ' + size);
      const bytes = new Uint8Array(enc.HEAPU8.subarray(p, p + size));
      self.postMessage({ bytes }, { transfer: [bytes.buffer] });
    } finally {
      enc._free(p);
    }
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
