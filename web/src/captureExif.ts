// Only used for newly encoded virtual sensor JPEGs. Preserve the browser's
// scan and JFIF segment. Never label a generated image as a physical camera.
export interface Shot {
  timestamp: string;
  width: number;
  height: number;
  shutter: { num: number; den: number };
  iso: number;
  evComp: number;
  apsC: boolean;
  lens?: { name: string; focalMm: number; apertureX100: number };
}

export function captureExif(url: string, shot: Shot) {
  const prefix = 'data:image/jpeg;base64,';
  if (!url.startsWith(prefix)) throw new Error('JPEG encoding failed');
  const start = atob(url.slice(prefix.length, prefix.length + 48));
  if (!start.startsWith('\xff\xd8')) throw new Error('Missing JPEG header');
  const insert = start.startsWith('\xff\xe0', 2) ? 4 + start.charCodeAt(4) * 256 + start.charCodeAt(5) : 2;
  const data = new Uint8Array(640);
  data.set([255, 225, 0, 0, 69, 120, 105, 102, 0, 0]);
  const view = new DataView(data.buffer, 10);
  const u16 = (at: number, v: number) => view.setUint16(at, v, true);
  const u32 = (at: number, v: number) => view.setUint32(at, v, true);
  u16(0, 0x4949);
  u16(2, 42);
  u32(4, 8);
  let directory = 8,
    count = 0,
    tail = 256;
  const entry = (tag: number, type: number, value: number, size = 1) => {
    const pos = directory + 2 + count++ * 12;
    u16(pos, tag);
    u16(pos + 2, type);
    u32(pos + 4, size);
    u32(pos + 8, value);
    u16(directory, count);
  };
  const text = (tag: number, value: string) => {
    const encoded = new TextEncoder().encode(value + '\0');
    entry(tag, 2, tail, encoded.length);
    data.set(encoded, 10 + tail);
    tail += encoded.length + (encoded.length % 2);
  };
  const rational = (tag: number, n: number, d: number, signed = false) => {
    entry(tag, signed ? 10 : 5, tail);
    u32(tail, n);
    u32(tail + 4, d);
    tail += 8;
  };
  const date = shot.timestamp.replaceAll('-', ':');
  text(0x0110, 'Virtual ILCE-7CM2');
  text(0x0131, 'sony-a7c2-web');
  text(0x0132, date);
  entry(0x8769, 4, 64);
  directory = 64;
  count = 0;
  rational(0x829a, shot.shutter.num, shot.shutter.den);
  if (shot.lens) rational(0x829d, shot.lens.apertureX100, 100);
  entry(0x8827, 3, Math.min(65535, shot.iso));
  entry(0x8830, 3, 3);
  entry(0x8833, 4, shot.iso);
  entry(0x9000, 7, 0x32333230, 4);
  text(0x9003, date);
  // Signed ExposureBiasValue in sixths preserves both 1/2 and 1/3 EV.
  rational(0x9204, Math.round(shot.evComp * 6), 6, true);
  if (shot.lens) rational(0x920a, shot.lens.focalMm, 1);
  entry(0xa001, 3, 1);
  entry(0xa002, 4, shot.width);
  entry(0xa003, 4, shot.height);
  if (shot.lens) {
    entry(0xa405, 3, Math.round(shot.lens.focalMm * (shot.apsC ? 1.5 : 1)));
    text(0xa434, shot.lens.name);
  }

  // Align insertion and header size to base64 triplets to avoid decoding
  // and copying a multi-megabyte image on every burst frame.
  const size = 3 * Math.ceil((tail + 10) / 3);
  new DataView(data.buffer).setUint16(2, size - 2);
  const boundary = 3 * Math.ceil(insert / 3);
  const cursor = prefix.length + (boundary * 4) / 3;
  const head = atob(url.slice(prefix.length, cursor));
  return (
    prefix +
    btoa(head.slice(0, insert) + String.fromCharCode(...data.subarray(0, size)) + head.slice(insert)) +
    url.slice(cursor)
  );
}
