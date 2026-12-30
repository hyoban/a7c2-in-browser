// Only edit the standard XMP APP1 segment. Preserve EXIF, ICC, embedded
// thumbnails and all scan bytes exactly. Never parse image data as XML.
const header = 'http://ns.adobe.com/xap/1.0/\0';
const xmp = 'http://ns.adobe.com/xap/1.0/';
const rdf = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const encoder = new TextEncoder();

function locate(bytes: Uint8Array) {
  if (bytes[0] !== 255 || bytes[1] !== 216) return;
  let insert = 2;
  for (let pos = 2; pos + 3 < bytes.length;) {
    if (bytes[pos] !== 255) return;
    const marker = bytes[pos + 1];
    if (marker === 255) {
      pos++;
      continue;
    }
    if (marker === 218 || marker === 217) return { start: insert, end: insert, xml: '' };
    const length = bytes[pos + 2] * 256 + bytes[pos + 3];
    const end = pos + 2 + length;
    if (length < 2 || end > bytes.length) return;
    if (
      marker === 225 &&
      length >= header.length + 2 &&
      new TextDecoder().decode(bytes.subarray(pos + 4, pos + 4 + header.length)) === header
    ) {
      const xml = new TextDecoder().decode(bytes.subarray(pos + 4 + header.length, end));
      return { start: pos, end, xml };
    }
    if (marker === 224 || marker === 225) insert = end;
    pos = end;
  }
}

function description(xml: string) {
  if (!xml || /<!DOCTYPE/i.test(xml)) return;
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) return;
  const nodes = [...doc.getElementsByTagNameNS(rdf, 'Description')];
  return (
    nodes.find(
      (node) => node.hasAttributeNS(xmp, 'Rating') || node.getElementsByTagNameNS(xmp, 'Rating').length,
    ) ?? nodes[0]
  );
}

export function jpegRating(bytes: Uint8Array) {
  const node = description(locate(bytes)?.xml ?? '');
  const value =
    node?.getAttributeNS(xmp, 'Rating') ?? node?.getElementsByTagNameNS(xmp, 'Rating')[0]?.textContent;
  return value && /^[0-5]$/.test(value.trim()) ? Number(value) : undefined;
}

export function ratedJpeg(bytes: Uint8Array, stars: number) {
  if (!Number.isInteger(stars) || stars < 0 || stars > 5) return;
  const packet = locate(bytes);
  if (!packet) return;
  const { start, end } = packet;
  let xml = packet.xml;
  if (start !== end) {
    const node = description(xml);
    if (!node) return;
    const element = node.getElementsByTagNameNS(xmp, 'Rating')[0];
    if (element) element.textContent = String(stars);
    if (!element || node.hasAttributeNS(xmp, 'Rating')) node.setAttributeNS(xmp, 'xmp:Rating', String(stars));
    xml = new XMLSerializer().serializeToString(node.ownerDocument);
  } else {
    xml = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="${rdf}"><rdf:Description rdf:about="" xmlns:xmp="${xmp}" xmp:Rating="${stars}"/></rdf:RDF></x:xmpmeta>`;
  }
  const payload = encoder.encode(header + xml);
  const length = 2 + payload.length;
  if (length > 65535) return;
  const out = new Uint8Array(bytes.length - (end - start) + 2 + length);
  out.set(bytes.subarray(0, start));
  out.set([255, 225, length >> 8, length & 255], start);
  out.set(payload, start + 4);
  out.set(bytes.subarray(end), start + 2 + length);
  return out;
}
