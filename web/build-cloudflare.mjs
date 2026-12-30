import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, openSync, readSync, closeSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { diskPacks, chunkSize } from './src/bootRanges.ts';
import manifest from './firmware-manifest.json' with { type: 'json' };
import { factoryBackup, firmwareFiles } from './firmware-files.mjs';

const disk = firmwareFiles.nflasha15;
const hash = createHash('sha256');
for await (const part of createReadStream(disk)) hash.update(part);
const image = hash.digest('hex');
if (image !== manifest.files.nflasha15.hash) throw new Error('Expected the 2.01 application partition');

const fd = openSync(disk, 'r');
const assets = new Map();
function pack(data) {
  const compressed = gzipSync(data);
  const id = createHash('sha256').update(compressed).digest('hex');
  const url = '/assets/boot-' + id + '.bin';
  assets.set(url, compressed);
  return url;
}
const urls = [];
try {
  for (const chunks of diskPacks(manifest.files.nflasha15.size)) {
    const data = Buffer.alloc(chunks.length * chunkSize);
    chunks.forEach((chunk, i) => {
      const length = Math.min(chunkSize, manifest.files.nflasha15.size - chunk * chunkSize);
      if (readSync(fd, data, i * chunkSize, length, chunk * chunkSize) !== length)
        throw new Error('Incomplete disk read');
    });
    urls.push(pack(data));
  }
} finally {
  closeSync(fd);
}

function verified(name, path) {
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex') !== manifest.files[name].hash)
    throw new Error('Unexpected firmware file: ' + name);
  return bytes;
}

const root = pack(verified('nflasha7', firmwareFiles.nflasha7));
const factory = pack(verified('Backup.bin', factoryBackup));
const support = pack(
  Buffer.concat(
    Object.keys(manifest.files)
      .filter((name) => !['nflasha7', 'nflasha15', 'Backup.bin'].includes(name))
      .map((name) => verified(name, firmwareFiles[name])),
  ),
);
const index = Buffer.from(JSON.stringify({ urls, root, factory, support }));
const indexUrl = '/assets/disk-' + createHash('sha256').update(index).digest('hex') + '.json';
assets.set(indexUrl, index);
process.env.VITE_DISK_INDEX = indexUrl;
await build();
for (const [url, bytes] of assets) writeFileSync('dist' + url, bytes);
