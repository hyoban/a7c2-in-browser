# @hyoban/a7c2-model

A Three.js model of the Sony α7C II, built entirely in code. It includes four E-mount lenses, a fold-out LCD, moving dials and buttons, opening compartments, an exploded view, and line-art and studio materials. [See it running](https://a7c2.hyoban.cc).

The package contains the model only. It does not include Sony firmware or the camera's menus.

## Install

```sh
npm install @hyoban/a7c2-model three
```

TypeScript projects also need `@types/three`. The package is ESM only and needs a browser, because it draws its textures on a canvas. It is developed against Three.js 0.174.

## Use

```ts
import * as THREE from 'three';
import { buildA7C2Model, createStudioEnvironment } from '@hyoban/a7c2-model';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf7f7f8);
scene.environment = createStudioEnvironment(renderer).texture;
scene.add(new THREE.HemisphereLight(0xffffff, 0xe5edff, 1.1));

const camera = new THREE.PerspectiveCamera(26, innerWidth / innerHeight, 0.2, 140);
camera.position.set(-18, 10, 32);
camera.lookAt(0, 0, 0);

// Whatever you draw here appears on the camera's LCD.
const lcd = document.createElement('canvas');
lcd.width = 960;
lcd.height = 640;

const model = buildA7C2Model(lcd);
model.setRenderStyle('studio');
model.setColorway('silver');
model.setLens('fe40g');
scene.add(model.root);

renderer.setAnimationLoop(() => {
  model.tickAnimations();
  renderer.render(scene, camera);
});
```

One scene unit is 10 mm. After drawing on the LCD canvas, set `model.lcdTexture.needsUpdate = true`.

## Control the model

| Method                                  | Effect                                                     |
| --------------------------------------- | ---------------------------------------------------------- |
| `setRenderStyle('lineart' \| 'studio')` | Switch materials                                           |
| `setColorway('silver' \| 'black')`      | Change the body color                                      |
| `setLens(id)`                           | Mount `fe2070g`, `fe40g`, `fe2470gm2` or `fe50gm`          |
| `setLensAttached(attached, capped)`     | Remove the lens and optionally fit the body cap            |
| `setLensSettings(settings)`             | Set zoom, focus, aperture, hood and filter                 |
| `setLcdPose(open, swivel)`              | Move the LCD. Angles are in radians and `open` is negative |
| `setExplode(amount)`                    | Separate the parts, from 0 to 1                            |
| `setPowerOn(on)`                        | Move the power switch and wake the finder                  |
| `setBays(state)`                        | Open compartments. Build the state with `changeBay`        |
| `turnEncoder(dial, steps)`              | Turn a dial                                                |
| `triggerButtonPress(meshOrKeyCode)`     | Animate a button. Key codes are in `SONY_KEY`              |

`tickAnimations()` returns `true` while something is still moving, so you can stop rendering when it returns `false`. For picking, raycast against `model.interactiveTargets`. `dialGesture` turns pointer movement into dial steps.

For the full line-art look, call `createTechnicalDrawing(renderer, camera)` and use its `render(scene, dark)` in place of `renderer.render`.

Labels are either a string or a `[Chinese, English]` pair.

## License

MIT. This independent project is not affiliated with, authorized or endorsed by Sony. Sony and α are trademarks of Sony Group Corporation.
