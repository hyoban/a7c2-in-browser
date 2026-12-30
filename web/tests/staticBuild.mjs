// After pnpm build:cloudflare, reconstruct the entire disk through the
// actual browser reader, including scattered boot pages and the final tail.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import manifest from '../firmware-manifest.json' with { type: 'json' };
import { staticDisk } from '../src/staticDisk.ts';

const file = readdirSync('dist/assets').find((name) => name.startsWith('disk-'));
const index = JSON.parse(readFileSync('dist/assets/' + file));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
function unpack(url) {
  const compressed = readFileSync('dist' + url);
  assert.equal(url, '/assets/boot-' + digest(compressed) + '.bin');
  return gunzipSync(compressed);
}
const { size, hash } = manifest.files.nflasha15;
const disk = staticDisk(size, index.urls, async (url, expected) => {
  const data = unpack(url);
  assert.equal(data.length, expected);
  return data;
});
const result = createHash('sha256');
const stride = 1024 * 1024 - 23;
for (let offset = 0; offset < size; offset += stride) {
  result.update(await disk.read(offset, Math.min(stride, size - offset)));
}
assert.equal(result.digest('hex'), hash);
assert.equal(digest(unpack(index.root)), manifest.files.nflasha7.hash);
assert.equal(digest(unpack(index.factory)), manifest.files['Backup.bin'].hash);
const support = unpack(index.support);
let offset = 0;
for (const [name, info] of Object.entries(manifest.files)) {
  if (['nflasha7', 'nflasha15', 'Backup.bin'].includes(name)) continue;
  assert.equal(digest(support.subarray(offset, offset + info.size)), info.hash, name);
  offset += info.size;
}
assert.equal(offset, support.length);
console.log('Verified both partitions, factory settings and support files');
