import fs from 'node:fs';
import { firmwareFiles } from './firmware-files.mjs';
import { defineConfig, type Plugin, lazyPlugins } from 'vite-plus';
import solid from 'vite-plugin-solid';

const routes = new Map(Object.entries(firmwareFiles).map(([name, file]) => ['/fw/' + name, file]));

function firmwareServerPlugin(): Plugin {
  return {
    name: 'sony-a7c2-firmware-server',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');

        const urlPath = (req.url || '').split('?')[0];
        const filePath = routes.get(urlPath);
        if (!filePath) return next();

        if (!fs.existsSync(filePath)) {
          res.statusCode = 404;
          res.end(`Missing firmware file: ${urlPath}`);
          return;
        }

        const stat = fs.statSync(filePath);
        const total = stat.size;
        const etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('ETag', etag);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

        if (req.method === 'HEAD') {
          res.setHeader('Content-Length', String(total));
          res.statusCode = 200;
          res.end();
          return;
        }

        const range = req.headers.range;
        if (range) {
          const match = /^bytes=(\d+)-(\d*)$/.exec(range);
          if (!match) {
            res.statusCode = 416;
            res.setHeader('Content-Range', `bytes */${total}`);
            res.end();
            return;
          }
          const start = Number(match[1]);
          const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
          if (start >= total || start > end) {
            res.statusCode = 416;
            res.setHeader('Content-Range', `bytes */${total}`);
            res.end();
            return;
          }
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
          res.setHeader('Content-Length', String(end - start + 1));
          fs.createReadStream(filePath, { start, end }).pipe(res);
          return;
        }

        res.statusCode = 200;
        res.setHeader('Content-Length', String(total));
        fs.createReadStream(filePath).pipe(res);
      });
    },
  };
}

// A compressed response does not tell its decoded size, which boot progress needs.
const kernelBytes = fs.statSync(new URL('./node_modules/unkernel/dist/unkernel.wasm', import.meta.url)).size;

export default defineConfig({
  define: { __KERNEL_BYTES__: kernelBytes },
  test: { environment: 'node', include: ['tests/*.test.mjs'] },
  plugins: lazyPlugins(() => [solid(), firmwareServerPlugin()]),
  optimizeDeps: {
    exclude: ['unkernel'],
  },
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
});
