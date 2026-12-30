const bytes = (...values: number[]) => Uint8Array.from(values);
const uint = (n: number) => bytes(n >>> 24, n >>> 16, n >>> 8, n);

function join(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((sum, item) => sum + item.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

// Convert length-prefixed HEVC into 2.01 HEIFLib input. Read the actual
// profile, chroma and sample depths from the SPS before publishing a tile.
export function elementary(width: number, height: number, chroma: number, input: Uint8Array) {
  const view = new DataView(input.buffer, input.byteOffset, input.length);
  const params: Uint8Array[] = [];
  const slices: Uint8Array[] = [];
  for (let at = 0; at < input.length;) {
    const n = view.getUint32(at);
    if (n < 2 || n > input.length - at - 4) throw new Error('Incomplete HEVC NAL');
    const nal = input.subarray(at, at + n + 4);
    const type = (nal[4] >> 1) & 63;
    if (type >= 32 && type <= 34) {
      if (params[type - 32] || nal.length > 65535) throw new Error('Unsupported HEVC parameter set');
      params[type - 32] = nal;
    } else if (type === 19 || type === 20) slices.push(nal);
    at += n + 4;
  }
  if (!params[0] || !params[1] || !params[2] || !slices.length) throw new Error('Incomplete HEVC picture');
  const config = configuration(params[1].subarray(6), width, height, chroma);
  const v = new DataView(config.buffer);
  const frame = join(...slices);
  const data = new Uint8Array(4096);
  const h = new DataView(data.buffer);
  [0, width, height, 1, 1, width, height, 0, 4096].forEach((value, i) => h.setUint32(i * 4, value, true));
  h.setUint32(0x38, frame.length, true);
  params.forEach((nal, i) => {
    h.setUint16(0x3c + i * 4, nal.length, true);
    data[0x3e + i * 4] = 1;
  });
  data[0x18c] = 1;
  data[0x18d] = reverseFields(config[1], [2, 1, 5]);
  h.setUint32(0x190, v.getUint32(2));
  data.set(config.slice(6, 13), 0x194);
  h.setUint16(0x19c, 0xf | ((v.getUint16(13) & 4095) << 4), true);
  for (let i = 15; i <= 18; i++) data[0x19e + i - 15] = reverseFields(config[i], i < 17 ? [6, 2] : [5, 3]);
  h.setUint16(0x1a2, v.getUint16(19), true);
  data[0x1a4] = reverseFields(config[21], [2, 3, 1, 2]);
  // Fsys rounds each range up to a sector group. Include padding in
  // iloc sizes as a valid HEVC filler NAL so the next item stays aligned.
  const padding = (4096 - ((frame.length + params.reduce((n, p) => n + p.length, 0)) % 4096)) % 4096;
  const filler = new Uint8Array(padding && padding < 7 ? padding + 4096 : padding);
  if (padding) {
    h.setUint16(0x1a8, filler.length, true);
    filler.set(uint(filler.length - 4));
    filler.set([0x4c, 1], 4);
    filler.fill(255, 6);
    filler[filler.length - 1] = 128;
  }
  return join(data, ...params, frame, filler);
}

// Single-layer sequence_parameter_set_rbsp, without emulation prevention bytes.
function configuration(sps: Uint8Array, width: number, height: number, chroma: number) {
  const rbsp = sps.filter((value, i) => !(i >= 2 && value === 3 && !sps[i - 1] && !sps[i - 2]));
  if (rbsp.length < 14 || rbsp[0] & 14) throw new Error('Unsupported HEVC sublayers');
  let pos = 13 * 8;
  const bit = () => {
    if (pos >= rbsp.length * 8) throw new Error('Short HEVC SPS');
    return (rbsp[pos >> 3] >> (7 - (pos++ & 7))) & 1;
  };
  const ue = () => {
    let n = 0,
      value = 1;
    while (!bit()) if (++n > 24) throw new Error('Invalid HEVC SPS');
    while (n--) value = value * 2 + bit();
    return value - 1;
  };
  ue(); // SPS id
  const sampling = ue();
  if (sampling !== chroma || (sampling !== 1 && sampling !== 2)) throw new Error('HEVC chroma mismatch');
  let w = ue(),
    h = ue();
  if (bit()) {
    w -= 2 * (ue() + ue());
    h -= (sampling === 1 ? 2 : 1) * (ue() + ue());
  }
  if (w !== width || h !== height || ue() !== 2 || ue() !== 2)
    throw new Error('Expected 10-bit HEVC at sensor size');
  const config = new Uint8Array(22);
  config[0] = 1;
  config.set(rbsp.subarray(1, 13), 1);
  config.set([0xf0, 0, 0xfc, 0xfc | sampling, 0xfa, 0xfa, 0, 0, 15], 13);
  return config;
}
function reverseFields(byte: number, widths: number[]) {
  let bits = 0,
    result = 0;
  for (const width of widths) {
    result |= ((byte >> (8 - bits - width)) & ((1 << width) - 1)) << bits;
    bits += width;
  }
  return result;
}

export async function encodeHeif(canvas: HTMLCanvasElement, chroma: number, quality: number) {
  const worker = new Worker(new URL('./hevc.worker.ts', import.meta.url), { type: 'module' });
  const qp = [15, 20, 25, 30][quality] ?? 20;
  const encode = async (source: HTMLCanvasElement) => {
    const { width, height } = source;
    const rgba = source.getContext('2d')!.getImageData(0, 0, width, height).data;
    const encoded = await new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('HEVC timeout')), 20000);
      worker.onmessage = ({ data }) => {
        clearTimeout(timer);
        if (data.error) reject(new Error(data.error));
        else resolve(data.bytes);
      };
      worker.onerror = (event) => {
        clearTimeout(timer);
        reject(new Error(event.message));
      };
      worker.postMessage({ rgba, width, height, chroma, qp }, [rgba.buffer]);
    });
    return elementary(width, height, chroma, encoded);
  };
  try {
    const main =
      canvas.width > 4096 || canvas.height > 4096 ? await grid(canvas, encode) : await encode(canvas);
    const thumb = document.createElement('canvas');
    thumb.width = 160;
    thumb.height = 112;
    thumb.getContext('2d')!.drawImage(canvas, 0, 0, 160, 112);
    const small = await encode(thumb);
    return join(uint(main.length), main, small);
  } finally {
    worker.terminate();
  }
}
// 2.01 reads one 40-byte descriptor per tile. Keep the parameter
// sets with every tile and let HEIFLib generate the grid and references.
async function grid(canvas: HTMLCanvasElement, encode: (source: HTMLCanvasElement) => Promise<Uint8Array>) {
  const tile = document.createElement('canvas');
  tile.width = Math.ceil(canvas.width / 4) * 2;
  tile.height = Math.ceil(canvas.height / 4) * 2;
  const ctx = tile.getContext('2d', { willReadFrequently: true })!;
  const tiles = [];
  for (let i = 0; i < 4; i++) {
    ctx.drawImage(canvas, -(i % 2) * tile.width, -(i >> 1) * tile.height);
    tiles.push(await encode(tile));
  }
  const header = tiles[0].slice(0, 4096);
  const h = new DataView(header.buffer);
  [canvas.width, canvas.height, 2, 2].forEach((n, i) => h.setUint32(4 + i * 4, n, true));
  h.setUint16(0x1a8, 0, true);
  tiles.forEach((t, i) => {
    const p = new DataView(t.buffer);
    const start = 0x38 + i * 40;
    h.setUint32(start, p.getUint32(0x38, true) + p.getUint16(0x1a8, true), true);
    header.set(t.subarray(0x3c, 0x48), start + 4);
  });
  return join(header, ...tiles.map((t) => t.subarray(4096)));
}
