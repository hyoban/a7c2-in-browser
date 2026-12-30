# Third-party components

The [MIT License](LICENSE) covers the original code in this repository. The following components have their own terms.

| Component            | Use                                                                        | Source and notices                                                                                                                                                                    |
| -------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SolidJS and Three.js | Interface and 3D rendering                                                 | [SolidJS](https://github.com/solidjs/solid) and [Three.js](https://github.com/mrdoob/three.js), both MIT                                                                              |
| unkernel             | Linux runtime and WebAssembly kernel                                       | [Upstream](https://github.com/pithings/unkernel). MIT and GPL-2.0-only. The pinned npm package includes `LICENSE`, `LICENSE-MIT` and `THIRD-PARTY.md` in `web/node_modules/unkernel/` |
| a7c2-qemu            | Runtime research and external sources linked when building the ARM64 shims | [Upstream](https://github.com/chocotan/a7c2-qemu). MIT notice below                                                                                                                   |
| x265                 | Optional HEVC encoding                                                     | GPL-2.0-or-later, which also applies to the compiled encoder. [Build script](scripts/build-hevc.sh). The generated bundle contains `COPYING` and `source.tar.gz`                      |
| Sony ILCE-7CM2       | Firmware, factory settings, fonts and other camera resources               | Supplied separately. These files are excluded from Git                                                                                                                                |

The [interactive α7R II manual](https://camera.pengzhe.ng/a7r2/parts/shoe-cap) inspired the controls. [Model references](MODEL_REFERENCES.md) identify the hardware photographs used for visual checks.

Review the notices and corresponding sources of the components you distribute, including the kernel and optional encoder. The [static deployment](docs/deployment.md) includes files that a source checkout does not contain.

## a7c2-qemu

MIT License

Copyright (c) 2026 chocotan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
