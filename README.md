# Sony α7C II in the browser

[Open the camera](https://a7c2.hyoban.cc) · [Controls](docs/camera.md) · [Firmware setup](docs/firmware.md) · [Implementation notes](docs/architecture.md)

Explore the α7C II in 3D, turn the dials and use the camera’s own menus. The viewer starts with the FE 20–70mm F4 G. Switch between line art and studio lighting, inspect the lens mount or fold out the color LCD. The interface comes in English and Chinese and follows your system’s light or dark appearance.

The hosted demo runs Sony ILCE-7CM2 firmware 2.01 inside the browser. SolidJS and Three.js handle the interface and model. A WebAssembly Linux runtime runs the firmware. The browser supplies virtual hardware, including the sensor and SD card. Settings and photos stay in this browser’s IndexedDB. Webcam input is optional.

## References

- [pengzhe.ng · α7R II](https://camera.pengzhe.ng/a7r2/parts/shoe-cap) inspired the 3D manual and interactive camera controls.
- [pithings/unkernel](https://github.com/pithings/unkernel) provides the Linux runtime for the browser.
- [chocotan/a7c2-qemu](https://github.com/chocotan/a7c2-qemu) demonstrates how to run the original α7C II firmware on Linux with QEMU.

## Run the 3D viewer

Use Node.js 24.20 or later in the 24.x line and pnpm 12.31.0. The repository root owns the workspace and lockfile. The `web` package contains the Vite+ application. [`packages/a7c2-model`](packages/a7c2-model/README.md) contains the Three.js model, published as `@hyoban/a7c2-model`. From the root, run

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost](http://127.0.0.1:5173/). You can rotate the camera, inspect parts and operate the mechanical controls with a clean checkout. Powering on the camera requires [local firmware and shims](docs/firmware.md) and a desktop browser with WebAssembly JSPI. The repository excludes Sony firmware, fonts, settings dumps and compiled libraries.

## Try the camera

| Action          | Control                                                                                                           |
| --------------- | ----------------------------------------------------------------------------------------------------------------- |
| Power on        | Slide the power switch or tap the LCD                                                                             |
| Finish setup    | Use the rear wheel and center button, or the arrow keys and Enter. Press C2 or Delete at the Creators’ App prompt |
| Focus and shoot | Hold the shutter halfway, then drag down to take a photo. Space also takes a photo                                |
| Change settings | Press Fn for the quick menu or MENU for the full menu                                                             |
| Review photos   | Press playback, then AF-ON to magnify or Down for thumbnails                                                      |

The sensor, optics and some sounds are simulated. The [camera guide](docs/camera.md) explains which operations run in the firmware and where the simulation has limits.

## Development

Run `pnpm check` at the repository root with a C11 compiler installed. Run individual package commands with `pnpm --filter web run <script>`. See [testing](docs/testing.md) for browser coverage, [model references](MODEL_REFERENCES.md) for the physical details and [contributing](CONTRIBUTING.md) for patch guidelines.

A normal build creates the viewer. The [Cloudflare build](docs/deployment.md) also packages firmware for public download. Review the files and [third-party notices](THIRD_PARTY.md) before publishing.

## License

The original code is available under the [MIT License](LICENSE). Bundled and linked components keep their own terms, including GPL-2.0 for the Linux runtime and the optional HEVC encoder. See [third-party notices](THIRD_PARTY.md).

This independent project is not affiliated with, authorized or endorsed by Sony. Sony and α are trademarks of Sony Group Corporation. The MIT License does not cover Sony firmware, fonts or other Sony material.
