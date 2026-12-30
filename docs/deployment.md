# Cloudflare deployment

[Launch the camera](https://a7c2.hyoban.cc) in a desktop browser with WebAssembly JSPI. Cloudflare Workers Static Assets serves the complete site. There is no server-side script, R2 binding or public `/fw/` endpoint. That path is only used by the local Vite development server.

The viewer loads first. When the camera powers on, the browser fetches an immutable disk index and compressed startup files. The virtual disk maps 128 KiB pages to content-addressed gzip files. It prefetches common boot pages, then reads the other packs on demand. A restored browser skips the factory settings pack. Settings and photos stay in IndexedDB.

The production build includes **publicly downloadable firmware**. Only publish files you have permission to distribute. The build reads the 2.01 multilingual factory settings from the original extraction, never a browser export or `shim/Backup.bin`. Keep the generated assets out of Git. If rebuilding the ARM64 shims, update their size and SHA-256 entries in `web/firmware-manifest.json` to match the new binaries.

Use Node.js 24.20 or later in the 24.x line and Wrangler 4. Prepare the [firmware and HEVC files](firmware.md) first. Check the Worker name and custom domain in [wrangler.jsonc](../web/wrangler.jsonc) before deploying to your own account. Change the `og:url` and `og:image` addresses in [index.html](../web/index.html) to match your domain. The following commands run from the repository root after dependency installation.

```bash
pnpm typecheck && pnpm test && pnpm build:cloudflare
cd web
node tests/staticBuild.mjs
wrangler deploy
```

Keep the cross-origin isolation headers in `public/_headers`. Only hashed assets get the long-lived cache policy.
