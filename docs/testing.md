# Testing

Run commands from the repository root. Use Node.js 24.20 or later in the 24.x line and a C11 compiler (`cc`) for the RAW codec tests. Install with `pnpm install --frozen-lockfile`. The root `packageManager` field pins pnpm 12.31.0. Commit the shared `pnpm-lock.yaml` at the root.

| Command                 | What it checks                                                |
| ----------------------- | ------------------------------------------------------------- |
| `pnpm exec vp check`    | Workspace formatting, lint rules and type checks              |
| `pnpm test`             | Unit tests in the web package using the bundled Vitest        |
| `pnpm build`            | Viewer production build                                       |
| `pnpm check`            | All three checks above plus the existing `tsc --noEmit` check |
| `pnpm build:cloudflare` | Full [static firmware build](deployment.md) with local assets |

Use `pnpm --filter web run <script>` to target the application directly. The workspace catalog pins Vite+ and its bundled tool versions. The workspace override keeps the Solid JSX compiler's transitive `parse5` dependency at 8.1.1 until the compiler accepts it directly.

[CI](../.github/workflows/ci.yml) runs `pnpm check` on pull requests and pushes to `main`. Browser and firmware tests run locally.

## Browser tests

Start the viewer with `pnpm dev`. Install Chrome and run these commands in another terminal at the repository root. The web package includes `playwright-core`.

```sh
node web/tests/viewer.browser.mjs http://127.0.0.1:5173
node web/tests/storage.browser.mjs http://127.0.0.1:5173
node web/tests/sensor.browser.mjs http://127.0.0.1:5173
```

The viewer test covers idle rendering, lens controls, mobile layout and deferred boot. Storage tests exercise backup validation, gallery migration and recovery. The sensor test compares crops using a synthetic stream. These tests run without a Sony firmware extraction.

## Firmware tests

To check a first boot with no saved settings, rebuild the shims and start Vite with v2.01. Run `node web/tests/factory.browser.mjs http://127.0.0.1:5173` from the repository root. The test reports milliseconds from the power request to the first displayed frame, checks all five language labels and the highlight on that frame and navigates to the next setup screen.

For the optional Chrome smoke test, start Vite with rebuilt shims, then run the following from the repository root. Use an exported v2.01 backup with setup complete, single drive and the default Fn layout. The test uses a temporary browser profile.

```bash
node web/tests/guest.browser.mjs /path/to/Backup.bin http://127.0.0.1:5173
```

Set `TEST_SELF_TIMER=1` with the default 10-second timer to check cancellation and a completed two-second exposure. Set `TEST_PHYSICAL=1` for a half-press and drag on the shutter mesh, or `TEST_WRITE_FAILURE=1` to exercise Fsys failure, reload and retry. Add `TEST_SLOT=1` to remove the card, close the cover, boot without a card and reinsert it. Use a full-frame 3:2 L backup with `TEST_LARGE=1` for 33M JPEG, `TEST_RAW=only` for RAW or `TEST_RAW=pair` for RAW & JPEG. Set `TEST_RAW_TYPE` to match the backup (0 uncompressed by default, 2/3/4 lossless L/M/S, 5 compressed). For 33M HEIF set `TEST_HEIF=large`, or use `TEST_HEIF=small TEST_RAW=pair TEST_RAW_TYPE=5` for an S-size HEIF with compressed RAW. The tests check the chroma format and both sample depths in the HIF configuration records. Add `TEST_HEIF_CHROMA=2` for a 4:2:2 backup (default 4:2:0). Use `TEST_NO_HEVC=1 TEST_LARGE=1` with the large HEIF backup to check JPEG fallback. Each run verifies playback after restarting the guest and returning to live view.
