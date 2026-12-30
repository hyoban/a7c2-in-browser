import manifest from '../firmware-manifest.json';
import { staticDisk } from './staticDisk';
import type { ReportProgress } from './bootProgress';
import { chunkSize, ranges } from './bootRanges';
// Keep the VM and its filesystem implementation out of the model viewer.
import {
  BaseDisk,
  HttpBase,
  MemoryFs,
  bundledKernelUrl,
  loadKernelModule,
  type FsOpenFlags,
  type FsFile,
} from 'unkernel/web';
import setupScript from './guestSetup.sh?raw';
import { SdImage } from './sdImage';

declare const __KERNEL_BYTES__: number;

export { setupScript };
export { createKernel, MemoryFs } from 'unkernel/web';

// Seekable output for the guest writer. Keep large transfers out of
// MemoryFs, which would copy the growing file on repeated appends.
class RawOutput {
  private data = new Uint8Array(0);
  private size = 0;

  getattr() {
    return { type: 'file' as const, size: this.size, mode: 0o600 };
  }
  read(offset: number, length: number) {
    return this.data.slice(offset, Math.min(this.size, offset + length));
  }
  write(offset: number, bytes: Uint8Array) {
    const end = offset + bytes.length;
    if (offset < 0 || offset > this.size || end > 160 * 1024 * 1024) throw new Error('Invalid RAW write');
    if (end > this.data.length) {
      const next = new Uint8Array(
        Math.min(160 * 1024 * 1024, Math.max(end, this.data.length * 2, 1024 * 1024)),
      );
      next.set(this.data);
      this.data = next;
    }
    this.data.set(bytes, offset);
    this.size = Math.max(end, this.size);
    return bytes.length;
  }
}

export class CameraHostFs extends MemoryFs {
  rawOutput = new RawOutput();
  readonly image = new SdImage();

  constructor() {
    super();
    this.writeFile('/arw_output', new Uint8Array(0));
    this.writeFile('/card.img', new Uint8Array(0));
  }

  resetRaw() {
    this.rawOutput = new RawOutput();
  }

  override getattr(path: string) {
    if (path === '/arw_output') return this.rawOutput.getattr();
    return path === '/card.img' ? this.image.getattr() : super.getattr(path);
  }

  override open(path: string, flags: FsOpenFlags): FsFile {
    if (path === '/arw_output') return this.rawOutput;
    return path === '/card.img' ? this.image : super.open(path, flags);
  }
}

interface DiskIndex {
  urls: string[];
  root: string;
  support: string;
  factory: string;
}

// A transient CDN failure can retry the same immutable static file. No
// production request ever falls back to the development /fw server.
async function fetchStatic<T>(url: string, decode: (response: Response) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, {
        cache: attempt ? 'reload' : 'default',
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error('Firmware asset HTTP ' + response.status);
      return await decode(response);
    } catch (error) {
      if (attempt) throw error;
    }
  }
}

function unpack(url: string, expected: number, onBytes?: (count: number) => void) {
  let seen = 0;
  return fetchStatic(url, async (response) => {
    if (!response.body) throw new Error('Missing boot pack');
    // A retry starts the file again.
    onBytes?.(-seen);
    seen = 0;
    const stream = response.body.pipeThrough(new DecompressionStream('gzip')).pipeThrough(
      new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
        transform(chunk, controller) {
          seen += chunk.length;
          onBytes?.(chunk.length);
          controller.enqueue(chunk);
        },
      }),
    );
    const data = new Uint8Array(await new Response(stream).arrayBuffer());
    if (data.length !== expected) throw new Error('Truncated boot pack');
    return data;
  });
}

async function openRoot(onBytes: (count: number) => void, packed?: DiskIndex) {
  if (packed) {
    const bytes = await unpack(packed.root, manifest.files.nflasha7.size, onBytes);
    return { size: bytes.length, read: (off: number, len: number) => bytes.subarray(off, off + len) };
  }
  const disk = await HttpBase.open('/fw/nflasha7', { prefetch: 5 * 1024 * 1024, cacheTurns: true });
  onBytes(manifest.files.nflasha7.size);
  return disk;
}

// Compile concurrently with the guest file downloads. Reuse code only,
// never a running kernel, disk overlay or guest memory across boots.
let compiled: WebAssembly.Module | undefined;
function loadKernel(onBytes: (count: number) => void) {
  let seen = 0;
  return loadKernelModule(bundledKernelUrl, {
    onProgress: ({ loaded }) => {
      onBytes(loaded - seen);
      seen = loaded;
    },
  });
}

async function bootResources(
  onBytes: (count: number) => void,
  onSystem?: ReportProgress,
  packed?: DiskIndex,
) {
  const [kernel, root, usr] = await Promise.all([
    compiled ? Promise.resolve(compiled) : loadKernel(onBytes),
    openRoot(onBytes, packed),
    packed
      ? Promise.resolve(staticDisk(manifest.files.nflasha15.size, packed.urls, unpack, onSystem))
      : openApplications(onSystem),
  ]);
  compiled = kernel;
  return { kernel, disks: [new BaseDisk(root), new BaseDisk(usr)] };
}

async function openApplications(onSystem?: ReportProgress) {
  const disk = await HttpBase.open('/fw/nflasha15', { chunkSize, readAhead: false, cacheTurns: true });
  if (disk.size !== 770030592) return disk;
  const uuid = await disk.read(1024 + 104, 16);
  if (
    Array.from(uuid, (byte) => byte.toString(16).padStart(2, '0')).join('') !==
    'e2e90637af7c4839b709f7561a55368f'
  )
    return disk;
  // Leave connections for demand reads and never block boot on prefetch.
  let next = 0;
  let warmed = 0;
  const warm = async () => {
    while (next < ranges.length) {
      const [first, count] = ranges[next++];
      await disk.read(first * chunkSize, count * chunkSize);
      onSystem?.(++warmed, ranges.length);
    }
  };
  for (let i = 0; i < 3; i++)
    void warm().catch(() => {
      next = ranges.length;
    });
  return disk;
}

function totalSize(files: [string, { size: number }][]) {
  return files.reduce((sum, [, file]) => sum + file.size, 0);
}

async function loadFiles(
  files: [string, { size: number }][],
  onBytes: (count: number) => void,
  url?: string,
) {
  if (url) {
    const bytes = await unpack(url, totalSize(files), onBytes);
    let offset = 0;
    return files.map(([name, file]) => {
      const start = offset;
      offset += file.size;
      return [name, bytes.subarray(start, offset)] as const;
    });
  }
  return Promise.all(
    files.map(async ([name]) => {
      const resp = await fetch('/fw/' + name, { cache: 'no-store' });
      if (!resp.ok) throw new Error('Failed to fetch /fw/' + name + ': ' + resp.status);
      const bytes = new Uint8Array(await resp.arrayBuffer());
      onBytes(bytes.length);
      return [name, bytes] as const;
    }),
  );
}

// Keep the factory image off the network when restoring saved settings.
// The camera system keeps loading in the background after this resolves.
export async function prepareGuest(backup?: Uint8Array, onFiles?: ReportProgress, onSystem?: ReportProgress) {
  const packed = import.meta.env.VITE_DISK_INDEX
    ? await fetchStatic<DiskIndex>(import.meta.env.VITE_DISK_INDEX, (response) => response.json())
    : undefined;
  const support = Object.entries(manifest.files).filter(
    ([name]) => !['nflasha7', 'nflasha15', 'Backup.bin'].includes(name),
  );
  const settings: [string, { size: number }][] = backup ? [] : [['Backup.bin', manifest.files['Backup.bin']]];
  const total =
    (compiled ? 0 : __KERNEL_BYTES__) +
    manifest.files.nflasha7.size +
    totalSize(support) +
    totalSize(settings);
  let done = 0;
  const onBytes = (count: number) => {
    done += count;
    onFiles?.(done, total);
  };
  const [{ kernel, disks }, shimBuffers, factory] = await Promise.all([
    bootResources(onBytes, onSystem, packed),
    loadFiles(support, onBytes, packed?.support),
    backup ? [] : loadFiles(settings, onBytes, packed?.factory),
  ]);

  const hostFs = new CameraHostFs();
  for (const [name, bytes] of [...shimBuffers, ...factory]) hostFs.writeFile('/' + name, bytes);
  if (backup) hostFs.writeFile('/Backup.bin', backup);
  return { hostFs, kernel, disks, backupBytes: backup ?? hostFs.readFile('/Backup.bin') };
}
