import { dialAngles, type Dial } from './dialGesture';
import { BAY_X, BAY_Z, HINGE_X, cutBatteryWell, batteryCover, batteryTravel } from './batteryGeometry';
import { SHOE, shoeTravel, shoeRails, contactBank } from './shoeGeometry';
import { finderDisplay } from './finderDisplay';
import { MOUNT_CONTACTS, unlockAngle } from './mountLayout';
import { LCD_HINGE } from './lcdPose';
import { rearPrint } from './rearLegends';
import { SONY_KEY } from './sonyKeys';
import {
  taperShoulder,
  projectPaint,
  alphaBadge,
  thumbCushion,
  eyecup,
  bayonetLands,
  bayonetFlange,
  releasePaddle,
  turnedSteel,
  openChassis,
  lightWell,
  gripSkin,
  buttonCap,
} from './bodyGeometry';
import {
  baseLabel,
  createModelMaterials,
  dialFace,
  makeLabelPlane,
  makeLensFrontTexture,
  makeSensorTexture,
} from './modelMaterials';
import { rearWheel, diamondRim, flutedWheel } from './dialGeometry';
import { BAYS, type Bay, type BayState } from './compartments';
import * as THREE from 'three';
import {
  ribbedBand,
  barrelScale,
  autoIrisAngle,
  apertureAngle as irisTurn,
  zoomAngle,
  OPTICAL_GROUPS,
  glassElement,
  HOUSINGS,
  outerBarrel,
  revolved,
  makeIris,
  hoodShell,
  zoomExtension,
} from './lensGeometry';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { DEFAULT_LENS, LENS_SPECS, type LensId } from './lenses';
import type { Copy } from './copy';
import { displayAlpha } from './technicalDrawing';

const EXPLODE_OFFSETS: Record<string, [number, number, number]> = {
  'e-mount': [0, 0, 2.8],
  sensor: [0, 0, 2.88],
  grip: [-2.4, 0, 1.2],
  'top-plate': [0, 1.8, 0],
  'mode-dial': [-1.2, 2.6, -0.2],
  evf: [2.0, 1.4, -1.6],
  lcd: [1.4, 0, -2.6],
  'rear-controls': [-2.0, 0, -2.0],
  ports: [2.4, -0.5, 0],
  'fe40g-lens': [0, 0, 5.4],
  'shoe-cap': [0, 3.0, 0.2],
  'body-cap': [0, 0, 5.4],
};

export const POWER_SWEEP = -0.58;

export type Interactive3DAction =
  | 'inspect-plate'
  | 'battery-latch'
  | 'toggle-shoe-cap'
  | 'toggle-power'
  | 'shutter-press'
  | 'cycle-mode'
  | 'step-drive'
  | 'toggle-finder'
  | 'step-eye'
  | 'step-ev'
  | 'step-aperture'
  | 'step-zoom'
  | 'step-focus'
  | 'hold-focus'
  | 'toggle-af'
  | 'toggle-click'
  | 'toggle-hood'
  | 'toggle-filter'
  | 'step-speed'
  | 'step-iso'
  | 'bay'
  | 'remove-cap'
  | 'toggle-lens'
  | 'cycle-lcd'
  | 'lcd-touch'
  | 'key';

export interface Interactive3DTarget {
  mesh: THREE.Object3D;
  action: Interactive3DAction;
  label: Copy;
  hint: Copy;
  resolveHit?: (point: THREE.Vector3) => Interactive3DTarget;
  item?: string;
  keyCode?: number;
  partId?: string;
}

export interface ClickableButton {
  mesh: THREE.Object3D;
  keyCode: number;
  label: string;
}

export interface LensSettings {
  mfSwitch?: boolean;
  clickStops?: boolean;
  apertureX100: number;
  ringAperture?: number | null;
  focalMm: number;
  focusPosition: number;
  manualFocus: boolean;
  hood: boolean;
  reversed?: boolean;
  filter: boolean;
}

export type LensSwitchPreview = { action: 'toggle-af' | 'toggle-click'; position: number };

export interface A7C2ModelHandle {
  lensTargets: WeakMap<THREE.Object3D, Interactive3DTarget>;
  previewLensSwitch: (preview?: LensSwitchPreview) => void;
  setLensSettings: (settings: LensSettings) => void;
  lensFront: () => THREE.Group;
  lensAnchors: () => Map<string, THREE.Object3D>;
  root: THREE.Group;
  lcdTexture: THREE.CanvasTexture;
  lcdScreen: THREE.Mesh;
  powerTab: THREE.Mesh;
  driveTab: THREE.Mesh;
  setBodyControls: (drive: number, eye: number, proximity?: boolean) => void;
  parts: Map<string, THREE.Group>;
  clickableButtons: ClickableButton[];
  interactiveTargets: Interactive3DTarget[];
  setRenderStyle: (style: 'lineart' | 'studio') => void;
  setColorway: (variant: 'silver' | 'black') => void;
  setExplode: (amount: number) => void;
  setLcdPose: (openAngleRad: number, swivelAngleRad: number) => void;
  setLcdOpen: (angleRad: number) => void;
  setLensAttached: (attached: boolean, capped?: boolean) => void;
  setShoeCapRemoved: (removed: boolean) => void;
  slideShoeCap: (progress: number) => void;
  previewBatteryLatch: (progress?: number) => void;
  setCardBusy: (busy: boolean) => void;
  setPowerOn: (on: boolean) => void;
  previewPower: (position?: number) => void;
  lids: Map<Bay, THREE.Mesh>;
  setBays: (state: BayState) => void;
  turnEncoder: (dial: Dial, steps: number) => void;
  setModeAngle: (angleRad: number) => void;
  holdLensRelease: (held: boolean) => void;
  holdButton: (button?: THREE.Object3D | number) => void;
  holdShutter: (held: boolean) => void;
  triggerButtonPress: (meshOrKeyCode: THREE.Object3D | number) => void;
  highlightPart: (partId: string | null) => void;
  setLens: (id: LensId) => void;
  tickAnimations: (now?: number) => boolean;
  inspectGlass: (visible: boolean) => void;
  setLensView: (view: 'body' | 'glass' | 'rear') => void;
  demonstrateSensor: (kind: SensorMotion) => void;
  sensorDie: THREE.Mesh;
}

function roundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

/* =========================================================================
 * Main Builder: CAD Technical Ink-Line + Studio PBR Sony α7C II
 * ========================================================================= */
export type SensorMotion = 'curtain' | 'stabilize' | 'capture';

export function buildA7C2Model(lcdCanvas: HTMLCanvasElement): A7C2ModelHandle {
  const sceneRoot = new THREE.Group();
  const root = new THREE.Group();
  sceneRoot.add(root);
  const parts = new Map<string, THREE.Group>();
  const clickableButtons: ClickableButton[] = [];
  const interactiveTargets: Interactive3DTarget[] = [];
  let heldButton: THREE.Object3D | undefined;
  const pressAnimMap = new Map<
    THREE.Object3D,
    { restPos: THREE.Vector3; axis: THREE.Vector3; depth: number; cur: number; target: number }
  >();

  const registerPressAnim = (mesh: THREE.Object3D, axis: THREE.Vector3, depth: number) => {
    pressAnimMap.set(mesh, {
      restPos: mesh.position.clone(),
      axis: axis.clone().normalize(),
      depth,
      cur: 0,
      target: 0,
    });
  };

  // Track every mesh's dual materials (lineart vs studio) + ink edge overlay
  const dualMeshes: Array<{
    mesh: THREE.Mesh;
    lineMat: THREE.Material;
    studioMat: THREE.Material;
    edges?: THREE.LineSegments;
    partId?: string;
  }> = [];

  const {
    inkEdgeMat,
    inkEdgeLightMat,
    inkHighlightMat,
    paper,
    paperWhiteMat,
    paperTintMat,
    paperGripMat,
    paperDarkMat,
    paperOrangeMat,
    paperGlassMat,
    shell,
    topMetalMat,
    leatherMat,
    blackAnodizedMat,
    ribRubber,
    paperKnurlMat,
    chromeSteelMat,
    sonyOrangeMat,
    goldPinMat,
    rubberMat,
    buttonMat,
    redAccentMat,
    coatedGlassMat,
    objective,
    modeFaces,
    expFaces,
    inkDiamond,
    dialRim,
  } = createModelMaterials();

  const registerPart = (id: string): THREE.Group => {
    const g = new THREE.Group();
    g.name = `part:${id}`;
    g.userData.partId = id;
    root.add(g);
    parts.set(id, g);
    return g;
  };

  const addMesh = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    lineMat: THREE.Material,
    studioMat: THREE.Material,
    opts?: {
      pos?: [number, number, number];
      rot?: [number, number, number];
      edgeAngle?: number;
      lightEdge?: boolean;
      noEdges?: boolean;
      silhouette?: boolean;
      partId?: string;
    },
  ): THREE.Mesh => {
    if (!geo.index && (studioMat === shell || studioMat === topMetalMat)) {
      projectPaint(geo);
    }
    const mesh = new THREE.Mesh(geo, lineMat);
    if (opts?.pos) mesh.position.set(...opts.pos);
    if (opts?.rot) mesh.rotation.set(...opts.rot);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    if (opts?.partId) mesh.userData.partId = opts.partId;

    let edges: THREE.LineSegments | undefined;
    if (!opts?.noEdges) {
      const eGeo = new THREE.EdgesGeometry(geo, opts?.edgeAngle ?? 18);
      edges = new THREE.LineSegments(eGeo, opts?.lightEdge ? inkEdgeLightMat : inkEdgeMat);
      mesh.add(edges);
    }
    dualMeshes.push({ mesh, lineMat, studioMat, edges, partId: opts?.partId });
    return mesh;
  };

  // =========================================================================
  // One scene unit is 10 mm. The optical axis is offset towards the port side.
  // The front skin, rear panel and EVF have separate depth planes.
  // ILCE-7CM2 nominal envelope (excluding strap lugs): 124 × 71.1 × 63.4 mm.
  const bodyW = 12.4;
  const bodyD = 2.64;
  const mountX = SHOE.x;
  const mountY = 0.08;
  const mountZ = bodyD / 2 + 0.08;
  const flangeZ = mountZ + 0.54;
  const sensorZ = flangeZ - 1.8; // E-mount flange focal distance: 18 mm
  const satin = new THREE.MeshStandardMaterial({ color: 0xc8c6be, roughness: 0.4, metalness: 0.72 });
  const markings: THREE.MeshBasicMaterial[] = [];
  const deckMarkings: THREE.MeshBasicMaterial[] = [];
  const mark = (
    parent: THREE.Object3D,
    text: string,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    face: 'front' | 'back' | 'top' | 'side' = 'front',
    light = true,
    font = '600 100px Arial',
  ) => {
    const m = makeLabelPlane(text, w, h, '#ffffff', font);
    const mat = m.material;
    mat.toneMapped = false;
    mat.color.setHex(0x222222);
    if (light) markings.push(mat);
    else if (face === 'top') deckMarkings.push(mat);
    m.position.set(x, y, z);
    if (face === 'back') m.rotation.y = Math.PI;
    if (face === 'side') m.rotation.y = Math.PI / 2;
    if (face === 'top') m.rotation.set(-Math.PI / 2, 0, Math.PI);
    parent.add(m);
    return m;
  };

  // A horizontal section gives the end caps their wraparound radius without
  // rounding the long seam where the metal deck meets the painted body.
  const slab = (w: number, h: number, d: number, r: number, bevel = 0.045) => {
    const shape = roundedRectShape(w - 2 * bevel, d - 2 * bevel, r - bevel);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: h - 2 * bevel,
      bevelSize: bevel,
      bevelThickness: bevel,
      bevelSegments: 2,
      curveSegments: r > 0.3 ? 8 : 4,
    });
    geo.center().rotateX(Math.PI / 2);
    return toCreasedNormals(geo);
  };
  const opening = roundedRectShape(4.42, 3.63, 0.63);
  const gate = new THREE.Shape(opening.getPoints(8).map((p) => p.add(new THREE.Vector2(mountX, mountY))));
  const chassis = slab(bodyW - 0.04, 5.76, bodyD, 0.48).translate(0, -0.55, 0);
  addMesh(root, cutBatteryWell(openChassis(chassis, gate, bodyD / 2)), paperWhiteMat, shell);
  const well = lightWell([
    [sensorZ + 0.24, roundedRectShape(3.76, 2.58, 0.11)],
    [0.56, roundedRectShape(3.83, 2.65, 0.15)],
    [0.58, roundedRectShape(3.96, 2.84, 0.24)],
    [0.92, roundedRectShape(4.04, 2.97, 0.32)],
    [0.95, roundedRectShape(4.22, 3.26, 0.46)],
    [bodyD / 2, opening],
  ]);
  addMesh(root, well, paperTintMat, rubberMat, { pos: [mountX, mountY, 0], edgeAngle: 32 });
  addMesh(
    root,
    cutBatteryWell(slab(12.34, 5.76, 1.24, 0.35).translate(0, -0.55, -1.19)),
    paperTintMat,
    shell,
  );

  // Recessed gasket follows the joint between the front and rear mouldings.
  const joints = [-1, 1].map((side) =>
    slab(0.032, 5.24, 0.054, 0.012, 0.005).translate(side * 6.177, -0.7, -0.813),
  );
  joints.push(slab(12.335, 0.041, 3.085, 0.399, 0.009).translate(0, -3.418, -0.24));
  addMesh(root, cutBatteryWell(mergeGeometries(joints)), paperDarkMat, rubberMat, { noEdges: true });

  const topPlateGroup = registerPart('top-plate');
  const top = (
    geo: THREE.BufferGeometry,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material = topMetalMat,
  ) =>
    addMesh(topPlateGroup, geo, paperTintMat, mat, {
      pos: [x, y, z],
      partId: 'top-plate',
    });
  top(slab(bodyW, 0.8, bodyD, 0.5), 0, 2.75, 0);
  // Raised left shoulder with the hot shoe recessed into its rear edge.
  const shoulder = new THREE.Shape();
  // The front lip wraps around the mode collar.
  shoulder.moveTo(-1.38, 1.29);
  shoulder.lineTo(-2.76, 1.29);
  shoulder.lineTo(-2.93, 1.29);
  shoulder.lineTo(-2.93, 1.26);
  shoulder.lineTo(-2.53, 1.26);
  shoulder.absarc(-2.53, 0.05, 1.21, Math.PI / 2, 0, true);
  shoulder.lineTo(-1.28, 0.05);
  shoulder.lineTo(-1.28, -1.944);
  shoulder.lineTo(0.07, -1.944);
  shoulder.lineTo(0.07, 0.65);
  shoulder.lineTo(2.25, 0.65);
  shoulder.lineTo(2.25, -1.944);
  shoulder.lineTo(5.84, -1.944);
  shoulder.quadraticCurveTo(6.16, -1.944, 6.16, -1.62);
  shoulder.lineTo(6.16, 0.77);
  shoulder.quadraticCurveTo(6.16, 1.29, 5.65, 1.29);
  shoulder.closePath();
  const raised = new THREE.ExtrudeGeometry(shoulder, {
    depth: 0.432,
    bevelThickness: 0.035,
    bevelSize: 0.035,
    bevelSegments: 3,
  }).rotateX(Math.PI / 2);
  // Extend the front fascia down to the gasket, keeping the rear edge
  // clear of the black control strip behind the top plate.
  const edge = raised.attributes.position;
  for (let i = 0; i < edge.count; i++) {
    if (edge.getZ(i) > 0 && edge.getY(i) < -0.4) edge.setY(i, edge.getY(i) - 0.543);
  }
  top(taperShoulder(raised), 0, 3.37, 0);
  // Rear rim steps down around the hot shoe and the mode dial. Keep the
  // shoe channel open all the way to the rear, below the sliding foot.
  top(slab(12.269, 0.218, 0.879, 0.262, 0.032), 0, 3.036, -1.536);
  top(slab(12.3, 1.006, 1.08, 0.27), 0, 2.428, -1.46, shell);
  // The lower chamfer above the LCD rolls away from the control strip.
  const brow = new THREE.Shape(
    [
      [-1.803, 1.94],
      [-1.966, 1.94],
      [-2.034, 2.17],
      [-2.034, 2.24],
      [-1.983, 2.33],
      [-1.803, 2.33],
    ].map(([z, y]) => new THREE.Vector2(-z, y)),
  );
  top(
    toCreasedNormals(
      new THREE.ExtrudeGeometry(brow, {
        depth: 5.48,
        bevelThickness: 0.018,
        bevelSize: 0.012,
        bevelSegments: 2,
      }).rotateY(Math.PI / 2),
    ),
    -2.23,
    0,
    0,
    shell,
  );
  top(slab(12.35, 0.035, 2.638, 0.49, 0.01), 0, 2.34, 0, rubberMat);
  top(slab(12.24, 0.042, 1.035, 0.33, 0.009), 0, 1.932, -1.467, rubberMat);

  mark(topPlateGroup, 'SONY', 1.98, 0.41, -1.73, 2.72, 1.345, 'front', true, 'bold 102px Georgia');
  const alpha = alphaBadge();
  addMesh(topPlateGroup, alpha.clone().scale(1.055, 1.08, 0.34), paperDarkMat, rubberMat, {
    pos: [4.74, 2.803, 1.325],
    partId: 'top-plate',
    noEdges: true,
  });
  addMesh(
    topPlateGroup,
    alpha,
    paperDarkMat,
    new THREE.MeshStandardMaterial({
      color: 0xfafafa,
      metalness: 0.36,
      roughness: 0.28,
    }),
    { pos: [4.74, 2.81, 1.335], partId: 'top-plate', noEdges: true },
  );
  addMesh(root, slab(1.085, 0.065, 0.452, 0.058, 0.012).rotateX(Math.PI / 2), paperDarkMat, rubberMat, {
    pos: [4.74, 2.055, 1.333],
    noEdges: true,
  });
  addMesh(root, slab(1.04, 0.052, 0.409, 0.045, 0.018).rotateX(Math.PI / 2), paperTintMat, blackAnodizedMat, {
    pos: [4.74, 2.055, 1.363],
  });
  mark(root, '7C', 0.75, 0.4, 4.74, 2.055, 1.394, 'front', true, '500 276px Arial');
  mark(topPlateGroup, 'α 7C II', 1.23, 0.31, 4.98, 3.414, -0.74, 'top', false, 'bold 113px Arial');
  mark(topPlateGroup, '⊖', 0.48, 0.48, 2.65, 3.414, 0.2, 'top', false, '400 470px Arial');
  const micSlots = [-0.37, 2.69].map((x) =>
    slab(0.36, 0.04, 0.154, 0.065, 0.009)
      .rotateX(Math.PI / 2)
      .translate(x, 3.06, 1.326),
  );
  const grille = [-0.37, 2.69].flatMap((x) =>
    Array.from({ length: 7 }, (_, i) =>
      new THREE.BoxGeometry(0.012, 0.103, 0.008).translate(x + (i - 3) * 0.042, 3.06, 1.347),
    ),
  );
  addMesh(topPlateGroup, mergeGeometries(micSlots), paperDarkMat, rubberMat, { partId: 'mic' });
  addMesh(topPlateGroup, mergeGeometries(grille), paperTintMat, buttonMat, { noEdges: true, partId: 'mic' });
  const vents = [4.14, 4.53].map((x) => slab(0.29, 0.02, 0.1, 0.04, 0.008).translate(x, 3.406, 0.49));
  addMesh(topPlateGroup, mergeGeometries(vents), paperDarkMat, rubberMat, { noEdges: true });

  // Recessed MI shoe. Keep all dimensions relative to the lens centreline.
  const shoe = new THREE.Group();
  shoe.position.x = SHOE.x;
  shoe.userData.partId = 'mi-shoe';
  topPlateGroup.add(shoe);
  const shoePart = (
    geo: THREE.BufferGeometry,
    line: THREE.Material,
    material: THREE.Material,
    pos: [number, number, number] = [0, 0, 0],
    noEdges = false,
  ) => addMesh(shoe, geo, line, material, { pos, partId: 'mi-shoe', noEdges, edgeAngle: 36 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xb8b9b7, roughness: 0.39, metalness: 0.83 });
  shoePart(slab(2.038, 0.141, 1.912, 0.092, 0.024), paperDarkMat, rubberMat, [0, 3.213, -0.359]);
  shoePart(slab(1.794, 0.018, 1.567, 0.052, 0.005), paperTintMat, blackAnodizedMat, [0, 3.286, -0.49]);
  shoePart(shoeRails(), paperWhiteMat, steel);
  // Insulator, central flash sync contact and the locating socket in front.
  shoePart(slab(0.503, 0.016, 1.31, 0.216, 0.005), paperDarkMat, rubberMat, [0, 3.298, -0.594]);
  shoePart(
    revolved(
      [
        [0, 0.338],
        [0.011, 0.316],
        [0.011, 0.244],
        [0, 0.231],
      ],
      48,
    ).rotateX(-Math.PI / 2),
    paperTintMat,
    buttonMat,
    [0, 3.297, -0.599],
  );
  shoePart(buttonCap(0.211, 0.029), paperWhiteMat, chromeSteelMat, [0, 3.295, -0.599]);
  shoePart(
    new THREE.CylinderGeometry(0.116, 0.137, 0.016, 28),
    paperDarkMat,
    blackAnodizedMat,
    [0, 3.302, -0.085],
  );
  const catches = [-1, 1].map((side) =>
    slab(0.24, 0.024, 0.273, 0.112, 0.005).translate(0.47 * side, 3.295, -0.91),
  );
  shoePart(mergeGeometries(catches), paperWhiteMat, steel);
  const springs = [-1, 1].map((side) =>
    slab(0.169, 0.018, 0.077, 0.027, 0.005).translate(0.47 * side, 3.301, -0.964),
  );
  shoePart(mergeGeometries(springs), paperDarkMat, rubberMat, [0, 0, 0], true);
  shoePart(slab(1.552, 0.103, 0.14, 0.042, 0.012), paperTintMat, buttonMat, [0, 3.327, 0.513]);
  shoePart(contactBank(), paperDarkMat, goldPinMat, [0, 0, 0], true);
  const frontStop = slab(1.98, 0.036, 0.163, 0.05, 0.009);
  shoePart(frontStop, paperWhiteMat, steel, [0, 3.386, 0.521]);

  // Recessed movie button. Only the centre plunger moves inside the collar.
  addMesh(
    topPlateGroup,
    revolved(
      [
        [0, 0.445],
        [0.034, 0.412],
        [0.049, 0.377],
        [0.048, 0.32],
        [0.017, 0.296],
        [0, 0.296],
      ],
      64,
    ).rotateX(-Math.PI / 2),
    paperTintMat,
    satin,
    { pos: [-5.11, 3.147, 0.62], partId: 'rec-btn' },
  );
  addMesh(
    topPlateGroup,
    revolved(
      [
        [0, 0.3],
        [0.051, 0.291],
        [0.064, 0.273],
        [0.064, 0.233],
        [0, 0.233],
      ],
      48,
    ).rotateX(-Math.PI / 2),
    paperOrangeMat,
    redAccentMat,
    {
      pos: [-5.11, 3.151, 0.62],
      partId: 'rec-btn',
    },
  );
  addMesh(topPlateGroup, new THREE.TorusGeometry(0.32, 0.012, 8, 48), paperDarkMat, blackAnodizedMat, {
    pos: [-5.11, 3.196, 0.62],
    rot: [Math.PI / 2, 0, 0],
    partId: 'rec-btn',
  });
  const recBtn = addMesh(topPlateGroup, buttonCap(0.218, 0.12), paperWhiteMat, satin, {
    pos: [-5.11, 3.2, 0.62],
    partId: 'rec-btn',
  });
  registerPressAnim(recBtn, new THREE.Vector3(0, -1, 0), 0.06);
  interactiveTargets.push({
    mesh: recBtn,
    action: 'key',
    keyCode: 0x1f0,
    label: 'REC',
    hint: ['开始或停止录制', 'Start or stop recording'],
    partId: 'rec-btn',
  });
  recBtn.userData.keyCode = 0x1f0;
  recBtn.userData.keyLabel = 'REC';
  clickableButtons.push({ mesh: recBtn, keyCode: 0x1f0, label: 'REC' });

  // =========================================================================
  // 3. REMOVABLE MI SHOE CAP (FA-SHC1M)
  // =========================================================================
  const shoeCapGroup = registerPart('shoe-cap');
  const cap = new THREE.Group();
  cap.position.x = SHOE.x;
  shoeCapGroup.add(cap);
  const moulding = new THREE.MeshStandardMaterial({ color: 0x252529, roughness: 0.74, metalness: 0.04 });
  // Narrow neck between the rails, captive wings below and an overhanging roof.
  addMesh(cap, slab(1.606, 0.045, 1.491, 0.084, 0.01), paperTintMat, rubberMat, {
    pos: [0, 3.3365, -0.51],
    partId: 'shoe-cap',
  });
  addMesh(cap, slab(1.248, 0.096, 1.482, 0.082, 0.015), paperTintMat, buttonMat, {
    pos: [0, 3.393, -0.51],
    partId: 'shoe-cap',
  });
  addMesh(cap, slab(2.012, 0.11, 1.929, 0.118, 0.027), paperWhiteMat, moulding, {
    pos: [0, 3.478, SHOE.z],
    partId: 'shoe-cap',
  });
  const rim = roundedRectShape(1.855, 1.775, 0.088);
  rim.holes.push(roundedRectShape(1.803, 1.723, 0.069));
  addMesh(
    cap,
    new THREE.ExtrudeGeometry(rim, { depth: 0.009, bevelEnabled: false, curveSegments: 5 }).rotateX(
      -Math.PI / 2,
    ),
    paperTintMat,
    rubberMat,
    {
      pos: [0, 3.532, SHOE.z],
      partId: 'shoe-cap',
      noEdges: true,
    },
  );
  const ribs = Array.from({ length: 5 }, (_, i) =>
    slab(1.34, 0.032, 0.047, 0.019, 0.009).translate(0, 3.539, -0.614 - i * 0.119),
  );
  addMesh(cap, mergeGeometries(ribs), paperDarkMat, buttonMat, { noEdges: true, partId: 'shoe-cap' });
  interactiveTargets.push({
    mesh: shoeCapGroup,
    action: 'toggle-shoe-cap',
    label: ['多接口热靴盖 (FA-SHC1M)', 'Multi Interface Shoe cap (FA-SHC1M)'],
    hint: [
      '沿导轨向机背拖出或向镜头推回 · 点击拆装',
      'Slide it out towards the rear or back towards the lens · Click to remove or refit',
    ],
    partId: 'shoe-cap',
  });

  // =========================================================================
  // 4. DUAL-TIER MODE DIAL & EXPOSURE COMP DIAL (-X top deck)
  // =========================================================================
  const modeDialGroup = registerPart('mode-dial');

  // Independent lower collar, with the lever on the grip side of the dial.
  const drivePivot = new THREE.Group();
  drivePivot.position.set(-2.53, 3.19, 0.05);
  modeDialGroup.add(drivePivot);
  addMesh(drivePivot, new THREE.CylinderGeometry(1.12, 1.15, 0.12, 72), paperTintMat, satin, {
    partId: 'drive-dial',
  });
  const driveTab = addMesh(drivePivot, slab(0.63, 0.16, 0.33, 0.075, 0.025), paperWhiteMat, satin, {
    pos: [-1.32, 0.04, 0],
    partId: 'drive-dial',
  });
  const grooves = [-1, 0, 1].map((i) =>
    slab(0.38, 0.025, 0.032, 0.015, 0.005).translate(-1.4, 0.124, i * 0.08),
  );
  addMesh(drivePivot, mergeGeometries(grooves), paperDarkMat, blackAnodizedMat, { noEdges: true });
  // A pointer on the exposed rear lip follows the three engraved positions.
  addMesh(drivePivot, slab(0.054, 0.064, 0.19, 0.02, 0.01), paperDarkMat, blackAnodizedMat, {
    pos: [0, 0.12, -1.146],
    partId: 'drive-dial',
  });
  interactiveTargets.push({
    mesh: drivePivot,
    action: 'step-drive',
    partId: 'drive-dial',
    label: ['照片 / 视频 / S&Q', 'Photo / Movie / S&Q'],
    hint: ['拖动或点击下层拨杆', 'Drag or click the lower lever'],
  });
  const dialShelf = slab(2.97, 0.059, 0.72, 0.146, 0.017);
  addMesh(modeDialGroup, dialShelf, paperTintMat, topMetalMat, {
    pos: [-2.825, 3.261, -1.182],
    partId: 'drive-dial',
  });
  mark(modeDialGroup, 'S&Q', 0.47, 0.22, -1.99, 3.296, -1.27, 'top', false, 'bold 165px Arial');
  const photoIcon = roundedRectShape(0.234, 0.153, 0.026);
  const finderHole = new THREE.Path();
  finderHole.absarc(0, 0, 0.042, 0, 2 * Math.PI, true);
  photoIcon.holes.push(finderHole);
  const movieIcon = new THREE.Shape([
    new THREE.Vector2(-0.104, 0.032),
    new THREE.Vector2(-0.177, 0.077),
    new THREE.Vector2(-0.177, -0.077),
    new THREE.Vector2(-0.104, -0.032),
  ]);
  const symbols = [
    new THREE.ShapeGeometry(photoIcon).translate(-3.07, 1.27, 0),
    new THREE.ShapeGeometry(roundedRectShape(0.115, 0.042, 0.013)).translate(-3.07, 1.188, 0),
    new THREE.ShapeGeometry(roundedRectShape(0.19, 0.157, 0.025)).translate(-2.53, 1.38, 0),
    new THREE.ShapeGeometry(movieIcon).translate(-2.53, 1.38, 0),
  ];
  const driveInk = paperDarkMat.clone();
  deckMarkings.push(driveInk);
  addMesh(modeDialGroup, mergeGeometries(symbols).rotateX(-Math.PI / 2), paperDarkMat, driveInk, {
    pos: [0, 3.296, 0],
    noEdges: true,
    partId: 'drive-dial',
  });
  // Fixed index opposite the rotating legends. Use a physical inlay so it
  // stays visible on the shoulder seam at shallow viewing angles.
  addMesh(modeDialGroup, slab(0.21, 0.025, 0.046, 0.021, 0.006), paperDarkMat, blackAnodizedMat, {
    pos: [-1.28, 3.413, 0.05],
    partId: 'mode-dial',
    noEdges: true,
  });
  // Upper knurled Mode Dial (rotatable pivot!)
  const modeDialPivot = new THREE.Group();
  modeDialPivot.position.set(-2.53, 3.36, 0.05);
  modeDialGroup.add(modeDialPivot);
  const turnedLip = (pivot: THREE.Group, r: number, half: number, partId: string) => {
    addMesh(pivot, new THREE.CylinderGeometry(r - 0.034, r - 0.044, half * 2, 80), paperTintMat, satin, {
      partId,
      noEdges: true,
    });
    addMesh(pivot, new THREE.TorusGeometry(r - 0.047, 0.012, 6, 96), paperWhiteMat, satin, {
      pos: [0, half, 0],
      rot: [Math.PI / 2, 0, 0],
      partId,
      noEdges: true,
    });
  };
  turnedLip(modeDialPivot, 1.056, 0.125, 'mode-dial');
  const modeDialSide = addMesh(modeDialPivot, diamondRim(1.056, 0.25, 64, 3), inkDiamond, dialRim, {
    noEdges: true,
    partId: 'mode-dial',
  });
  const modeDialTop = addMesh(
    modeDialPivot,
    new THREE.CircleGeometry(1.004, 96),
    dialFace('ink', true),
    modeFaces.silver,
    {
      pos: [0, 0.13, 0],
      rot: [-Math.PI / 2, 0, 0],
      noEdges: true,
      partId: 'mode-dial',
    },
  );
  for (const m of [modeDialSide, modeDialTop]) {
    interactiveTargets.push({
      mesh: m,
      action: 'cycle-mode',
      label: ['曝光模式拨盘 (AUTO/P/A/S/M)', 'Mode dial (AUTO/P/A/S/M)'],
      hint: ['拖动、点击或滚轮切换模式', 'Drag, click or scroll to change the mode'],
      partId: 'mode-dial',
    });
  }

  // Exposure Comp Dial (rotatable pivot!)
  const expDialPivot = new THREE.Group();
  expDialPivot.position.set(-5.14, 3.2, -0.96);
  modeDialGroup.add(expDialPivot);
  turnedLip(expDialPivot, 0.89, 0.2, 'exp-dial');
  const expDialSide = addMesh(expDialPivot, diamondRim(0.89, 0.4, 54, 5), inkDiamond, dialRim, {
    noEdges: true,
    partId: 'exp-dial',
  });
  const expDialTop = addMesh(
    expDialPivot,
    new THREE.CircleGeometry(0.84, 96),
    dialFace('ink', false),
    expFaces.silver,
    {
      pos: [0, 0.205, 0],
      rot: [-Math.PI / 2, 0, 0],
      noEdges: true,
      partId: 'exp-dial',
    },
  );
  for (const m of [expDialSide, expDialTop]) {
    interactiveTargets.push({
      mesh: m,
      action: 'step-ev',
      label: ['曝光补偿拨盘', 'Exposure compensation dial'],
      hint: ['拖动、点击或滚轮调节曝光补偿', 'Drag, click or scroll to adjust the exposure'],
      partId: 'exp-dial',
    });
  }

  // =========================================================================
  // 5. SCULPTED ERGONOMIC GRIP & FLUSH SHUTTER DECK (-X, +Z)
  // =========================================================================
  const gripGroup = registerPart('grip');

  const gripProfile = new THREE.Shape();
  gripProfile.moveTo(-2.98, 0.5);
  gripProfile.lineTo(-2.98, 1.55);
  gripProfile.bezierCurveTo(-3.03, 2.94, -3.51, 3.32, -4.65, 3.32);
  gripProfile.bezierCurveTo(-5.69, 3.32, -6.1, 2.89, -6.1, 1.87);
  gripProfile.lineTo(-6.1, 0.5);
  gripProfile.closePath();
  addMesh(gripGroup, cutBatteryWell(gripSkin(gripProfile).translate(0, 2.12, 0)), paperGripMat, leatherMat, {
    edgeAngle: 32,
    partId: 'grip',
  });
  const gripSection = (height: number, y: number, mat: THREE.Material, depthScale = 1) => {
    const geo = new THREE.ExtrudeGeometry(gripProfile, {
      depth: height - 0.08,
      bevelThickness: 0.04,
      bevelSize: 0.082,
      bevelSegments: 3,
      curveSegments: 20,
    }).rotateX(Math.PI / 2);
    geo.scale(1, 1, depthScale);
    const section = toCreasedNormals(geo.translate(0, y - 0.04, 0));
    addMesh(gripGroup, y < 0 ? cutBatteryWell(section) : section, paperTintMat, mat, {
      partId: 'grip',
      edgeAngle: 32,
    });
  };
  gripSection(0.55, 2.74, shell, 0.914);
  gripSection(0.069, 2.25, rubberMat, 0.98);
  gripSection(0.38, 3.14, topMetalMat);
  gripSection(0.085, 2.79, rubberMat, 0.977);
  gripSection(0.19, -3.36, shell);
  mark(gripGroup, 'OFF', 0.4, 0.21, -5.693, 3.15, 2.098, 'top', false, '600 200px Arial');
  mark(gripGroup, 'ON', 0.35, 0.21, -5.38, 3.15, 1.566, 'top', false, '600 216px Arial');

  // Coaxial ON/OFF collar (interactive power lever!) & shutter release button flush on shoulder
  const powerPivot = new THREE.Group();
  powerPivot.position.set(-4.48, 3.23, 2.35);
  powerPivot.rotation.set(0.16, 0, 0);
  gripGroup.add(powerPivot);
  const collarProfile = revolved(
    [
      [-0.142, 0.787],
      [-0.09, 0.819],
      [-0.06, 0.819],
      [-0.044, 0.767],
      [0.073, 0.767],
      [0.1, 0.741],
      [0.1, 0.588],
      [0.068, 0.56],
      [-0.14, 0.56],
    ],
    80,
  );
  const powerCollar = addMesh(powerPivot, collarProfile.rotateX(-Math.PI / 2), paperWhiteMat, satin, {
    partId: 'power-switch',
  });
  const powerTab = addMesh(powerPivot, slab(0.253, 0.17, 0.37, 0.053, 0.022), paperTintMat, satin, {
    pos: [-0.76, 0.04, -0.07],
    rot: [0, 1.47, 0],
    partId: 'power-switch',
  });
  const tabRibs = [-1, 0, 1].map((i) =>
    slab(0.165, 0.029, 0.029, 0.012, 0.006).translate(0, 0.085, -0.063 + i * 0.058),
  );
  addMesh(powerTab, mergeGeometries(tabRibs), paperDarkMat, buttonMat, { noEdges: true });
  const powerIndex = addMesh(
    powerPivot,
    slab(0.124, 0.016, 0.055, 0.021, 0.005),
    paperDarkMat,
    blackAnodizedMat,
    { pos: [-0.559, 0.101, -0.375], rot: [0, -0.59, 0], partId: 'power-switch' },
  );
  for (const m of [powerCollar, powerTab, powerIndex]) {
    interactiveTargets.push({
      mesh: m,
      action: 'toggle-power',
      label: ['同轴电源开关 (OFF / ON)', 'Power switch (OFF / ON)'],
      hint: [
        '沿快门外圈拨到 ON 或 OFF · 轻点切换',
        'Turn it around the shutter to ON or OFF · Tap to toggle',
      ],
      partId: 'power-switch',
    });
  }
  addMesh(gripGroup, new THREE.TorusGeometry(0.57, 0.034, 8, 56), paperDarkMat, blackAnodizedMat, {
    pos: [-4.48, 3.318, 2.37],
    rot: [Math.PI / 2 + 0.16, 0, 0],
    partId: 'shutter',
  });
  const shutterCrown = revolved(
    [
      [-0.119, 0.523],
      [0.065, 0.533],
      [0.094, 0.522],
      [0.113, 0.481],
      [0.118, 0.412],
      [0.103, 0.22],
      [0.099, 0],
    ],
    72,
  ).rotateX(-Math.PI / 2);
  // Project the radial machining pattern across the concave button face.
  const crownPoints = shutterCrown.attributes.position;
  for (let i = 0; i < crownPoints.count; i++) {
    shutterCrown.attributes.uv.setXY(i, 0.5 + crownPoints.getX(i) / 1.075, 0.5 - crownPoints.getZ(i) / 1.075);
  }
  const shutterBtn = addMesh(gripGroup, shutterCrown, paperTintMat, satin, {
    pos: [-4.48, 3.288, 2.37],
    rot: [0.16, 0, 0],
    partId: 'shutter',
  });
  shutterBtn.userData.keyCode = 0xa7;
  shutterBtn.userData.keyLabel = 'SHUTTER';
  clickableButtons.push({ mesh: shutterBtn, keyCode: 0xa7, label: 'SHUTTER' });
  registerPressAnim(shutterBtn, new THREE.Vector3(0, -1, -0.16), 0.08);
  interactiveTargets.push({
    mesh: shutterBtn,
    action: 'shutter-press',
    label: ['快门释放键', 'Shutter button'],
    hint: ['开机后短按拍摄 · 长按半按对焦', 'Tap to shoot when powered on · Hold to focus'],
    keyCode: 0xa7,
    partId: 'shutter',
  });

  // Dark bezel, recessed reflector and convex window beside the grip.
  const lamp = new THREE.Group();
  lamp.position.set(-2.57, 1.91, 1.321);
  gripGroup.add(lamp);
  addMesh(
    lamp,
    revolved(
      [
        [-0.01, 0.165],
        [0.016, 0.161],
        [0.023, 0.135],
        [0.015, 0.119],
        [0, 0.118],
      ],
      28,
    ),
    paperTintMat,
    blackAnodizedMat,
  );
  const emitter = new THREE.MeshStandardMaterial({
    color: 0x343236,
    emissive: 0xff4212,
    emissiveIntensity: 0,
    metalness: 0.58,
    roughness: 0.23,
  });
  addMesh(
    lamp,
    revolved(
      [
        [0.002, 0.124],
        [0.014, 0.097],
        [0.007, 0.056],
        [0.018, 0.044],
        [0.019, 0],
      ],
      28,
    ),
    paperDarkMat,
    emitter,
    { noEdges: true },
  );
  const lampWindowMat = new THREE.MeshPhysicalMaterial({
    color: 0x615756,
    opacity: 0.38,
    transparent: true,
    depthWrite: false,
    clearcoat: 1,
    roughness: 0.16,
  });
  addMesh(
    lamp,
    revolved(
      [
        [0.016, 0.12],
        [0.033, 0.085],
        [0.039, 0.042],
        [0.04, 0],
      ],
      28,
    ),
    paperGlassMat,
    lampWindowMat,
    { noEdges: true },
  );
  let shutterHeld = false;
  let assistUntil = 0;

  // Recessed front command dial
  const frontSeat = new THREE.CylinderGeometry(1.03, 1.03, 0.419, 64);
  addMesh(gripGroup, frontSeat, paperDarkMat, rubberMat, {
    pos: [-4.57, 2.5, 2.36],
    partId: 'grip',
    edgeAngle: 35,
  });
  const frontDial = addMesh(gripGroup, flutedWheel(1.01, 0.32, 72), paperTintMat, blackAnodizedMat, {
    pos: [-4.57, 2.5, 2.46],
    rot: [0, 0, 0],
    edgeAngle: 35,
    partId: 'grip',
  });

  // =========================================================================
  // 6. E-MOUNT STAINLESS BAYONET
  // =========================================================================
  const mountGroup = registerPart('e-mount');
  const flange = new THREE.Group();
  flange.position.set(mountX, mountY, flangeZ);
  flange.userData.partId = 'e-mount';
  mountGroup.add(flange);
  const surround = revolved([
    [-0.68, 3.08],
    [-0.22, 3.01],
    [-0.14, 2.96],
    [-0.14, 2.3],
    [-0.68, 2.3],
    [-0.68, 3.08],
  ]);
  addMesh(flange, surround, paperTintMat, blackAnodizedMat, { partId: 'e-mount' });
  addMesh(flange, new THREE.TorusGeometry(2.938, 0.036, 10, 96), paperOrangeMat, sonyOrangeMat, {
    pos: [0, 0, -0.14],
    noEdges: true,
  });
  const { plate, heads, recesses, pinX, pinY } = bayonetFlange();
  addMesh(flange, plate, paperWhiteMat, turnedSteel(), { edgeAngle: 38, partId: 'e-mount' });
  addMesh(flange, heads, paperTintMat, chromeSteelMat, { noEdges: true });
  addMesh(flange, recesses, paperDarkMat, rubberMat, { noEdges: true });
  mark(flange, 'E-mount', 1.18, 0.235, 0, 2.604, 0.006, 'front', true, '500 98px Arial');
  const indexX = -2.64 * Math.sin(unlockAngle),
    indexY = 2.64 * Math.cos(unlockAngle);
  addMesh(
    flange,
    revolved(
      [
        [0, 0.134],
        [0.014, 0.12],
        [0.014, 0.111],
        [0, 0.111],
      ],
      32,
    ),
    paperDarkMat,
    chromeSteelMat,
    { pos: [indexX, indexY, 0.003], noEdges: true },
  );
  addMesh(flange, new THREE.CircleGeometry(0.116, 28), paperWhiteMat, paperWhiteMat, {
    pos: [indexX, indexY, 0.013],
  });
  const lockPin = addMesh(flange, buttonCap(0.095, 0.22), paperTintMat, chromeSteelMat, {
    pos: [pinX, pinY, 0],
    rot: [Math.PI / 2, 0, 0],
  });
  // Three interrupted arcs form the bayonet undercut. Inside, the connector
  // follows the lower arc on a moulded insulating carrier.
  addMesh(flange, bayonetLands(false), paperTintMat, chromeSteelMat, { edgeAngle: 36 });
  const seat = revolved(
    [
      [-0.68, 2.28],
      [-0.44, 2.28],
      [-0.41, 2.17],
      [-0.41, 1.965],
      [-0.448, 1.927],
      [-0.68, 1.927],
      [-0.68, 2.28],
    ],
    36,
    1.53,
  ).rotateZ(-0.765);
  addMesh(flange, seat, paperTintMat, blackAnodizedMat);
  const contacts = [],
    sockets = [];
  for (const { x, y } of MOUNT_CONTACTS) {
    sockets.push(
      revolved(
        [
          [-0.411, 0.075],
          [-0.391, 0.066],
          [-0.391, 0.042],
          [-0.416, 0.042],
        ],
        16,
      ).translate(x, y, 0),
    );
    contacts.push(
      revolved(
        [
          [-0.42, 0.037],
          [-0.298, 0.037],
          [-0.284, 0.031],
          [-0.278, 0.019],
          [-0.277, 0],
        ],
        16,
      ).translate(x, y, 0),
    );
  }
  addMesh(flange, mergeGeometries(sockets), paperTintMat, rubberMat, { noEdges: true });
  const pins = addMesh(flange, mergeGeometries(contacts), paperDarkMat, goldPinMat, { noEdges: true });
  pins.position.z = -0.082;
  const paddleAngle = 0.55 + Math.PI / 2;
  const paddleX = mountX - Math.cos(0.55) * 3.13;
  const paddleY = mountY - Math.sin(0.55) * 3.13;
  addMesh(mountGroup, releasePaddle(0.57, 0.135), paperDarkMat, rubberMat, {
    pos: [paddleX, paddleY, 1.33],
    rot: [0, 0, paddleAngle],
    partId: 'lens-release',
  });
  const lensRelBtn = addMesh(mountGroup, releasePaddle(0.462, 0.21), paperWhiteMat, buttonMat, {
    pos: [paddleX, paddleY, 1.43],
    rot: [0, 0, paddleAngle],
    partId: 'lens-release',
  });
  let releaseHeld = false;
  registerPressAnim(lensRelBtn, new THREE.Vector3(0, 0, -1), 0.1);
  interactiveTargets.push({
    mesh: lensRelBtn,
    action: 'toggle-lens',
    label: ['镜头释放按钮', 'Lens release button'],
    hint: [
      '短按拆装镜头 · 长按观察锁销回缩',
      'Tap to detach or attach the lens · Hold to see the pin retract',
    ],
    partId: 'lens-release',
  });

  // =========================================================================
  // 7. 33MP FULL-FRAME EXMOR R CMOS SENSOR (CLEANLY VISIBLE INSIDE MOUNT)
  // =========================================================================
  const sensorGroup = registerPart('sensor');
  addMesh(
    sensorGroup,
    new THREE.CircleGeometry(2.24, 64),
    paperTintMat,
    new THREE.MeshStandardMaterial({ color: 0x07080c, roughness: 0.9 }),
    {
      pos: [mountX, mountY, sensorZ - 0.1],
      noEdges: true,
      partId: 'sensor',
    },
  );
  const carrier = new THREE.Group();
  sensorGroup.add(carrier);
  carrier.position.set(mountX, mountY, sensorZ - 0.05);
  addMesh(carrier, new THREE.BoxGeometry(3.72, 2.55, 0.06), paperWhiteMat, blackAnodizedMat, {
    pos: [0, 0, 0],
    partId: 'sensor',
  });
  const sensorDieMat = new THREE.MeshPhysicalMaterial({
    map: makeSensorTexture(),
    emissive: new THREE.Color(0x132947),
    emissiveIntensity: 0.82,
    metalness: 0.42,
    roughness: 0.05,
    clearcoat: 1.0,
    iridescence: 0.53,
    iridescenceIOR: 1.55,
    iridescenceThicknessRange: [260, 580],
  });
  const sensorDie = addMesh(carrier, new THREE.PlaneGeometry(3.59, 2.39), paperTintMat, sensorDieMat, {
    pos: [0, 0, 0.05],
    partId: 'sensor',
  });

  const shutter = new THREE.Group();
  sensorGroup.add(shutter);
  shutter.position.set(mountX, mountY, sensorZ + 0.1);
  const winding = new THREE.MeshStandardMaterial({ color: 0xbb713d, roughness: 0.38, metalness: 0.78 });
  for (const side of [-1, 1]) {
    addMesh(carrier, new THREE.BoxGeometry(3.65, 0.045, 0.03), paperWhiteMat, chromeSteelMat, {
      pos: [0, side * 1.23, 0.045],
    });
    addMesh(carrier, new THREE.BoxGeometry(0.13, 1.6, 0.07), paperOrangeMat, winding, {
      pos: [side * 1.93, 0, 0],
    });
    addMesh(shutter, new THREE.BoxGeometry(0.1, 1.89, 0.12), paperDarkMat, blackAnodizedMat, {
      pos: [side * 1.85, 0, 0],
    });
    addMesh(shutter, new THREE.BoxGeometry(2.98, 0.09, 0.09), paperDarkMat, blackAnodizedMat, {
      pos: [0, side * 1.28, 0.08],
    });
  }
  const slats = Array.from({ length: 5 }, (_, i) => {
    const slat = addMesh(shutter, new THREE.BoxGeometry(3.65, 0.54, 0.009), paperOrangeMat, buttonMat, {
      pos: [0, 1.52 + i * 0.025, i * 0.012],
      partId: 'sensor',
    });
    addMesh(slat, new THREE.BoxGeometry(3.61, 0.012, 0.003), paperDarkMat, blackAnodizedMat, {
      pos: [0, -0.256, 0.006],
      noEdges: true,
    });
    return slat;
  });
  let motion: { kind: SensorMotion; start: number } | undefined;
  const animateSensor = (now: number) => {
    if (!motion) return false;
    const { kind, start } = motion;
    const duration = kind === 'capture' ? 240 : kind === 'curtain' ? 1800 : 3600;
    const t = THREE.MathUtils.clamp((now - start) / duration, 0, 1);
    // Pitch/yaw and lateral shake are corrected by translating the sensor.
    const amplitude = kind === 'stabilize' && t < 1 ? Math.sin(t * Math.PI) : 0;
    carrier.position.x = mountX + amplitude * 0.082 * Math.sin(t * 23);
    carrier.position.y = mountY + amplitude * 0.058 * Math.sin(t * 17);
    carrier.rotation.z = amplitude * 0.041 * Math.cos(t * 21);
    // One mechanical rear curtain. Unfold, dwell and re-stack for live view.
    const travel =
      kind === 'stabilize'
        ? 0
        : THREE.MathUtils.smoothstep(t, 0.08, 0.43) - THREE.MathUtils.smoothstep(t, 0.65, 1);
    slats.forEach((slat, i) => {
      slat.position.y = THREE.MathUtils.lerp(1.52 + i * 0.025, -0.99 + i * 0.495, travel);
    });
    if (t === 1) motion = undefined;
    return true;
  };

  // =========================================================================
  // 8. INTERCHANGEABLE E-MOUNT LENSES
  // =========================================================================
  const lensGroup = registerPart('fe40g-lens');
  const lensOrigin = new THREE.Vector3(mountX, mountY, flangeZ);
  lensGroup.position.copy(lensOrigin);
  // Body cap, including the tapered edge and three lugs visible from behind.
  const bodyCap = registerPart('body-cap');
  bodyCap.visible = false;
  addMesh(bodyCap, flutedWheel(2.83, 0.47, 112), paperTintMat, rubberMat, {
    pos: [0, 0, 0.26],
    rot: [Math.PI / 2, 0, 0],
    edgeAngle: 39,
    partId: 'body-cap',
  });
  const capRim = revolved([
    [0.488, 2.77],
    [0.56, 2.69],
    [0.59, 2.58],
    [0.59, 2.33],
    [0.51, 2.24],
    [0.51, 0.001],
  ]);
  addMesh(bodyCap, capRim, paperWhiteMat, shell, { partId: 'body-cap', edgeAngle: 28 });
  addMesh(bodyCap, new THREE.TorusGeometry(2.13, 0.026, 8, 96), paperTintMat, rubberMat, {
    pos: [0, 0, 0.511],
    noEdges: true,
  });
  addMesh(bodyCap, new THREE.CylinderGeometry(0.068, 0.068, 0.03, 20), paperDarkMat, satin, {
    pos: [0, 2.46, 0.594],
    rot: [Math.PI / 2, 0, 0],
    noEdges: true,
  });
  mark(bodyCap, 'SONY', 2.92, 0.64, 0, 0, 0.523, 'front', true, 'bold 108px Georgia');
  addMesh(bodyCap, bayonetLands(true), paperTintMat, rubberMat, { partId: 'body-cap' });
  addMesh(
    bodyCap,
    revolved([
      [-0.367, 2.125],
      [-0.345, 2.162],
      [0.035, 2.162],
      [0.035, 2.125],
      [-0.367, 2.125],
    ]),
    paperTintMat,
    shell,
    { partId: 'body-cap' },
  );
  interactiveTargets.push({
    mesh: bodyCap,
    partId: 'body-cap',
    action: 'remove-cap',
    label: ['E 卡口机身盖', 'E-mount body cap'],
    hint: ['点击旋转取下', 'Click to twist it off'],
  });

  let switchPreview: LensSwitchPreview | undefined;
  let lensSettings: LensSettings = {
    apertureX100: DEFAULT_LENS.apertureMinX100,
    focalMm: DEFAULT_LENS.focalMinMm,
    focusPosition: 50,
    manualFocus: false,
    filter: false,
    hood: false,
  };
  const lensTargets = new WeakMap<THREE.Object3D, Interactive3DTarget>();
  const lensCache = new Map<LensId, ReturnType<typeof buildLens>>();
  let activeLens: ReturnType<typeof buildLens>;
  // One E-mount interface for the three barrels. Build it only when it
  // becomes exposed. Coordinates are relative to the mating plane z = 0.
  const buildRearMount = () => {
    const rear = new THREE.Group();
    rear.name = 'lens-bayonet';
    const metal = turnedSteel();
    const ring = bayonetFlange(true);
    const turn = { rot: [0, Math.PI, 0] as [number, number, number] };
    addMesh(rear, ring.plate, paperWhiteMat, metal, { ...turn, edgeAngle: 38 });
    addMesh(rear, ring.heads, paperTintMat, chromeSteelMat, { ...turn, noEdges: true });
    addMesh(rear, ring.recesses, paperDarkMat, rubberMat, { ...turn, noEdges: true });
    addMesh(rear, new THREE.CircleGeometry(0.14, 24), paperDarkMat, rubberMat, {
      ...turn,
      pos: [pinX, pinY, 0.18],
      noEdges: true,
    });
    addMesh(rear, bayonetLands(true), paperWhiteMat, metal, { edgeAngle: 36 });
    const collar = revolved([
      [-0.36, 2.142],
      [-0.337, 2.157],
      [-0.076, 2.157],
      [-0.041, 2.183],
      [-0.012, 2.249],
      [0.034, 2.249],
      [0.034, 2.099],
      [0.169, 2.099],
      [0.169, 1.998],
      [-0.295, 1.998],
      [-0.295, 2.128],
      [-0.36, 2.128],
      [-0.36, 2.142],
    ]);
    addMesh(rear, collar, paperTintMat, metal, { edgeAngle: 35 });
    // Clipped sides on the rear light baffle leave clearance for the
    // contact strip while shielding the rim of the last optical element.
    const baffle = new THREE.Shape();
    baffle.absarc(0, 0, 2.008, 0, 2 * Math.PI, false);
    baffle.holes.push(roundedRectShape(2.98, 3.202, 1.18));
    addMesh(
      rear,
      toCreasedNormals(
        new THREE.ExtrudeGeometry(baffle, {
          depth: 0.44,
          bevelThickness: 0.014,
          bevelSize: 0.016,
          bevelSegments: 2,
          curveSegments: 24,
        }),
      ),
      paperTintMat,
      rubberMat,
      { pos: [0, 0, -0.304], edgeAngle: 36 },
    );
    const shoulder = revolved(
      [
        [-0.36, 2.128],
        [-0.295, 2.128],
        [-0.295, 1.998],
        [-0.347, 1.998],
        [-0.36, 2.012],
        [-0.36, 2.128],
      ],
      80,
      Math.PI * 2 - 1.41,
    ).rotateZ(0.705);
    addMesh(rear, shoulder, paperTintMat, metal, { edgeAngle: 36 });
    const carrier = revolved(
      [
        [-0.301, 1.808],
        [-0.346, 1.864],
        [-0.346, 2.127],
        [-0.301, 2.127],
        [-0.301, 1.808],
      ],
      48,
      1.405,
    ).rotateZ(-0.7025);
    addMesh(rear, carrier, paperDarkMat, blackAnodizedMat, { edgeAngle: 40 });
    // Countersunk radial fasteners stay below the body-side land radius.
    const fasteners = [0.16, 2.02, 3.61].map((a) =>
      buttonCap(0.072, 0.036)
        .rotateZ(-Math.PI / 2)
        .translate(2.15, 0, -0.192)
        .rotateZ(a),
    );
    const slots = [0.16, 2.02, 3.61].flatMap((a) =>
      [0, Math.PI / 2].map((b) =>
        new THREE.BoxGeometry(0.005, 0.094, 0.019)
          .rotateX(a + b)
          .translate(2.168, 0, -0.192)
          .rotateZ(a),
      ),
    );
    addMesh(rear, mergeGeometries(fasteners), paperWhiteMat, chromeSteelMat, { noEdges: true });
    addMesh(rear, mergeGeometries(slots), paperDarkMat, rubberMat, { noEdges: true });
    const pads = MOUNT_CONTACTS.map(({ x, y }) =>
      slab(0.164, 0.023, 0.113, 0.023, 0.008)
        .rotateX(Math.PI / 2)
        .rotateZ(Math.atan2(x, -y))
        .translate(x, y, -0.3475),
    );
    addMesh(rear, mergeGeometries(pads), paperWhiteMat, goldPinMat, { noEdges: true });
    return rear;
  };
  let rearMount: THREE.Group | undefined;
  let lensView: 'body' | 'glass' | 'rear' = 'body';
  const buildLens = (id: LensId) => {
    const assembly = new THREE.Group();
    const { bands, controls, glass } = HOUSINGS[id];
    const length = LENS_SPECS[id].barrelLengthMm / 10;
    const radius = LENS_SPECS[id].barrelDiameterMm / 20;
    const compact = id === 'fe40g';
    const partId = 'fe40g-lens';
    const control = (mesh: THREE.Mesh, action: Interactive3DAction, label: Copy) => {
      lensTargets.set(mesh, {
        mesh,
        action,
        label,
        partId: 'fe40g',
        hint:
          action === 'step-aperture'
            ? ['轻点切换 A 档 · 拖动调光圈', 'Tap for the A position · Drag to change the aperture']
            : action === 'toggle-hood' && spec.suppliedHood
              ? ['轻点取下 · 长按翻转', 'Tap to remove · Hold to reverse']
              : action.startsWith('step')
                ? ['拖动调节', 'Drag to adjust']
                : action === 'toggle-af' || action === 'toggle-click'
                  ? ['点击或沿滑槽拖动切换', 'Click or slide to switch']
                  : ['点击拆下', 'Click to remove'],
      });
    };
    const anchors = new Map<string, THREE.Object3D>();
    const anchor = (key: string, parent: THREE.Object3D, x: number, y: number, z: number) => {
      const point = new THREE.Object3D();
      point.position.set(x, y, z);
      parent.add(point);
      anchors.set(key, point);
    };
    const rings: THREE.Group[] = [];
    const front = new THREE.Group();
    const carriage = new THREE.Group();
    assembly.add(front, carriage);
    const cam = HOUSINGS[id].zoom;
    if (cam) {
      const start = cam.tube[0];
      const tube = revolved([
        ...cam.tube,
        [length - 0.24, radius],
        [length - 0.045, radius],
        [length, radius - 0.05],
        [length, radius - 0.18],
        [length - 0.16, radius - 0.23],
        [length - 0.18, glass],
        [start[0], glass],
        start,
      ]);
      addMesh(carriage, tube, paperWhiteMat, blackAnodizedMat, { partId, edgeAngle: 32 });
    }
    if (!compact) {
      addMesh(assembly, new THREE.CylinderGeometry(0.087, 0.092, 0.026, 24), paperWhiteMat, paperWhiteMat, {
        pos: [0, 3.02, 0.5],
        partId,
      });
    }
    if (compact) {
      addMesh(
        assembly,
        new THREE.CircleGeometry(0.108, 24).rotateY(Math.PI / 2),
        paperWhiteMat,
        paperWhiteMat,
        { pos: [3.048, 0, 0.49], partId },
      );
      // Wrap the model and focal length engravings on the fixed sleeves.
      for (const [text, r, z, w, h] of [
        ['FE 2.5/40 G', 3.048, 0.59, 1.82, 0.36],
        ['40', 3.179, 1.73, 0.62, 0.55],
      ] as const) {
        const label = mark(
          assembly,
          text,
          w,
          h,
          0,
          0,
          z,
          'front',
          true,
          '500 ' + Math.round((464 * h) / w) + 'px Arial',
        );
        label.geometry.dispose();
        label.geometry = new THREE.CylinderGeometry(
          r,
          r,
          h,
          24,
          1,
          true,
          Math.PI - w / (2 * r),
          w / r,
        ).rotateX(Math.PI / 2);
      }
      addMesh(front, new THREE.CircleGeometry(0.048, 16), paperDarkMat, redAccentMat, {
        pos: [0, 3.192, length + 0.002],
        noEdges: true,
      });
      addMesh(assembly, new THREE.CylinderGeometry(0.051, 0.051, 0.012, 16), paperDarkMat, redAccentMat, {
        pos: [0, 3.31, length - 0.116],
        noEdges: true,
      });
      for (const [name, a, width] of [
        ['E-mount', -0.25, 0.95],
        ['SONY', Math.PI, 1.2],
      ] as const) {
        const label = mark(
          assembly,
          name,
          width,
          0.21,
          0,
          0,
          0.49,
          'front',
          true,
          name === 'SONY' ? 'bold 114px Georgia' : '500 102px Arial',
        );
        const arc = width / 3.05;
        label.geometry.dispose();
        label.geometry = new THREE.CylinderGeometry(
          3.05,
          3.05,
          0.21,
          16,
          1,
          true,
          a + Math.PI / 2 - arc / 2,
          arc,
        ).rotateX(Math.PI / 2);
      }
    }
    addMesh(assembly, outerBarrel(id), paperWhiteMat, blackAnodizedMat, { partId, edgeAngle: 32 });
    for (const [start, end, r] of bands) {
      const metal = !rings.length || compact;
      const ring = ribbedBand(start, end, r, metal ? 128 : 164, metal ? 0.041 : 0.055);
      const pivot = new THREE.Group();
      const index = rings.length;
      const name = index === 0 ? 'aperture' : index === bands.length - 1 ? 'focus' : 'zoom';
      const angle = index === 0 ? 0.77 : name === 'zoom' ? 0.22 : 1.06;
      anchor(name, assembly, Math.cos(angle) * r, Math.sin(angle) * r, (start + end) / 2);
      rings.push(pivot);
      assembly.add(pivot);
      const mesh = addMesh(pivot, ring, paperKnurlMat, metal ? blackAnodizedMat : ribRubber, {
        partId,
        noEdges: true,
      });
      if (!index) control(mesh, 'step-aperture', ['光圈环', 'Aperture ring']);
      else if (index === bands.length - 1) control(mesh, 'step-focus', ['对焦环', 'Focus ring']);
      else control(mesh, 'step-zoom', ['变焦环', 'Zoom ring']);
    }
    const lineRing = new THREE.MeshBasicMaterial({ map: makeLensFrontTexture(true, id), toneMapped: false });
    const studioRing = new THREE.MeshStandardMaterial({
      map: makeLensFrontTexture(false, id),
      metalness: 0.08,
      roughness: 0.69,
    });
    addMesh(front, new THREE.RingGeometry(glass, radius - 0.22, 96), lineRing, studioRing, {
      pos: [0, 0, length - 0.155],
      partId,
    });
    // Annular retainer and stepped anti-reflection ribs around the front element.
    const retaining = revolved(
      [
        [length - 0.18, glass + 0.135],
        [length - 0.108, glass + 0.108],
        [length - 0.108, glass + 0.056],
        [length - 0.143, glass - 0.012],
        [length - 0.24, glass - 0.012],
      ],
      80,
    );
    addMesh(front, retaining, paperTintMat, blackAnodizedMat, { partId, edgeAngle: 40 });
    // Keep a clear annulus for the three inscriptions. Shallow concentric
    // baffles lead into the glass, with a recessed 49 mm filter seat outside.
    const grooves = (
      compact
        ? [1.122, 1.166, 1.21, 1.254, 1.298, 1.342, 1.386, 1.43, 1.89, 1.945, 2.002, 2.06, 2.75, 2.84]
        : [glass + 0.178]
    ).map((r) => new THREE.TorusGeometry(r, 0.014, 4, 96).translate(0, 0, length - 0.148));
    if (compact) {
      const seat = revolved([
        [-0.156, 2.68],
        [-0.115, 2.642],
        [-0.051, 2.59],
        [-0.046, 2.48],
        [-0.078, 2.45],
        [-0.095, 2.47],
        [-0.113, 2.45],
        [-0.132, 2.47],
        [-0.155, 2.45],
      ]);
      addMesh(front, seat, paperTintMat, blackAnodizedMat, { pos: [0, 0, length], partId, edgeAngle: 48 });
    }
    addMesh(front, mergeGeometries(grooves), paperTintMat, rubberMat, { noEdges: true });
    const capAngle = compact ? 0.56 : 0.31;
    const sphereRadius = glass / Math.sin(capAngle);
    const sag = sphereRadius * (1 - Math.cos(capAngle));
    addMesh(
      front,
      new THREE.SphereGeometry(sphereRadius, 64, 12, 0, Math.PI * 2, 0, capAngle),
      paperGlassMat,
      objective,
      {
        pos: [0, 0, length - 0.16 - sphereRadius],
        rot: [Math.PI / 2, 0, 0],
        noEdges: true,
      },
    );
    const spec = LENS_SPECS[id];
    const iris = makeIris(spec.blades, glass);
    const irisZ = length - sag - 0.26;
    const backing = addMesh(assembly, new THREE.CircleGeometry(glass, 80), paperDarkMat, rubberMat, {
      pos: [0, 0, irisZ - 0.05],
      noEdges: true,
      partId,
    });
    const diaphragm = addMesh(assembly, iris.faces, paperTintMat, buttonMat, {
      pos: [0, 0, irisZ],
      noEdges: true,
      partId,
    });
    const seams = new THREE.LineSegments(iris.lines, inkEdgeMat);
    seams.position.z = irisZ + 0.006;
    assembly.add(seams);
    for (const mesh of [backing, diaphragm]) control(mesh, 'step-aperture', ['光圈叶片', 'Aperture blades']);
    // The apparent exit pupil uses the same live blades and blade seams as
    // the front view. Its depth and magnification are illustrative.
    const buildExitPupil = () => {
      const cell = new THREE.Group();
      const radius = compact ? 1.28 : 1.386;
      const lip = revolved([
        [-0.189, radius],
        [-0.189, radius + 0.048],
        [-0.15, radius + 0.096],
        [-0.15, 1.69],
        [0.164, 1.69],
        [0.164, radius],
        [-0.189, radius],
      ]);
      addMesh(cell, lip, paperTintMat, blackAnodizedMat, { edgeAngle: 35 });
      const curve = compact ? 0.41 : 0.32;
      const sphere = radius / Math.sin(curve);
      const coating = coatedGlassMat.clone();
      coating.color.setHex(compact ? 0x341828 : 0x102932);
      coating.opacity = 0.31;
      // Incoming light and the weaker return from the second surface move
      // across the convex exit element as the viewer orbits the lens.
      coating.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
          vec3 viewDir = normalize(vViewPosition);
          vec3 ray = inverseTransformDirection(reflect(-viewDir, normal), viewMatrix);
          vec2 p = ray.xy / max(0.65, 1. - ray.z);
          vec2 spot = (p - vec2(-0.11, 0.09)) * vec2(13., 20.);
          vec2 ghost = (p - vec2(0.19, -0.09)) * vec2(15., 11.);
          float edge = pow(1. - abs(dot(viewDir, normal)), 1.45);
          outgoingLight *= vec3(0.45, 0.47, 0.55);
          outgoingLight += vec3(0.19, 0.32, 0.27) * exp(-dot(spot, spot))
            + vec3(0.064, 0.165, 0.146) * exp(-dot(ghost, ghost)) + edge * vec3(0.19, 0.1, 0.28);
          #include <opaque_fragment>
        `,
        );
      };
      coating.iridescenceThicknessRange = [325, 490];
      const surface = new THREE.SphereGeometry(sphere, 64, 12, 0, Math.PI * 2, 0, curve);
      addMesh(cell, surface, paperGlassMat, coating, {
        pos: [0, 0, sphere * Math.cos(curve) + 0.027],
        rot: [-Math.PI / 2, 0, 0],
        noEdges: true,
      });
      const pupil = new THREE.Group();
      pupil.rotation.y = Math.PI;
      pupil.position.z = 0.114;
      pupil.scale.setScalar(radius / glass);
      cell.add(pupil);
      const blades = addMesh(pupil, iris.faces, paperTintMat, buttonMat, { noEdges: true });
      const dark = addMesh(pupil, backing.geometry, paperDarkMat, rubberMat, {
        pos: [0, 0, -0.05],
        noEdges: true,
      });
      const outline = seams.clone();
      outline.position.z = 0.006;
      pupil.add(outline);
      for (const mesh of [blades, dark])
        control(mesh, 'step-aperture', ['后组 · 光圈叶片', 'Rear group · Aperture blades']);
      return cell;
    };
    let exitPupil: THREE.Group | undefined;
    const exposeMount = (visible: boolean) => {
      if (!visible) {
        if (!exitPupil?.parent) return;
        exitPupil.removeFromParent();
        rearMount?.removeFromParent();
        return;
      }
      if (exitPupil?.parent === assembly) return;
      rearMount ??= buildRearMount();
      exitPupil ??= buildExitPupil();
      assembly.add(rearMount, exitPupil);
      applyMaterials();
    };
    anchor('contacts', assembly, 0, -2.047, -0.359);
    anchor('lug', assembly, 2.17 * Math.cos(0.55), 2.17 * Math.sin(0.55), -0.36);
    anchor('socket', assembly, pinX, pinY, 0);
    anchor('pupil', assembly, -0.52, 0.42, -0.21);
    const fitScale = (pivot: THREE.Group, zoom: boolean) => {
      const { geometry, map, z, r } = barrelScale(id, zoom);
      const ink = new THREE.MeshBasicMaterial({
        map,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      });
      const paint = ink.clone();
      ink.color.setHex(0x151519);
      addMesh(pivot, geometry, ink, paint, { noEdges: true });
      const half = zoom ? 0.186 : 0.224;
      const sleeve = addMesh(
        pivot,
        revolved([
          [z - half, r - 0.044],
          [z - half + 0.015, r - 0.009],
          [z + half - 0.015, r - 0.009],
          [z + half, r - 0.044],
        ]),
        paperWhiteMat,
        blackAnodizedMat,
        { partId, edgeAngle: 40 },
      );
      control(
        sleeve,
        zoom ? 'step-zoom' : 'step-aperture',
        zoom ? ['变焦环', 'Zoom ring'] : ['光圈环', 'Aperture ring'],
      );
      const index = addMesh(
        assembly,
        new THREE.BoxGeometry(0.038, 0.021, zoom ? 0.095 : 0.125),
        paperDarkMat,
        paperWhiteMat,
        { pos: [0, r - 0.012, z - (zoom ? 0.25 : 0.376)], noEdges: true },
      );
      control(
        index,
        zoom ? 'step-zoom' : 'step-aperture',
        zoom ? ['焦距标记', 'Focal length mark'] : ['光圈标记', 'Aperture mark'],
      );
    };
    fitScale(rings[0], false);
    if (cam) fitScale(rings[1], true);
    const [z, r] = controls;
    const panel = new THREE.Group();
    panel.position.z = z;
    assembly.add(panel);
    // Both buttons operate the same focus hold in landscape and portrait.
    for (const angle of compact ? [0] : [0, Math.PI / 2]) {
      const holder = new THREE.Group();
      holder.rotation.z = angle;
      panel.add(holder);
      const bezel = revolved(
        [
          [-0.08, 0.568],
          [0.075, 0.568],
          [0.115, 0.528],
          [0.115, 0.433],
          [0.08, 0.412],
          [-0.04, 0.412],
        ],
        40,
      ).rotateY(Math.PI / 2);
      addMesh(holder, bezel, paperTintMat, blackAnodizedMat, { pos: [r, 0, 0], partId });
      const button = addMesh(holder, buttonCap(0.405, 0.19), paperWhiteMat, buttonMat, {
        pos: [r + 0.061, 0, 0],
        rot: [0, 0, -Math.PI / 2],
        partId,
      });
      registerPressAnim(button, new THREE.Vector3(-1, 0, 0), 0.073);
      lensTargets.set(button, {
        mesh: button,
        action: 'hold-focus',
        label: ['对焦保持', 'Focus hold'],
        hint: ['按住锁定自动对焦 · 松开恢复', 'Hold to lock autofocus · Release to resume'],
        partId: 'fe40g',
      });
    }
    // A separate detent switch sits on the grip side of the compact prime.
    // Rotate its carrier, keeping local +Y pointed towards the ON legend.
    const clickTab = compact ? new THREE.Group() : null;
    if (clickTab) {
      const carrier = new THREE.Group();
      carrier.rotation.z = 0.54;
      panel.add(carrier);
      const seat = addMesh(
        carrier,
        slab(1.034, 0.114, 0.664, 0.102, 0.024).rotateZ(Math.PI / 2),
        paperTintMat,
        blackAnodizedMat,
        { pos: [-r, 0, 0], partId },
      );
      const slot = addMesh(
        carrier,
        slab(0.942, 0.046, 0.564, 0.08, 0.016).rotateZ(Math.PI / 2),
        paperDarkMat,
        rubberMat,
        { pos: [-r - 0.048, 0, 0], partId },
      );
      carrier.add(clickTab);
      clickTab.position.set(-r - 0.106, 0.154, 0);
      const pad = addMesh(
        clickTab,
        slab(0.594, 0.129, 0.507, 0.064, 0.021).rotateZ(Math.PI / 2),
        paperWhiteMat,
        buttonMat,
        { partId },
      );
      const ridges = Array.from({ length: 7 }, (_, i) =>
        new THREE.CylinderGeometry(0.022, 0.022, 0.43, 8)
          .rotateX(Math.PI / 2)
          .translate(-0.067, (i - 3) * 0.074, 0),
      );
      const knurl = addMesh(clickTab, mergeGeometries(ridges), paperDarkMat, blackAnodizedMat, {
        noEdges: true,
      });
      for (const mesh of [seat, slot, pad, knurl])
        control(mesh, 'toggle-click', ['CLICK · 光圈环档位', 'CLICK · Aperture ring clicks']);
      anchor('click', clickTab, -0.092, 0, 0);
      for (const [name, y, width] of [
        ['CLICK', 0.827, 0.64],
        ['ON', 0.622, 0.32],
        ['OFF', -0.63, 0.41],
      ] as const) {
        const text = mark(
          carrier,
          name,
          width,
          0.19,
          -r - 0.012,
          0,
          0,
          'front',
          true,
          '600 ' + Math.round(110 / width) + 'px Arial',
        );
        text.rotation.y = -Math.PI / 2;
        text.position.applyAxisAngle(new THREE.Vector3(0, 0, 1), -y / r);
        text.rotateOnWorldAxis(new THREE.Vector3(0, 0, 1), -y / r);
      }
    }
    const badge = new THREE.Group();
    badge.rotation.z = 0.404;
    panel.add(badge);
    addMesh(badge, slab(0.557, 0.096, 0.729, 0.115, 0.018).rotateZ(Math.PI / 2), paperTintMat, rubberMat, {
      pos: [r - 0.012, 0, 0],
      noEdges: true,
    });
    addMesh(
      badge,
      slab(0.51, 0.115, 0.68, 0.11, 0.022).rotateZ(Math.PI / 2),
      paperDarkMat,
      compact || id === 'fe2070g' ? shell : sonyOrangeMat,
      { pos: [r, 0, 0], noEdges: true },
    );
    const logo = mark(badge, 'G', 0.55, 0.46, r + 0.066, 0, 0, 'side', false, 'bold 395px Arial');
    logo.material.color.setHex(0xffffff);
    const toggle = new THREE.Group();
    toggle.rotation.z = -0.49;
    panel.add(toggle);
    const switchSeat = addMesh(
      toggle,
      slab(1.05, 0.158, 0.59, 0.095, 0.025).rotateZ(Math.PI / 2),
      paperDarkMat,
      rubberMat,
      { pos: [r, 0, 0], partId },
    );
    const switchLip = addMesh(
      toggle,
      slab(1.13, 0.11, 0.667, 0.115, 0.023).rotateZ(Math.PI / 2),
      paperTintMat,
      blackAnodizedMat,
      { pos: [r, 0, 0], partId },
    );
    control(switchLip, 'toggle-af', 'AF / MF');
    const slider = addMesh(
      toggle,
      slab(0.62, 0.138, 0.48, 0.072, 0.019).rotateZ(Math.PI / 2),
      paperTintMat,
      buttonMat,
      { pos: [r + 0.094, 0.175, 0], partId },
    );
    const stripe = addMesh(slider, new THREE.BoxGeometry(0.01, 0.038, 0.405), paperDarkMat, paperWhiteMat, {
      pos: [0.07, 0, 0],
      noEdges: true,
    });
    control(stripe, 'toggle-af', 'AF / MF');
    for (const side of [-1, 1]) {
      const label = mark(
        toggle,
        side > 0 ? 'AF' : 'MF',
        0.32,
        0.22,
        r + 0.01,
        0,
        0,
        'side',
        true,
        '600 294px Arial',
      );
      label.position.applyAxisAngle(new THREE.Vector3(0, 0, 1), (side * 0.66) / r);
      label.rotateOnWorldAxis(new THREE.Vector3(0, 0, 1), (side * 0.66) / r);
    }
    control(slider, 'toggle-af', 'AF / MF');
    control(switchSeat, 'toggle-af', 'AF / MF');
    anchor('switch', slider, 0.074, 0, 0);
    const filter = new THREE.Group();
    const hood = new THREE.Group();
    const thread = spec.filterMm / 20;
    anchor('filter', filter, 0, thread + 0.06, 0.31);
    const hoodLip = new THREE.Object3D();
    if (spec.suppliedHood) {
      hoodLip.position.set(0, -(radius + 1), 2.68);
      hood.add(hoodLip);
      // The exposed bayonet remains a hit target when the shade is in the bag.
      const bayonet = addMesh(
        carriage,
        revolved([
          [-0.46, radius - 0.02],
          [-0.42, radius + 0.025],
          [-0.04, radius + 0.025],
          [0, radius - 0.05],
        ]),
        paperTintMat,
        blackAnodizedMat,
        { pos: [0, 0, length], partId, edgeAngle: 35 },
      );
      lensTargets.set(bayonet, {
        mesh: bayonet,
        action: 'toggle-hood',
        label: spec.suppliedHood,
        hint: ['轻点装卸遮光罩 · 长按翻转', 'Tap to attach or remove the hood · Hold to reverse'],
        partId: 'fe40g',
      });
      anchor('hood', carriage, 0.8 * radius, -0.6 * radius, length);
    } else anchor('hood', hood, (radius + 0.06) * 0.8, -(radius + 0.06) * 0.6, 0);
    const frame = addMesh(
      filter,
      revolved([
        [0, thread],
        [0.04, thread + 0.07],
        [0.31, thread + 0.07],
        [0.36, thread],
        [0.36, thread - 0.13],
        [0, thread - 0.13],
        [0, thread],
      ]),
      paperTintMat,
      blackAnodizedMat,
      { partId, edgeAngle: 25 },
    );
    control(frame, 'toggle-filter', ['保护滤镜', 'Protective filter']);
    const clear = new THREE.MeshBasicMaterial({
      color: 0x92b9d3,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
    });
    addMesh(filter, new THREE.CircleGeometry(thread - 0.12, 96), clear, clear, {
      pos: [0, 0, 0.22],
      noEdges: true,
    });
    mark(
      filter,
      'Ø' + spec.filterMm,
      0.42,
      0.11,
      0,
      thread - 0.055,
      0.365,
      'front',
      true,
      'bold 126px Arial',
    );
    const shade = addMesh(hood, hoodShell(id), paperTintMat, rubberMat, { partId, edgeAngle: 34 });
    const hoodName: Copy = spec.suppliedHood
      ? [spec.suppliedHood + ' 遮光罩', spec.suppliedHood + ' lens hood']
      : ['遮光罩', 'Lens hood'];
    control(shade, 'toggle-hood', hoodName);
    const bead = addMesh(
      hood,
      new THREE.TorusGeometry(radius + (spec.suppliedHood ? 0.21 : 0.06), 0.028, 8, 96),
      paperDarkMat,
      shell,
      { pos: [0, 0, 0.09], noEdges: true },
    );
    control(bead, 'toggle-hood', hoodName);
    if (spec.suppliedHood) {
      const dot = addMesh(
        hood,
        new THREE.CylinderGeometry(0.062, 0.062, 0.015, 16),
        paperDarkMat,
        redAccentMat,
        { pos: [0, radius + 0.212, -0.12], noEdges: true },
      );
      control(dot, 'toggle-hood', hoodName);
      const code = mark(hood, spec.suppliedHood, 1.68, 0.24, 0, 0, -0.105, 'front', true, '600 68px Arial');
      code.geometry.dispose();
      code.geometry = new THREE.CylinderGeometry(
        radius + 0.215,
        radius + 0.215,
        0.24,
        24,
        1,
        true,
        Math.PI / 2 - 0.2,
        0.4,
      ).rotateX(Math.PI / 2);
    }
    const hoodSeat = anchors.get('hood')!;
    let ringAngle = autoIrisAngle(spec);
    let firstFrame = true;
    let flip = 0,
      lastFlipTime = 0;
    let hoodTravel = 0,
      filterTravel = 0,
      opening = 1,
      zoom = 0,
      focus = 0;
    const zoomable = spec.focalMinMm !== spec.focalMaxMm;
    const moveAccessory = (group: THREE.Group, travel: number, spacing: number) => {
      if (travel === 0) {
        if (group.parent) group.removeFromParent();
        return;
      }
      if (!group.parent) assembly.add(group);
      group.position.z =
        carriage.position.z + length + 0.01 + Math.max(0, 0.72 - travel) * 3 + explodeCur * spacing;
      group.rotation.z = Math.min(0.28, 1 - travel) * (group === filter ? 8 : 2.2);
    };
    const tick = (step: (value: number, target: number) => number, now: number) => {
      const {
        apertureX100,
        focalMm,
        focusPosition,
        mfSwitch,
        filter: useFilter,
        hood: useHood,
      } = lensSettings;
      const ratio = step(opening, Math.min(1, spec.apertureMinX100 / apertureX100));
      if (ratio !== opening) iris.update(ratio);
      opening = ratio;
      zoom = step(zoom, zoomable ? zoomExtension(id, focalMm) : 0);
      carriage.position.z = zoom;
      focus = step(focus, (focusPosition - 50) * 0.04);
      if (clickTab)
        clickTab.position.y =
          switchPreview?.action === 'toggle-click'
            ? switchPreview.position * 0.154
            : step(clickTab.position.y, lensSettings.clickStops === false ? -0.154 : 0.154);
      slider.position.y =
        switchPreview?.action === 'toggle-af'
          ? switchPreview.position * 0.175
          : step(slider.position.y, mfSwitch ? -0.175 : 0.175);
      const ring = lensSettings.ringAperture;
      const targetAngle = ring == null ? autoIrisAngle(spec) : irisTurn(spec.apertureMinX100 / ring);
      ringAngle = firstFrame ? targetAngle : step(ringAngle, targetAngle);
      rings[0].rotation.z = ringAngle;
      rings[rings.length - 1].rotation.z = focus;
      if (rings.length === 3) rings[1].rotation.z = zoomAngle(zoom);
      // Accessories already on a lens should not fly in on startup or a lens swap.
      const orientation = lensSettings.reversed ? 1 : 0;
      if (firstFrame || !hoodTravel) flip = orientation;
      if (firstFrame) {
        firstFrame = false;
        hoodTravel = Number(useHood);
        filterTravel = Number(useFilter);
      }
      // Clear the hood before threading a filter. Re-seat it afterwards.
      const filtering = filterTravel !== Number(useFilter);
      hoodTravel = step(hoodTravel, useHood && !filtering ? 1 : 0);
      if (!hoodTravel) filterTravel = step(filterTravel, Number(useFilter));
      moveAccessory(filter, filterTravel, 2.4);
      moveAccessory(hood, hoodTravel, 4.6);
      const turning = useHood && flip !== orientation;
      if (turning) {
        // Unlock, clear the barrel and filter, turn end-for-end, then re-seat.
        const delta = Math.min(42, now - lastFlipTime) / 850;
        flip += THREE.MathUtils.clamp(orientation - flip, -delta, delta);
      }
      lastFlipTime = now;
      if (spec.suppliedHood) {
        const lift = Math.min(flip, 1 - flip);
        hood.position.z += 6.25 * THREE.MathUtils.smoothstep(lift, 0.05, 0.3);
        hood.rotation.order = 'ZYX';
        hood.rotation.y = Math.PI * THREE.MathUtils.smoothstep(flip, 0.3, 0.7);
        hood.rotation.z += 0.62 * THREE.MathUtils.smoothstep(lift, 0, 0.06);
        anchors.set('hood', hoodTravel ? hoodLip : hoodSeat);
      }
      front.position.z = zoom + explodeCur * 1.35;
      diaphragm.position.z = zoom + irisZ + explodeCur * 0.68;
      seams.position.z = diaphragm.position.z + 0.006;
      backing.position.z = diaphragm.position.z - 0.05;
      if (cutaway?.stack.parent) cutaway.position();
      return turning;
    };
    // Lazy: the cutaway shares the live iris buffers and is never traversed
    // or drawn while looking at the assembled camera.
    const buildStack = () => {
      const stack = new THREE.Group();
      const groups = OPTICAL_GROUPS[id];
      const stop = Math.floor(groups.length / 2);
      const spacing = compact ? 0.92 : 1.26;
      const stopRadius = compact ? glass : 1.88;
      const bladePaper = paperTintMat.clone();
      const bladeMetal = buttonMat.clone();
      bladePaper.side = bladeMetal.side = THREE.DoubleSide;
      const aperture = addMesh(stack, iris.faces, bladePaper, bladeMetal, { noEdges: true });
      aperture.scale.setScalar(stopRadius / glass);
      const outline = new THREE.LineSegments(iris.lines, inkEdgeMat);
      outline.position.z = 0.006;
      const rearOutline = outline.clone();
      rearOutline.position.z = -0.022;
      aperture.add(outline, rearOutline);
      control(aperture, 'step-aperture', ['光圈叶片', 'Aperture blades']);
      const stopRing = addMesh(
        stack,
        revolved(
          [
            [-0.11, stopRadius],
            [-0.11, stopRadius + 0.16],
            [0.11, stopRadius + 0.16],
            [0.11, stopRadius],
            [-0.11, stopRadius],
          ],
          64,
        ),
        paperDarkMat,
        blackAnodizedMat,
      );
      control(stopRing, 'step-aperture', ['光圈', 'Aperture']);
      const blue = objective.clone();
      blue.side = THREE.DoubleSide;
      blue.opacity = 0.48;
      blue.color.setHex(0x4b8ba3);
      const violet = blue.clone();
      violet.color.setHex(0x7764a4);
      const slice = new THREE.MeshStandardMaterial({
        color: 0x9ec6d3,
        roughness: 0.29,
        side: THREE.DoubleSide,
      });
      const alternate = slice.clone();
      alternate.color.setHex(0x938bbd);
      const cutPaper = paper(0xd7dde0);
      cutPaper.side = THREE.DoubleSide;
      const units = groups.map(([r, back, face, joint], i) => {
        const cell = new THREE.Group();
        stack.add(cell);
        const surfaces = joint === undefined ? [back, face] : [back, joint, face];
        for (let j = 1; j < surfaces.length; j++) {
          const { shell, section } = glassElement(r, surfaces[j - 1], surfaces[j]);
          const z = (j - surfaces.length / 2) * 0.26 - 0.13;
          addMesh(cell, shell, paperGlassMat, j === 1 ? blue : violet, { pos: [0, 0, z], noEdges: true });
          const cut = addMesh(cell, section, cutPaper, j === 1 ? slice : alternate, { pos: [0, 0, z] });
          if (i === 2) control(cut, 'step-focus', ['对焦镜组', 'Focus group']);
          if (zoomable && i > stop) control(cut, 'step-zoom', ['变焦镜组', 'Zoom group']);
        }
        const half = joint === undefined ? 0.13 : 0.26;
        addMesh(
          cell,
          revolved(
            [
              [-half, r],
              [-half + 0.035, r + 0.023],
              [half - 0.035, r + 0.023],
              [half, r],
            ],
            40,
            Math.PI,
          ),
          paperTintMat,
          blackAnodizedMat,
        );
        // Project the leader onto the cut surface even for steep menisci.
        const center = (back + face) * 0.5;
        if (i === 2) anchor('focusGroup', cell, 0, r * 0.5, center * 0.75);
        if (zoomable && i === groups.length - 3) anchor('zoomGroup', cell, 0, r * 0.5, center * 0.75);
        return cell;
      });
      const rim = stopRadius + 0.16;
      anchor('stop', stack, -rim * 0.8, -rim * 0.6, 0);
      const position = () =>
        units.forEach((cell, i) => {
          const station = i - stop + (i >= stop ? 1 : 0);
          cell.position.z =
            station * spacing +
            (Math.max(0, station) * zoom) / (groups.length - stop) +
            (i === 2 ? focus * 0.23 : 0);
        });
      position();
      return { stack, position };
    };
    let cutaway: ReturnType<typeof buildStack> | undefined;
    const inspect = (visible: boolean) => {
      if (visible) {
        cutaway ??= buildStack();
        sceneRoot.add(cutaway.stack);
        applyMaterials();
      } else cutaway?.stack.removeFromParent();
    };
    const reset = () => {
      filter.removeFromParent();
      hood.removeFromParent();
      firstFrame = true;
      zoom = focus = 0;
      carriage.position.z = 0;
      opening = 1;
      iris.update(opening);
    };
    return { assembly, tick, front, anchors, reset, inspect, exposeMount };
  };
  const setLensView = (view: typeof lensView) => {
    lensView = view;
    root.visible = view === 'body';
    activeLens.inspect(view === 'glass');
    const parent = view === 'rear' ? sceneRoot : lensGroup;
    if (activeLens.assembly.parent !== parent) parent.add(activeLens.assembly);
    activeLens.exposeMount(view === 'rear');
  };
  const setLens = (id: LensId) => {
    let lens = lensCache.get(id);
    if (!lens) {
      lens = buildLens(id);
      lensCache.set(id, lens);
    }
    if (activeLens === lens) return;
    activeLens?.inspect(false);
    activeLens?.exposeMount(false);
    activeLens?.assembly.removeFromParent();
    activeLens = lens;

    lens.reset();
    lensSettings = {
      apertureX100: LENS_SPECS[id].apertureMinX100,
      focalMm: LENS_SPECS[id].focalMinMm,
      manualFocus: false,
      focusPosition: 50,
      hood: false,
      filter: false,
    };
    setLensView(lensView);
    applyMaterials();
  };
  // =========================================================================
  // 9. CORNER VIEWFINDER AND DIOPTER
  // =========================================================================
  const lcdTexture = new THREE.CanvasTexture(lcdCanvas);
  lcdTexture.colorSpace = THREE.SRGBColorSpace;
  lcdTexture.generateMipmaps = false;
  lcdTexture.minFilter = THREE.LinearFilter;
  lcdTexture.magFilter = THREE.LinearFilter;
  lcdTexture.anisotropy = 8;

  const evfGroup = registerPart('evf');
  const evfX = 4.6;
  const evfY = 2.55;
  const opticX = evfX + 0.145;
  const cushion = new THREE.MeshStandardMaterial({ color: 0x212125, roughness: 0.83 });
  addMesh(evfGroup, slab(2.87, 0.24, 1.65, 0.21).rotateX(Math.PI / 2), paperTintMat, blackAnodizedMat, {
    pos: [evfX, evfY, -2.016],
    partId: 'evf',
  });
  addMesh(evfGroup, eyecup().scale(1, 1, 0.86), paperTintMat, cushion, {
    pos: [evfX, evfY, -2.064],
    edgeAngle: 39,
    partId: 'evf',
  });
  const eyeSeat = addMesh(
    evfGroup,
    slab(1.61, 0.16, 1.12, 0.12).rotateX(Math.PI / 2),
    paperDarkMat,
    rubberMat,
    { pos: [opticX, evfY, -2.39], partId: 'evf' },
  );
  // Blackened steps around the recessed rectangular exit window.
  const ocularLip = roundedRectShape(1.53, 1.035, 0.12);
  ocularLip.holes.push(roundedRectShape(1.32, 0.883, 0.066));
  const eyepiece = new THREE.ExtrudeGeometry(ocularLip, {
    depth: 0.082,
    bevelThickness: 0.016,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 5,
  });
  addMesh(evfGroup, eyepiece, paperTintMat, blackAnodizedMat, {
    pos: [opticX, evfY, -2.568],
    partId: 'evf',
    edgeAngle: 36,
  });
  const ocular = new THREE.Group();
  ocular.position.set(opticX, evfY, -2.48);
  evfGroup.add(ocular);
  const mask = roundedRectShape(0.91, 0.685, 0.145);
  mask.holes.push(roundedRectShape(0.735, 0.511, 0.095));
  addMesh(
    ocular,
    new THREE.ExtrudeGeometry(mask, {
      depth: 0.022,
      bevelThickness: 0.012,
      bevelSize: 0.01,
      bevelSegments: 2,
      curveSegments: 5,
    }),
    paperDarkMat,
    blackAnodizedMat,
    { pos: [0, 0, -0.035], edgeAngle: 38 },
  );
  const lens = coatedGlassMat.clone();
  lens.color.setHex(0x244f42);
  lens.opacity = 0.47;
  const exitLens = new THREE.PlaneGeometry(0.76, 0.55, 24, 18);
  const coords = exitLens.attributes.position;
  for (let i = 0; i < coords.count; i++) {
    const x = coords.getX(i) / 0.38,
      y = coords.getY(i) / 0.275;
    coords.setZ(i, 0.051 * (1 - x * x) * (1 - y * y));
  }
  exitLens.computeVertexNormals();
  addMesh(ocular, exitLens.rotateY(Math.PI), paperGlassMat, lens, { noEdges: true });
  const finder = finderDisplay(lcdTexture);
  finder.mesh.position.set(opticX, evfY, -2.54);
  evfGroup.add(finder.mesh);
  const windowMat = coatedGlassMat.clone();
  windowMat.opacity = 0.32;
  windowMat.color.setHex(0x523951);
  const cover = addMesh(evfGroup, new THREE.PlaneGeometry(1.32, 0.89), paperGlassMat, windowMat, {
    pos: [opticX, evfY, -2.566],
    rot: [0, Math.PI, 0],
    partId: 'evf',
    noEdges: true,
  });
  let proximity = false;
  let finderDirty = false;
  const updateFinder = () => {
    const live = proximity && powerAngleTarget !== 0;
    const calibration = (proximity || activePartId === 'diopter') && !live;
    finder.update(live, calibration, eyeAngle / 0.25);
    lcdScreen.material.color.setHex(live ? 0x000000 : 0xffffff);
    ocular.visible = !finder.mesh.visible;
    cover.visible = !finder.mesh.visible;
  };
  // EVF Infrared Eye-Sensor dual window + knurled diopter wheel
  const eyeSensor = new THREE.Group();
  eyeSensor.position.set(evfX - 1.055, evfY, -2.772);
  eyeSensor.rotation.set(0.046, 0.035, 0);
  eyeSensor.userData.partId = 'evf';
  evfGroup.add(eyeSensor);
  addMesh(
    eyeSensor,
    slab(0.315, 0.085, 0.68, 0.145, 0.022).rotateX(Math.PI / 2),
    paperTintMat,
    blackAnodizedMat,
  );
  addMesh(eyeSensor, slab(0.247, 0.033, 0.6, 0.12, 0.009).rotateX(Math.PI / 2), paperDarkMat, rubberMat, {
    pos: [0, 0, -0.042],
  });
  for (const y of [-0.137, 0.137]) {
    addMesh(
      eyeSensor,
      new THREE.SphereGeometry(0.083, 16, 10).scale(1, 1, 0.4),
      paperGlassMat,
      coatedGlassMat,
      { pos: [0, y, -0.058], noEdges: true },
    );
  }
  for (const mesh of [eyeSensor, finder.mesh, ocular, eyeSeat]) {
    interactiveTargets.push({
      mesh,
      action: 'toggle-finder',
      partId: 'evf',
      label: ['目镜与眼部传感器', 'Eyepiece and eye sensor'],
      hint: ['点击模拟靠近或移开眼睛', 'Click to move your eye closer or away'],
    });
  }
  const eyePivot = new THREE.Group();
  eyePivot.position.set(evfX - 1.84, evfY - 0.12, -2.105);
  evfGroup.add(eyePivot);
  // Moulded surround bridges the eyecup and the diopter recess.
  const diopterSeat = new THREE.Shape();
  diopterSeat.moveTo(0.57, -0.515);
  diopterSeat.lineTo(0, -0.515);
  diopterSeat.absarc(0, 0, 0.515, -Math.PI / 2, -Math.PI * 1.5, true);
  diopterSeat.lineTo(0.57, 0.515);
  diopterSeat.closePath();
  const boreDial = new THREE.Path();
  boreDial.absarc(0, 0, 0.397, 0, Math.PI * 2, false);
  diopterSeat.holes.push(boreDial);
  addMesh(
    evfGroup,
    toCreasedNormals(
      new THREE.ExtrudeGeometry(diopterSeat, {
        depth: 0.075,
        bevelSize: 0.018,
        bevelThickness: 0.018,
        bevelSegments: 2,
      }),
    ),
    paperTintMat,
    shell,
    { pos: [eyePivot.position.x, eyePivot.position.y, -2.034], partId: 'diopter' },
  );
  addMesh(evfGroup, new THREE.TorusGeometry(0.371, 0.035, 8, 48), paperTintMat, blackAnodizedMat, {
    pos: [eyePivot.position.x, eyePivot.position.y, -2.025],
    partId: 'diopter',
  });
  addMesh(eyePivot, flutedWheel(0.34, 0.23, 32), paperWhiteMat, buttonMat, {
    rot: [Math.PI / 2, 0, 0],
    edgeAngle: 38,
    partId: 'diopter',
  });
  addMesh(eyePivot, buttonCap(0.215, 0.068), paperTintMat, rubberMat, {
    pos: [0, 0, -0.119],
    rot: [-Math.PI / 2, 0, 0],
    noEdges: true,
    partId: 'diopter',
  });
  const dialGrooves = Array.from({ length: 24 }, (_, i) =>
    new THREE.BoxGeometry(0.024, 0.079, 0.012).translate(0, 0.282, -0.118).rotateZ((i * Math.PI) / 12),
  );
  addMesh(eyePivot, mergeGeometries(dialGrooves), paperDarkMat, blackAnodizedMat, { noEdges: true });
  addMesh(eyePivot, new THREE.TorusGeometry(0.223, 0.016, 8, 48), paperTintMat, buttonMat, {
    pos: [0, 0, -0.116],
    noEdges: true,
  });
  addMesh(eyePivot, slab(0.043, 0.029, 0.115, 0.021, 0.009), paperDarkMat, chromeSteelMat, {
    pos: [0, 0.144, -0.154],
    rot: [Math.PI / 2, 0, 0],
    noEdges: true,
  });
  mark(evfGroup, '−', 0.2, 0.2, 3.062, 2.79, -2.057, 'back', true, 'bold 420px Arial');
  mark(evfGroup, '+', 0.2, 0.2, 2.46, 2.79, -2.057, 'back', true, 'bold 420px Arial');
  interactiveTargets.push({
    mesh: eyePivot,
    action: 'step-eye',
    partId: 'diopter',
    label: ['屈光度调节', 'Diopter adjustment'],
    hint: ['拖动调节目镜清晰度', 'Drag to adjust the finder sharpness'],
  });

  // =========================================================================
  // 10. VARI-ANGLE ARTICULATED LCD WITH LIVE FIRMWARE CANVAS
  // =========================================================================
  const lcdGroup = registerPart('lcd');
  // Recess in the fixed rear casting, visible when the screen swings out.
  const pocket = roundedRectShape(7.66, 5.14, 0.17);
  pocket.holes.push(roundedRectShape(7.51, 4.99, 0.125));
  const pocketLip = new THREE.ExtrudeGeometry(pocket, {
    depth: 0.06,
    bevelSize: 0.015,
    bevelThickness: 0.015,
    bevelSegments: 2,
  });
  addMesh(root, pocketLip, paperTintMat, blackAnodizedMat, { pos: [1.63, -0.87, -1.89] });
  addMesh(root, slab(7.48, 0.052, 4.96, 0.115, 0.012).rotateX(Math.PI / 2), paperWhiteMat, rubberMat, {
    pos: [1.63, -0.87, -1.824],
  });
  const stops = [-2.9, 1.16].map((y) =>
    slab(0.19, 0.035, 0.43, 0.075, 0.008)
      .rotateX(Math.PI / 2)
      .translate(-1.98, y, -1.862),
  );
  addMesh(root, mergeGeometries(stops), paperDarkMat, blackAnodizedMat, { noEdges: true });

  // The paired circular ribs are pressed into the stationary recess, clear
  // of the panel back at z = -1.918 when the screen is stowed.
  const pocketRibs = [2.45, 2.54].map((radius) =>
    new THREE.TorusGeometry(radius, 0.017, 6, 54, 2.51)
      .rotateZ(Math.PI - 1.255)
      .translate(6.13, -0.87, -1.853),
  );
  addMesh(root, mergeGeometries(pocketRibs), paperTintMat, buttonMat, { noEdges: true });
  const tab = new THREE.Shape();
  tab.moveTo(5.44, 0.45);
  tab.lineTo(5.01, 0.16);
  tab.lineTo(5.01, -1.9);
  tab.lineTo(5.44, -2.19);
  tab.closePath();
  addMesh(
    root,
    new THREE.ExtrudeGeometry(tab, {
      depth: 0.017,
      bevelSize: 0.013,
      bevelThickness: 0.009,
      bevelSegments: 2,
    }),
    paperTintMat,
    shell,
    { pos: [0, 0, -1.869] },
  );
  const anchors = [
    [5.22, -0.87],
    [2.46, 1.365],
  ];
  const cups = anchors.map(([x, y]) =>
    revolved(
      [
        [0, 0.174],
        [0.024, 0.157],
        [0.024, 0.129],
        [0.005, 0.118],
      ],
      24,
    )
      .rotateY(Math.PI)
      .translate(x, y, -1.873),
  );
  const fastenerFaces = anchors.map(([x, y]) =>
    buttonCap(0.11, 0.044)
      .rotateX(-Math.PI / 2)
      .translate(x, y, -1.866),
  );
  const cuts = anchors.flatMap(([x, y]) =>
    [0.48, 0.48 + Math.PI / 2].map((angle) =>
      new THREE.BoxGeometry(0.148, 0.029, 0.007).rotateZ(angle).translate(x, y, -1.889),
    ),
  );
  addMesh(root, mergeGeometries(cups), paperTintMat, blackAnodizedMat);
  addMesh(root, mergeGeometries(fastenerFaces), paperTintMat, buttonMat, { noEdges: true });
  addMesh(root, mergeGeometries(cuts), paperDarkMat, rubberMat, { noEdges: true });

  // The fixed knuckles straddle the rotating hinge barrel. The cross shaft
  // turns with the barrel, while the panel spins around the shaft itself.
  const lcdPivot = new THREE.Group();
  lcdPivot.position.set(LCD_HINGE.x, LCD_HINGE.y, LCD_HINGE.z);
  lcdGroup.add(lcdPivot);
  const fixed = new THREE.Group();
  fixed.position.copy(lcdPivot.position);
  lcdGroup.add(fixed);
  for (const sign of [-1, 1]) {
    addMesh(fixed, slab(0.727, 1.64, 0.597, 0.196), paperTintMat, shell, {
      pos: [-0.1, sign * 1.704, 0.062],
      partId: 'lcd',
    });
    addMesh(fixed, new THREE.CylinderGeometry(0.245, 0.245, 0.125, 40), paperDarkMat, rubberMat, {
      pos: [0, sign * 0.852, 0],
      partId: 'lcd',
    });
    addMesh(fixed, new THREE.CylinderGeometry(0.268, 0.268, 0.032, 40), paperTintMat, satin, {
      pos: [0, sign * 0.833, 0],
      noEdges: true,
    });
  }
  const barrel = new THREE.Group();
  lcdPivot.add(barrel);
  addMesh(barrel, new THREE.CylinderGeometry(0.286, 0.286, 1.61, 48), paperTintMat, blackAnodizedMat, {
    partId: 'lcd',
  });
  addMesh(
    barrel,
    revolved(
      [
        [0, 0.115],
        [0.018, 0.104],
        [0.018, 0.083],
        [0, 0.074],
      ],
      24,
    ).rotateY(Math.PI / 2),
    paperTintMat,
    buttonMat,
    { pos: [0.277, 0.34, 0], partId: 'lcd' },
  );
  addMesh(barrel, new THREE.CircleGeometry(0.079, 24).rotateY(Math.PI / 2), paperDarkMat, rubberMat, {
    pos: [0.287, 0.34, 0],
  });
  // Short rotating bridge covers the wiring between the two hinge axes.
  addMesh(barrel, slab(0.365, 1.54, 0.437, 0.08, 0.026), paperTintMat, shell, {
    pos: [-0.298, 0, 0],
    partId: 'lcd',
  });
  addMesh(barrel, new THREE.CylinderGeometry(0.199, 0.199, 0.54, 40), paperDarkMat, rubberMat, {
    pos: [-0.397, 0, 0],
    rot: [0, 0, Math.PI / 2],
    partId: 'lcd',
  });
  addMesh(barrel, new THREE.TorusGeometry(0.197, 0.019, 8, 40), paperWhiteMat, chromeSteelMat, {
    pos: [-LCD_HINGE.shaft + 0.018, 0, 0],
    rot: [0, Math.PI / 2, 0],
    noEdges: true,
  });
  for (const mesh of [fixed, barrel])
    interactiveTargets.push({
      mesh,
      action: 'cycle-lcd',
      label: ['双轴侧翻屏铰链', 'Vari-angle screen hinge'],
      hint: [
        '横拖开合 · 竖拖翻转 · 点击切换姿态',
        'Drag sideways to open or close · Drag vertically to rotate · Click for the next position',
      ],
      partId: 'lcd',
    });
  const lcdSwivelPivot = new THREE.Group();
  lcdSwivelPivot.position.x = -LCD_HINGE.shaft;
  lcdPivot.add(lcdSwivelPivot);

  const lcdW = LCD_HINGE.width;
  const lcdCenter = -lcdW / 2 - LCD_HINGE.inset;
  const lcdH = 5.04;
  const lcdFrameShape = roundedRectShape(lcdW, lcdH, 0.18);
  const lcdFrameGeo = new THREE.ExtrudeGeometry(lcdFrameShape, {
    depth: 0.36,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.03,
    bevelSegments: 3,
  });
  lcdFrameGeo.center();
  const lcdBezelMesh = addMesh(lcdSwivelPivot, lcdFrameGeo, paperWhiteMat, blackAnodizedMat, {
    pos: [lcdCenter, 0, -0.04],
    partId: 'lcd',
  });
  interactiveTargets.push({
    mesh: lcdBezelMesh,
    action: 'cycle-lcd',
    label: ['3.0" 侧翻全向屏边框', '3.0" vari-angle screen frame'],
    hint: [
      '横拖开合 · 竖拖翻转 · 点击切换姿态',
      'Drag sideways to open or close · Drag vertically to rotate · Click for the next position',
    ],
    partId: 'lcd',
  });

  const trim = roundedRectShape(lcdW - 0.155, lcdH - 0.155, 0.135);
  trim.holes.push(roundedRectShape(lcdW - 0.216, lcdH - 0.216, 0.105));
  const gasket = new THREE.ExtrudeGeometry(trim, { depth: 0.01, bevelEnabled: false });
  const lcdTrim = addMesh(lcdSwivelPivot, gasket, paperDarkMat, rubberMat, {
    pos: [lcdCenter, 0, -0.265],
    noEdges: true,
    partId: 'lcd',
  });
  // Inset glass surround follows the offset clear area of the panel.
  const border = roundedRectShape(lcdW - 0.245, lcdH - 0.245, 0.098);
  const apertureHole = new THREE.Path(
    roundedRectShape(6.375, 4.255, 0.025)
      .getPoints(4)
      .map((p) => p.add(new THREE.Vector2(-0.24, 0.02))),
  );
  border.holes.push(apertureHole);
  const maskMat = new THREE.MeshStandardMaterial({ color: 0x0e0f12, roughness: 0.24, metalness: 0.11 });
  const bezelGlass = addMesh(
    lcdSwivelPivot,
    new THREE.ExtrudeGeometry(border, {
      depth: 0.007,
      bevelEnabled: false,
      curveSegments: 5,
    }),
    paperTintMat,
    maskMat,
    { pos: [lcdCenter, 0, -0.259], noEdges: true },
  );
  const lcdBack = addMesh(
    lcdSwivelPivot,
    slab(lcdW - 0.14, 0.056, lcdH - 0.14, 0.14, 0.02).rotateX(Math.PI / 2),
    paperTintMat,
    shell,
    { pos: [lcdCenter, 0, 0.186], partId: 'lcd' },
  );
  // Make both faces and the trim respond to the same gesture as the bezel.
  for (const mesh of [lcdTrim, lcdBack, bezelGlass])
    interactiveTargets.push({
      mesh,
      action: 'cycle-lcd',
      partId: 'lcd',
      label: ['翻折屏外框', 'Screen housing'],
      hint: [
        '横拖开合 · 竖拖翻转 · 点击切换姿态',
        'Drag sideways to open or close · Drag vertically to rotate · Click for the next position',
      ],
    });
  const screws = [-1, 1].flatMap((x) =>
    [-1, 1].map((y) =>
      new THREE.CylinderGeometry(0.055, 0.055, 0.012, 16)
        .rotateX(Math.PI / 2)
        .translate(lcdCenter + x * 3.46, y * 2.22, 0.216),
    ),
  );
  addMesh(lcdSwivelPivot, mergeGeometries(screws), paperDarkMat, blackAnodizedMat, { noEdges: true });

  // Keep the live sRGB framebuffer independent of the body finish and ink style.
  // Wider hinge-side border, with the touch plane centred in the clear aperture.
  const displayX = lcdCenter - 0.24;
  const lcdMat = new THREE.MeshBasicMaterial({ map: lcdTexture, toneMapped: false });
  lcdMat.onBeforeCompile = (shader) => {
    shader.uniforms.displayAlpha = displayAlpha;
    shader.fragmentShader = `
      uniform float displayAlpha;
      ${shader.fragmentShader}`.replace('#include <dithering_fragment>', 'gl_FragColor.a = displayAlpha;');
  };
  const lcdScreen = new THREE.Mesh(new THREE.PlaneGeometry(6.36, 4.24), lcdMat);
  lcdScreen.rotation.y = Math.PI;
  lcdScreen.position.set(displayX, 0.02, -0.257);
  lcdSwivelPivot.add(lcdScreen);
  interactiveTargets.push({
    mesh: lcdScreen,
    action: 'lcd-touch',
    label: ['3.0" 实时触控 LCD', '3.0" live touch LCD'],
    hint: [
      '点击屏幕任意位置直接触控对焦 (AF-S) 或确认',
      'Tap anywhere on the screen to focus (AF-S) or confirm',
    ],
    partId: 'lcd',
  });

  // Crisp ink border around LCD viewport
  const lcdOutline = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.PlaneGeometry(6.38, 4.26)),
    inkEdgeMat,
  );
  lcdOutline.rotation.y = Math.PI;
  lcdOutline.position.set(displayX, 0.02, -0.259);
  lcdSwivelPivot.add(lcdOutline);

  // =========================================================================
  // 11. REFINED REAR CONTROLS, SLEEK THUMB RIDGE & 4-WAY WHEEL (-X, -Z)
  // =========================================================================
  const rearGroup = registerPart('rear-controls');
  const rearZ = -2.18;
  // Finger clearance for lifting the monitor, beside the playback button.
  const panel = new THREE.Shape();
  panel.moveTo(-6.09, 1.74);
  panel.quadraticCurveTo(-6.09, 1.91, -5.93, 1.91);
  panel.lineTo(-2.4, 1.91);
  panel.quadraticCurveTo(-2.27, 1.91, -2.27, 1.78);
  panel.lineTo(-2.27, -1.78);
  panel.bezierCurveTo(-2.27, -2.1, -2.81, -2.17, -2.81, -2.63);
  panel.lineTo(-2.81, -3.29);
  panel.lineTo(-5.92, -3.29);
  panel.quadraticCurveTo(-6.09, -3.29, -6.09, -3.11);
  panel.closePath();
  const casting = new THREE.ExtrudeGeometry(panel, {
    depth: 0.38,
    bevelSize: 0.065,
    bevelThickness: 0.065,
    bevelSegments: 4,
    curveSegments: 14,
  });
  addMesh(rearGroup, toCreasedNormals(casting), paperTintMat, shell, {
    pos: [0, 0, rearZ + 0.065],
    partId: 'rear-controls',
    edgeAngle: 36,
  });
  // The rubber thumb rest curves around the wheel and continues to the base.
  addMesh(rearGroup, thumbCushion(), paperGripMat, leatherMat, {
    pos: [0, 0, rearZ],
    edgeAngle: 44,
    partId: 'rear-controls',
  });
  // The back dial emerges through a narrow rounded recess in the shell.
  addMesh(rearGroup, slab(1.54, 0.078, 0.45, 0.12, 0.025).rotateX(Math.PI / 2), paperDarkMat, rubberMat, {
    pos: [-3.2, 2.64, -2.0],
    partId: 'rear-dial',
  });
  const dialHood = slab(1.58, 0.145, 0.1, 0.045, 0.019).rotateX(Math.PI / 2);
  addMesh(rearGroup, dialHood, paperTintMat, shell, {
    pos: [-3.2, 2.878, -2.032],
    partId: 'rear-dial',
  });
  const rearDial = addMesh(rearGroup, flutedWheel(0.78, 0.32, 56), paperTintMat, blackAnodizedMat, {
    pos: [-3.2, 2.64, -1.65],
    edgeAngle: 35,
    partId: 'rear-dial',
  });
  const c1 = addMesh(rearGroup, buttonCap(0.265, 0.16, true), paperTintMat, buttonMat, {
    pos: [-1.42, 2.64, -2.02],
    rot: [Math.PI / 2, 0, 0],
    partId: 'c1',
  });
  c1.scale.x = 1.22;
  const c1Label = mark(rearGroup, 'C1', 0.44, 0.22, -1.42, 2.64, -2.109, 'back', true, 'bold 225px Arial');

  c1.attach(c1Label);
  clickableButtons.push({ mesh: c1, keyCode: SONY_KEY.C1, label: 'C1' });
  registerPressAnim(c1, new THREE.Vector3(0, 0, 1), 0.09);
  interactiveTargets.push({
    mesh: c1,
    action: 'key',
    label: 'C1',
    hint: ['发送自定义按键', 'Send the custom key'],
    keyCode: SONY_KEY.C1,
    partId: 'c1',
  });
  const buttonSeats: THREE.BufferGeometry[] = [
    new THREE.TorusGeometry(0.29, 0.024, 8, 40)
      .scale(1.22, 1, 1)
      .translate(-1.42, 2.64, -2.018)
      .toNonIndexed(),
  ];
  const centerFinish = turnedSteel();
  centerFinish.color.setHex(0x424247);
  centerFinish.roughness = 0.43;
  const addRearButton = (
    x: number,
    y: number,
    r: number,
    keyCode: number,
    label: string,
    legendText: string,
    partId: string,
  ) => {
    const menu = label === 'MENU';
    const center = keyCode === SONY_KEY.ENTER;
    const z = menu ? -2 : rearZ;
    const cap = menu
      ? slab(1.04, 0.16, 0.404, 0.194, 0.053).rotateX(Math.PI / 2)
      : buttonCap(r, 0.16, true).rotateX(Math.PI / 2);
    const btn = addMesh(rearGroup, cap, paperWhiteMat, center ? centerFinish : buttonMat, {
      pos: [x, y, z - 0.055],
      partId,
    });
    const socket = menu
      ? slab(1.127, 0.053, 0.482, 0.234, 0.02).rotateX(Math.PI / 2)
      : new THREE.TorusGeometry(r + 0.038, 0.022, 8, 40).toNonIndexed();
    buttonSeats.push(socket.translate(x, y, z - 0.016));
    btn.userData.keyCode = keyCode;
    btn.userData.keyLabel = label;
    clickableButtons.push({ mesh: btn, keyCode, label });
    registerPressAnim(btn, new THREE.Vector3(0, 0, 1), 0.09);
    interactiveTargets.push({
      mesh: btn,
      action: 'key',
      label: [`机背 ${label} 按键`, `${label} button`],
      hint:
        keyCode === SONY_KEY.FN
          ? ['发送原生 Fn 键', 'Send the native Fn key']
          : [`点击直接向真机固件发送 ${label} 信号`, `Click to send ${label} to the real firmware`],
      keyCode,
      partId,
    });

    if (legendText === 'play' || legendText === 'bin') {
      const mat = rearPrint(legendText);
      markings.push(mat);
      const icon = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.4), mat);
      icon.rotation.y = Math.PI;
      icon.position.z = -0.088;
      btn.add(icon);
    } else if (legendText) {
      const width = menu ? 0.786 : r * 1.74;
      const size = menu ? 151 : Math.min(297, Math.floor(787 / legendText.length));
      const legend = mark(
        rearGroup,
        legendText,
        width,
        0.29,
        x,
        y,
        z - 0.142,
        'back',
        true,
        'bold ' + size + 'px Arial',
      );
      btn.attach(legend);
    }
  };

  addRearButton(-0.13, 2.64, 0.22, 0x1ab, 'MENU', 'MENU', 'menu-btn');
  addRearButton(-3.17, 1.54, 0.4, SONY_KEY.AF_ON, 'AF-ON', 'AF-ON', 'af-on');
  addRearButton(-3.17, 0.41, 0.3, SONY_KEY.FN, 'Fn', 'Fn', 'rear-fn');

  // Refined 4-Way Control Wheel with recessed well, knurled outer ring & directional legends
  const wheelX = -3.94;
  const wheelY = -1.23;
  addMesh(rearGroup, new THREE.RingGeometry(0.39, 1.088, 80), paperDarkMat, rubberMat, {
    pos: [wheelX, wheelY, rearZ - 0.008],
    rot: [0, Math.PI, 0],
    partId: 'control-wheel',
  });
  addMesh(rearGroup, new THREE.TorusGeometry(1.066, 0.031, 8, 80), paperTintMat, shell, {
    pos: [wheelX, wheelY, rearZ - 0.016],
    noEdges: true,
    partId: 'control-wheel',
  });
  // Tilt in body coordinates; the scroll angle must not rotate the D-pad.
  const rocker = new THREE.Group();
  rocker.position.set(wheelX, wheelY, rearZ);
  rearGroup.add(rocker);
  const wheelFinish = blackAnodizedMat.clone();
  wheelFinish.roughness = 0.36;
  wheelFinish.metalness = 0.52;
  const wheel = addMesh(rocker, rearWheel(), paperTintMat, wheelFinish, {
    edgeAngle: 38,
    partId: 'control-wheel',
  });
  const housingPrint = rearPrint('housing');
  markings.push(housingPrint);
  const legends = new THREE.Mesh(new THREE.PlaneGeometry(3, 4.75), housingPrint);
  legends.rotation.y = Math.PI;
  legends.position.set(wheelX, wheelY + 0.875, rearZ - 0.007);
  rearGroup.add(legends);
  for (const [mesh, action, label, partId] of [
    [frontDial, 'step-aperture', ['前拨轮 · 光圈', 'Front dial · Aperture'], 'grip'],
    [rearDial, 'step-speed', ['后拨轮 · 快门速度', 'Rear dial · Shutter speed'], 'rear-dial'],
  ] as const)
    interactiveTargets.push({
      mesh,
      action,
      label,
      partId,
      hint: ['拖动或滚轮调节', 'Drag or scroll to adjust'],
    });
  const dpadSpecs = [
    { dx: 0, dy: 1, code: SONY_KEY.UP, label: 'UP (DISP)' },
    { dx: 0, dy: -1, code: SONY_KEY.DOWN, label: 'DOWN' },
    { dx: 1, dy: 0, code: SONY_KEY.LEFT, label: 'LEFT' },
    { dx: -1, dy: 0, code: SONY_KEY.RIGHT, label: 'RIGHT (ISO)' },
  ];
  let wheelPress = dpadSpecs[0];
  // Directions stay fixed relative to the body while the knurled ring rotates.
  const directions = dpadSpecs.map((d): Interactive3DTarget => ({
    mesh: wheel,
    action: 'key' as const,
    label: [`控制轮 ${d.label}`, `Control wheel ${d.label}`],
    hint: ['轻点导航 · 拖动调 ISO', 'Tap to navigate · Drag for ISO'],
    keyCode: d.code,
    partId: 'control-wheel',
  }));
  const ring: Interactive3DTarget = {
    mesh: wheel,
    action: 'step-iso',
    label: ['控制轮 · ISO', 'Control wheel · ISO'],
    hint: ['拖动调节', 'Drag to adjust'],
    partId: 'control-wheel',
    resolveHit: (point) => {
      const p = rocker.worldToLocal(point.clone());
      if (Math.min(Math.abs(p.x), Math.abs(p.y)) > 0.34) return ring;
      return directions[Math.abs(p.y) > Math.abs(p.x) ? (p.y > 0 ? 0 : 1) : p.x > 0 ? 2 : 3];
    },
  };
  interactiveTargets.push(ring);
  registerPressAnim(rocker, new THREE.Vector3(0, 0, 1), 0.033);
  for (const d of dpadSpecs) clickableButtons.push({ mesh: rocker, keyCode: d.code, label: d.label });
  addRearButton(wheelX, wheelY, 0.398, SONY_KEY.ENTER, 'ENTER', '', 'control-wheel');
  addRearButton(-3.48, -2.85, 0.342, SONY_KEY.PLAY, 'PLAY', 'play', 'playback');
  addRearButton(-4.72, -2.85, 0.342, SONY_KEY.C2, 'C2 / DELETE', 'bin', 'c2');
  addMesh(rearGroup, mergeGeometries(buttonSeats), paperTintMat, rubberMat, { noEdges: true });
  // SD card access indicator LED
  const paperLed = paperOrangeMat.clone();
  const accessLed = redAccentMat.clone();
  addMesh(rearGroup, new THREE.CylinderGeometry(0.055, 0.055, 0.05, 14), paperLed, accessLed, {
    pos: [-2.98, -2.38, rearZ - 0.01],
    rot: [Math.PI / 2, 0, 0],
    noEdges: true,
    partId: 'rear-controls',
  });

  // =========================================================================
  // 12. SIDE I/O DOORS, STRAP LUGS & BASEPLATE (+X & -Y)
  // =========================================================================
  const portsGroup = registerPart('ports');
  const lids = new Map<Bay, THREE.Mesh>();
  const mechanisms = new Map<
    Bay,
    {
      hinge: THREE.Group;
      contents: THREE.Group;
      items: Map<string, THREE.Group>;
      angle: number;
      travel: number;
      plugs: Map<string, number>;
    }
  >();
  let bays: BayState = {};
  const addBay = (id: Bay, x: number, y: number, z: number) => {
    const hinge = new THREE.Group();
    hinge.position.set(x, y, z);
    const contents = new THREE.Group();
    contents.visible = false;
    portsGroup.add(hinge, contents);
    const items = new Map<string, THREE.Group>();
    mechanisms.set(id, { hinge, contents, items, angle: 0, travel: 0, plugs: new Map() });
    interactiveTargets.push({
      mesh: hinge,
      action: 'bay',
      partId: id,
      label: ['仓盖', 'Cover'],
      hint: ['点击开合', 'Click to open or close'],
    });
    const accessory = (item: string, label: Copy) => {
      const mesh = new THREE.Group();
      items.set(item, mesh);
      contents.add(mesh);
      interactiveTargets.push({
        mesh,
        action: 'bay',
        item,
        partId: id,
        label,
        hint:
          id === 'battery-base'
            ? [
                '点击弹出或推回 · 弹出后可在面板取出',
                'Click to eject or push in · Remove it from the card once ejected',
              ]
            : id === 'sd-card'
              ? ['点击弹出或推回 · 长按取出', 'Click to eject or push in · Hold to remove']
              : ['点击插拔线缆', 'Click to plug or unplug the cable'],
      });
      return mesh;
    };
    return { hinge, contents, accessory };
  };

  // The three covers share the lens-side hinge edge. Coordinates are in cm.
  for (const [id, y, height] of [
    ['io-ports', 1.32, 1.14],
    ['sd-card', -0.53, 2.51],
    ['hdmi', -2.53, 1.4],
  ] as const) {
    const { hinge, contents, accessory } = addBay(id, 6.15, y, 0.98);
    const plate = (h: number, d: number, t: number, r: number) =>
      slab(h, t, d, r, 0.012).rotateZ(-Math.PI / 2);
    lids.set(
      id,
      addMesh(hinge, plate(height, 2.3, 0.1, 0.12), paperWhiteMat, shell, {
        pos: [0, 0, -1.15],
        partId: id,
      }),
    );
    addMesh(hinge, plate(height - 0.19, 2.06, 0.044, 0.09), paperTintMat, rubberMat, {
      pos: [-0.069, 0, -1.15],
    });
    addMesh(contents, slab(0.28, height * 0.56, 0.12, 0.045, 0.013), paperTintMat, rubberMat, {
      pos: [6.305, y, 0.956],
      partId: id,
    });
    addMesh(hinge, new THREE.CylinderGeometry(0.066, 0.066, height - 0.29, 16), paperTintMat, buttonMat, {
      pos: [0, 0, -0.023],
    });
    // The legends are on the socket panel, never on the closed covers.
    if (id === 'sd-card') {
      addMesh(hinge, plate(1.18, 0.72, 0.018, 0.12), paperTintMat, rubberMat, { pos: [0.058, 0, -0.99] });
      addMesh(hinge, plate(0.88, 0.21, 0.049, 0.048), paperWhiteMat, buttonMat, { pos: [0.084, 0, -1.08] });
      mark(contents, 'PUSH', 0.47, 0.16, 6.25, y + 0.52, 0.46, 'side');
      mark(contents, 'IN/OUT', 0.47, 0.16, 6.25, y + 0.33, 0.46, 'side');
      mark(contents, 'SD II', 0.53, 0.19, 6.25, y - 0.44, 0.46, 'side');
    } else if (id === 'io-ports') {
      mark(contents, 'PLUG IN POWER', 1.02, 0.135, 6.25, y + 0.39, 0.15, 'side', true, 'bold 64px Arial');
      mark(contents, 'CHG', 0.37, 0.14, 6.25, y - 0.31, -0.16, 'side');
    } else {
      mark(contents, 'HDMI', 0.71, 0.2, 6.25, y + 0.55, -0.05, 'side');
    }
    addMesh(contents, plate(height, 2.3, 0.06, 0.12), paperTintMat, rubberMat, {
      pos: [6.2, y, -0.17],
      partId: id,
    });
    if (id === 'sd-card') {
      const card = accessory('card', ['SD 卡', 'SD card']);
      addMesh(contents, plate(2.48, 0.48, 0.045, 0.06), paperTintMat, buttonMat, { pos: [6.25, y, -0.54] });
      const slot = addMesh(contents, plate(2.44, 0.31, 0.04, 0.04), paperDarkMat, blackAnodizedMat, {
        pos: [6.26, y, -0.54],
      });
      interactiveTargets.push({
        mesh: slot,
        action: 'bay',
        item: 'card',
        partId: id,
        label: ['SD 卡', 'SD card'],
        hint: ['点击弹出或推回', 'Click to eject or push in'],
      });
      // Full-size SD, with the keyed corner facing into the body.
      const outline = new THREE.Shape();
      outline.moveTo(-1.59, -1.19);
      outline.lineTo(1.51, -1.19);
      outline.quadraticCurveTo(1.59, -1.19, 1.59, -1.11);
      outline.lineTo(1.59, 1.11);
      outline.quadraticCurveTo(1.59, 1.19, 1.51, 1.19);
      outline.lineTo(-1.27, 1.19);
      outline.lineTo(-1.59, 0.87);
      outline.closePath();
      const cardBody = new THREE.ExtrudeGeometry(outline, {
        depth: 0.19,
        bevelSize: 0.01,
        bevelThickness: 0.01,
        bevelSegments: 1,
        curveSegments: 4,
      });
      addMesh(card, cardBody, paperTintMat, buttonMat, { pos: [4.72, y, -0.635] });
      addMesh(
        card,
        slab(2.29, 0.024, 2.06, 0.12, 0.006).rotateX(Math.PI / 2),
        paperWhiteMat,
        blackAnodizedMat,
        { pos: [5, y, -0.65] },
      );
      addMesh(card, new THREE.BoxGeometry(2.25, 0.12, 0.014), paperOrangeMat, redAccentMat, {
        pos: [5, y + 0.71, -0.664],
      });
      addMesh(card, new THREE.BoxGeometry(0.36, 0.075, 0.14), paperWhiteMat, chromeSteelMat, {
        pos: [4.18, y + 1.18, -0.54],
      });
      mark(card, 'SDXC', 1.79, 0.53, 5, y + 0.19, -0.67, 'back', true, 'italic bold 124px Arial');
      mark(card, 'UHS-II', 1.28, 0.32, 5, y - 0.5, -0.67, 'back');
      continue;
    }
    for (const [item, name] of Object.entries(BAYS[id])) {
      const round = item === 'mic' || item === 'phones';
      const usb = item === 'usb';
      const z = item === 'mic' || item === 'hdmi' ? 0.34 : -0.69;
      const socket = new THREE.Group();
      socket.position.set(6.235, y, z);
      contents.add(socket);
      const plug = accessory(item, name);
      plug.visible = false;
      plug.position.set(6.31, y, z);
      interactiveTargets.push({
        mesh: socket,
        action: 'bay',
        item,
        partId: id,
        label: name,
        hint: ['点击接入线缆', 'Click to plug in the cable'],
      });
      const axial = (profile: [number, number][]) => revolved(profile, 32).rotateY(Math.PI / 2);
      if (round) {
        addMesh(
          socket,
          axial([
            [0, 0.32],
            [0.043, 0.32],
            [0.065, 0.29],
            [0.065, 0.232],
            [0.05, 0.215],
            [0, 0.215],
          ]),
          paperTintMat,
          item === 'mic' ? redAccentMat : buttonMat,
        );
        addMesh(
          socket,
          axial([
            [0.065, 0.232],
            [0.07, 0.195],
            [0.048, 0.175],
            [0, 0.175],
          ]),
          paperWhiteMat,
          chromeSteelMat,
        );
        addMesh(
          socket,
          new THREE.CircleGeometry(0.22, 32).rotateY(Math.PI / 2),
          paperDarkMat,
          blackAnodizedMat,
        );
        addMesh(
          plug,
          axial([
            [-1.36, 0],
            [-1.28, 0.175],
            [-1.16, 0.128],
            [-1.04, 0.175],
            [0, 0.175],
            [0, 0.24],
            [0.08, 0.24],
          ]),
          paperTintMat,
          goldPinMat,
        );
        addMesh(
          plug,
          axial([
            [-1.04, 0.178],
            [-0.96, 0.178],
            [-0.96, 0.17],
            [-0.64, 0.17],
            [-0.64, 0.178],
            [-0.56, 0.178],
          ]),
          paperDarkMat,
          rubberMat,
          { noEdges: true },
        );
        addMesh(
          plug,
          axial([
            [0.06, 0.24],
            [0.06, 0.29],
            [0.11, 0.34],
            [1.06, 0.34],
            [1.2, 0.27],
            [1.2, 0.19],
          ]),
          paperWhiteMat,
          rubberMat,
        );
      } else {
        // Local +Z points out of the receptacle. Only Micro HDMI is upright.
        const contour = (s: number) =>
          usb
            ? roundedRectShape(0.92 * s, 0.37 * s, 0.184 * s)
            : new THREE.Shape(
                [
                  [-0.35, -0.16],
                  [0.35, -0.16],
                  [0.35, 0.052],
                  [0.263, 0.16],
                  [-0.263, 0.16],
                  [-0.35, 0.052],
                ].map(([u, v]) => new THREE.Vector2(u * s, v * s)),
              );
        const shellProfile = (s: number, depth: number, hollow = false) => {
          const shape = contour(s);
          if (hollow) shape.holes.push(contour(s - 0.14));
          return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 6 })
            .rotateZ(usb ? 0 : Math.PI / 2)
            .rotateY(Math.PI / 2);
        };
        addMesh(socket, shellProfile(1, 0.068, true), paperWhiteMat, chromeSteelMat);
        addMesh(socket, shellProfile(0.9, 0.009), paperDarkMat, blackAnodizedMat);
        const blade = (w: number, h: number, d: number) => new THREE.BoxGeometry(d, usb ? h : w, usb ? w : h);
        addMesh(socket, blade(usb ? 0.69 : 0.51, 0.085, 0.048), paperTintMat, buttonMat, {
          pos: [0.03, 0, 0],
        });
        const contacts = Array.from({ length: usb ? 12 : 10 }, (_, i) => {
          const offset = usb ? (i - 5.5) * 0.052 : (i - 4.5) * 0.046;
          return blade(0.022, 0.062, 0.01).translate(0.055, usb ? 0 : offset, usb ? offset : 0);
        });
        addMesh(socket, mergeGeometries(contacts), paperDarkMat, goldPinMat, { noEdges: true });
        addMesh(plug, shellProfile(0.85, 0.63, true), paperTintMat, chromeSteelMat, { pos: [-0.61, 0, 0] });
        addMesh(plug, plate(usb ? 0.59 : 1.03, usb ? 1.12 : 0.56, 1.2, 0.17), paperWhiteMat, rubberMat, {
          pos: [0.6, 0, 0],
        });
        mark(plug, usb ? 'USB' : 'HDMI', 0.66, 0.21, 0.6, 0, usb ? -0.565 : -0.285, 'back');
      }
      const relief: [number, number][] = [[1.19, 0.21]];
      for (let i = 0; i < 4; i++) {
        const x = 1.23 + i * 0.1;
        const r = 0.21 - i * 0.014;
        relief.push([x, r], [x + 0.018, r - 0.024], [x + 0.05, r - 0.024], [x + 0.06, r - 0.014]);
      }
      relief.push([1.63, 0.13]);
      addMesh(plug, axial(relief), paperTintMat, buttonMat, { noEdges: true });
      const cable = new THREE.CubicBezierCurve3(
        new THREE.Vector3(1.58, 0, 0),
        new THREE.Vector3(3, 0, 0),
        new THREE.Vector3(3, -2, 0.3),
        new THREE.Vector3(5.2, -11, 0.7),
      );
      addMesh(plug, new THREE.TubeGeometry(cable, 28, 0.13, 12), paperTintMat, rubberMat, { noEdges: true });
    }
  }
  for (const side of [-1, 1]) {
    const y = side === 1 ? 2.93 : 2.06;
    const z = side === 1 ? 0.42 : -1.07;
    const collar = revolved(
      [
        [0, 0.252],
        [0.085, 0.252],
        [0.12, 0.224],
        [0.12, 0.15],
      ],
      32,
    );
    addMesh(portsGroup, collar.rotateY((side * Math.PI) / 2), paperTintMat, chromeSteelMat, {
      pos: [side * 6.15, y, z],
      partId: 'ports',
    });
    const eye = new THREE.Shape();
    eye.moveTo(0, -0.197);
    eye.lineTo(0.208, -0.197);
    eye.absarc(0.208, 0, 0.197, -Math.PI / 2, Math.PI / 2, false);
    eye.lineTo(0, 0.197);
    eye.closePath();
    const hole = new THREE.Path();
    hole.absarc(0.208, 0, 0.146, 0, Math.PI * 2, true);
    eye.holes.push(hole);
    const lug = new THREE.ExtrudeGeometry(eye, {
      depth: 0.176,
      bevelSize: 0.022,
      bevelThickness: 0.022,
      bevelSegments: 2,
      curveSegments: 16,
    })
      .translate(0, 0, -0.088)
      .rotateY(side < 0 ? Math.PI : 0);
    addMesh(portsGroup, toCreasedNormals(lug), paperWhiteMat, chromeSteelMat, {
      pos: [side * 6.25, y, z],
      edgeAngle: 35,
      partId: 'ports',
    });
  }
  // Recess the threaded bushing through the bottom plate, down to the gasket.
  const base = roundedRectShape(12.31, 3.02, 0.37);
  const bore = new THREE.Path();
  bore.absarc(mountX, 0.7, 0.37, 0, 2 * Math.PI, true);
  base.holes.push(bore);
  const plateGeo = new THREE.ExtrudeGeometry(base, {
    depth: 0.07,
    bevelSize: 0.03,
    bevelThickness: 0.03,
    bevelSegments: 2,
    curveSegments: 24,
  }).rotateX(Math.PI / 2);
  addMesh(
    portsGroup,
    cutBatteryWell(toCreasedNormals(plateGeo.translate(0, -3.45, -0.25))),
    paperTintMat,
    shell,
    {
      partId: 'battery-base',
    },
  );
  const boss = revolved(
    [
      [0, 0.36],
      [0.11, 0.36],
      [0.11, 0.46],
      [0.133, 0.46],
      [0.153, 0.437],
      [0.153, 0.343],
      [0.125, 0.3175],
      [0, 0.3175],
    ],
    48,
  );
  addMesh(portsGroup, boss.rotateX(Math.PI / 2), paperWhiteMat, chromeSteelMat, {
    pos: [mountX, -3.44, 0.45],
    partId: 'battery-base',
  });
  addMesh(
    portsGroup,
    new THREE.CircleGeometry(0.32, 48).rotateX(Math.PI / 2),
    paperDarkMat,
    blackAnodizedMat,
    { pos: [mountX, -3.443, 0.45] },
  );
  // One visible turn of a 1/4-20 thread (2.54 cm / 20).
  const thread = Array.from({ length: 49 }, (_, i) => {
    const a = (i * Math.PI) / 24;
    return new THREE.Vector3(
      mountX + Math.cos(a) * 0.308,
      -3.447 - (0.127 * i) / 48,
      0.45 + Math.sin(a) * 0.308,
    );
  });
  addMesh(
    portsGroup,
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(thread), 48, 0.023, 5),
    paperTintMat,
    chromeSteelMat,
    { noEdges: true },
  );
  const batteryBay = addBay('battery-base', HINGE_X, -3.62, BAY_Z);
  const door = batteryBay.hinge;
  const center = BAY_X - HINGE_X;
  const coverShape = batteryCover();
  coverShape.holes.push(
    new THREE.Path(
      roundedRectShape(0.844, 1.36, 0.18)
        .getPoints(6)
        .map((p) => p.add(new THREE.Vector2(-0.43, 0))),
    ),
  );
  const coverShell = new THREE.ExtrudeGeometry(coverShape, {
    depth: 0.089,
    bevelThickness: 0.02,
    bevelSize: 0.023,
    bevelSegments: 3,
    curveSegments: 10,
  }).rotateX(Math.PI / 2);
  lids.set(
    'battery-base',
    addMesh(door, toCreasedNormals(coverShell), paperWhiteMat, shell, {
      pos: [center, 0.045, 0],
      partId: 'battery-base',
      edgeAngle: 35,
    }),
  );
  const inset = slab(2.28, 0.058, 3.85, 0.32, 0.014);
  addMesh(door, inset, paperTintMat, rubberMat, { pos: [center, 0.085, 0] });
  const seal = roundedRectShape(2.21, 3.76, 0.31);
  seal.holes.push(roundedRectShape(2.025, 3.575, 0.235));
  addMesh(
    door,
    new THREE.ExtrudeGeometry(seal, { depth: 0.032, bevelEnabled: false }).rotateX(-Math.PI / 2),
    paperTintMat,
    buttonMat,
    { pos: [center, 0.112, 0] },
  );
  const axle = new THREE.CylinderGeometry(0.079, 0.079, 1.91, 24).rotateX(Math.PI / 2);
  addMesh(door, axle, paperTintMat, buttonMat, { pos: [0, 0, -0.91] });
  const ears = [-1.804, -0.016].map((z) =>
    new THREE.CylinderGeometry(0.102, 0.102, 0.13, 20)
      .rotateX(Math.PI / 2)
      .translate(HINGE_X, -3.59, BAY_Z + z),
  );
  addMesh(portsGroup, mergeGeometries(ears), paperTintMat, shell);
  const latch = addMesh(door, slab(0.327, 0.142, 1.14, 0.081, 0.023), paperTintMat, buttonMat, {
    pos: [center - 0.616, -0.018, 0],
    partId: 'battery-base',
  });
  let latchPreview: number | undefined;
  interactiveTargets.push({
    mesh: latch,
    action: 'battery-latch',
    partId: 'battery-base',
    label: ['仓盖锁扣', 'Cover latch'],
    hint: ['向 OPEN 滑动解锁 · 点击开合', 'Slide towards OPEN to unlock · Click to open or close'],
  });
  const ridges = [-1, 0, 1].map((i) =>
    new THREE.BoxGeometry(0.031, 0.019, 1.01).translate(i * 0.071, -0.073, 0),
  );
  addMesh(latch, mergeGeometries(ridges), paperDarkMat, rubberMat, { noEdges: true });
  const mouldedType: THREE.MeshBasicMaterial[] = [];
  const emboss = (label: string, x: number, z: number, w: number, h: number, font: string) => {
    const text = mark(door, label, w, h, center + x, -0.068, z, 'front', true, font);
    text.rotation.set(Math.PI / 2, 0, Math.PI / 2);
    mouldedType.push(text.material);
  };
  emboss('LOCK', -1.014, 0, 0.86, 0.23, 'bold 135px Arial');
  emboss('OPEN', 0.168, 0, 0.86, 0.23, 'bold 135px Arial');
  emboss('InfoLITHIUM', 0.78, -0.27, 1.713, 0.291, 'italic bold 84px Arial');
  emboss('Z', 0.78, 0.936, 0.367, 0.38, 'bold 446px Arial');
  addMesh(door, slab(0.998, 0.043, 0.724, 0.054, 0.011), paperTintMat, rubberMat, {
    pos: [center + 0.025, -0.068, 1.727],
  });

  // The liner extends through all three shell mouldings. Its floor and
  // spring contacts are visible only after the cell leaves the grip.
  const sleeve = roundedRectShape(2.494, 4.115, 0.049);
  sleeve.holes.push(roundedRectShape(2.39, 4.001, 0.258));
  addMesh(
    portsGroup,
    new THREE.ExtrudeGeometry(sleeve, {
      depth: 5.441,
      bevelEnabled: false,
      curveSegments: 8,
    }).rotateX(Math.PI / 2),
    paperTintMat,
    rubberMat,
    { pos: [BAY_X, 1.89, BAY_Z] },
  );
  addMesh(portsGroup, slab(2.48, 0.065, 4.1, 0.1, 0.012), paperTintMat, shell, { pos: [BAY_X, 1.89, BAY_Z] });
  const guides = [-1, 1].flatMap((side) =>
    [-1, 1].map((end) =>
      slab(0.052, 4.99, 0.301, 0.025, 0.009).translate(BAY_X + side * 1.183, -0.76, BAY_Z + end * 1.26),
    ),
  );
  addMesh(batteryBay.contents, mergeGeometries(guides), paperTintMat, buttonMat);
  const poles = [-1, 0, 1].map((i) =>
    slab(0.394, 0.089, 0.087, 0.037, 0.017).translate(BAY_X + 0.826, 1.815, BAY_Z + i * 0.277),
  );
  addMesh(batteryBay.contents, mergeGeometries(poles), paperWhiteMat, goldPinMat);
  const catchTab = addMesh(
    batteryBay.contents,
    slab(0.375, 0.071, 0.563, 0.083, 0.016),
    paperOrangeMat,
    sonyOrangeMat,
    { pos: [-3.396, -3.448, 0.8] },
  );
  interactiveTargets.push({
    mesh: catchTab,
    action: 'bay',
    item: 'battery',
    partId: 'battery-base',
    label: ['电池锁扣', 'Battery latch'],
    hint: ['点击弹出或推回', 'Click to eject or push in'],
  });
  const battery = batteryBay.accessory('battery', 'NP-FZ100');
  portsGroup.add(battery);
  addMesh(battery, slab(2.27, 4.78, 3.87, 0.32), paperTintMat, shell, { pos: [BAY_X, -0.846, BAY_Z] });
  // The positive end has a notch for the keyed three-pole connector.
  const endProfile = new THREE.Shape();
  endProfile.moveTo(-1.11, -1.42);
  endProfile.lineTo(-0.72, -1.91);
  endProfile.lineTo(0.87, -1.91);
  endProfile.quadraticCurveTo(1.11, -1.91, 1.11, -1.67);
  endProfile.lineTo(1.11, -0.603);
  endProfile.lineTo(0.47, -0.603);
  endProfile.lineTo(0.47, 0.603);
  endProfile.lineTo(1.11, 0.603);
  endProfile.lineTo(1.11, 1.67);
  endProfile.quadraticCurveTo(1.11, 1.91, 0.87, 1.91);
  endProfile.lineTo(-0.72, 1.91);
  endProfile.lineTo(-1.11, 1.42);
  endProfile.closePath();
  addMesh(
    battery,
    toCreasedNormals(
      new THREE.ExtrudeGeometry(endProfile, {
        depth: 0.183,
        bevelThickness: 0.023,
        bevelSize: 0.019,
        bevelSegments: 2,
      }).rotateX(Math.PI / 2),
    ),
    paperWhiteMat,
    buttonMat,
    { pos: [BAY_X, 1.75, BAY_Z] },
  );
  const dividers = [-1.5, -0.5, 0.5, 1.5].map((i) =>
    slab(0.507, 0.205, 0.123, 0.026, 0.014).translate(BAY_X + 0.765, 1.645, BAY_Z + i * 0.277),
  );
  addMesh(battery, mergeGeometries(dividers), paperDarkMat, rubberMat, { noEdges: true });
  const blades = [-1, 0, 1].map((i) =>
    slab(0.295, 0.156, 0.068, 0.029, 0.012).translate(BAY_X + 0.826, 1.692, BAY_Z + i * 0.277),
  );
  addMesh(battery, mergeGeometries(blades), paperTintMat, goldPinMat, { noEdges: true });
  const tracks = [-1, 1].map((side) =>
    slab(0.032, 4.28, 0.098, 0.034, 0.008).translate(BAY_X + 1.127, -0.827, BAY_Z + side * 1.52),
  );
  addMesh(battery, mergeGeometries(tracks), paperTintMat, rubberMat);
  mark(battery, 'SONY', 1.72, 0.386, BAY_X + 1.14, 0.806, BAY_Z, 'side', true, 'bold 116px Georgia');
  mark(battery, '−   C   +', 1.084, 0.225, BAY_X + 1.14, 1.342, BAY_Z, 'side', true, 'bold 113px Arial');
  mark(battery, '7.2 V   16.4 Wh', 2.04, 0.234, BAY_X + 1.14, 0.328, BAY_Z, 'side', true, '600 64px Arial');
  addMesh(battery, slab(2.27, 0.16, 3.87, 0.32, 0.027), paperWhiteMat, buttonMat, {
    pos: [BAY_X, -3.316, BAY_Z],
  });
  for (const side of [-1, 1]) {
    const x = BAY_X + side * 1.14;
    mark(battery, 'NP-FZ100', 2.22, 0.39, x, -2.76, BAY_Z, 'side').rotation.y *= side;
    mark(battery, 'InfoLITHIUM', 1.88, 0.24, x, -2.18, BAY_Z, 'side').rotation.y *= side;
  }
  mark(battery, 'Z', 0.69, 0.73, BAY_X, -3.403, BAY_Z, 'front', true, 'bold 420px Arial').rotation.set(
    Math.PI / 2,
    0,
    -Math.PI / 2,
  );
  // Place the pivot at the centre of the pack for the inspection turn.
  const cellCenter = new THREE.Vector3(BAY_X, -0.811, BAY_Z);
  for (const child of battery.children) {
    child.position.sub(cellCenter);
    if (child.rotation.y === Math.PI / 2) child.rotateZ(Math.PI);
  }
  const fasteners = [
    [-2.23, -1.208],
    [-1.922, 0.68],
    [0.069, 0.401],
    [2.23, 0.401],
    [1.16, -1.208],
    [5.36, 0.68],
    [5.32, -1.208],
  ].map(([x, z]) => ({ x, z }));
  const baseCups = fasteners.map(({ x, z }) =>
    revolved(
      [
        [0, 0.24],
        [0.018, 0.203],
        [0.02, 0.16],
        [0.004, 0.131],
        [0.004, 0],
      ],
      32,
    )
      .rotateX(Math.PI / 2)
      .translate(x, -3.551, z),
  );
  addMesh(portsGroup, mergeGeometries(baseCups), paperTintMat, rubberMat, { noEdges: true });
  const mouldings = [-0.78, -0.538, -0.296, -0.054].map((z) =>
    slab(2.58, 0.052, 0.134, 0.06, 0.023).translate(mountX, -3.563, z),
  );
  addMesh(portsGroup, mergeGeometries(mouldings), paperTintMat, shell, { edgeAngle: 40 });
  addMesh(portsGroup, slab(2.18, 0.028, 1.91, 0.103, 0.012), paperTintMat, rubberMat, {
    pos: [3.68, -3.558, -0.273],
  });
  const print = baseLabel();
  const nameplate = addMesh(portsGroup, new THREE.PlaneGeometry(2.17, 1.89), print, print, {
    pos: [3.68, -3.59, -0.273],
    rot: [Math.PI / 2, 0, 0],
    noEdges: true,
  });
  interactiveTargets.push({
    mesh: nameplate,
    action: 'inspect-plate',
    label: ['ILCE-7CM2 · 机身铭牌', 'ILCE-7CM2 · Nameplate'],
    hint: ['点击放大或返回', 'Click to zoom in or go back'],
  });
  const baseHeads = fasteners.map(({ x, z }) =>
    new THREE.CylinderGeometry(0.124, 0.103, 0.035, 20).translate(x, -3.563, z),
  );
  const slots = fasteners.flatMap(({ x, z }, i) =>
    [0, Math.PI / 2].map((angle) =>
      new THREE.BoxGeometry(0.151, 0.009, 0.035).rotateY(angle + i * 0.63).translate(x, -3.582, z),
    ),
  );
  addMesh(portsGroup, mergeGeometries(baseHeads), paperTintMat, buttonMat);
  addMesh(portsGroup, mergeGeometries(slots), paperDarkMat, blackAnodizedMat, { noEdges: true });

  // Soft architectural contact shadow under camera baseplate
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 256;
  shadowCanvas.height = 256;
  const sctx = shadowCanvas.getContext('2d')!;
  const sg = sctx.createRadialGradient(128, 128, 18, 128, 128, 120);
  sg.addColorStop(0, 'rgba(24, 24, 27, 0.16)');
  sg.addColorStop(0.55, 'rgba(24, 24, 27, 0.06)');
  sg.addColorStop(1, 'rgba(24, 24, 27, 0)');
  sctx.fillStyle = sg;
  sctx.fillRect(0, 0, 256, 256);
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(18, 12),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(shadowCanvas),
      transparent: true,
      depthWrite: false,
    }),
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.set(0, -3.62, 1.2);
  root.add(shadowPlane);

  // =========================================================================
  // STATE CONTROLLERS & 60FPS SPRING MECHANICAL ANIMATION ENGINE
  // =========================================================================
  let explodeCur = 0;
  let explodeTarget = 0;
  let shoeSlideCur = 0;
  let shoeSlideTarget = 0;
  let capDetachCur = 1;
  let capDetachTarget = 1;
  let lensDetachCur = 0;
  let lensDetachTarget = 0;
  let lcdOpenCur = 0;
  let lcdOpenTarget = 0;
  let lcdSwivelCur = 0;
  let lcdSwivelTarget = 0;
  let powerPreview: number | undefined;
  let powerAngleCur = 0;
  let powerAngleTarget = 0;
  let apertureAngle = 0,
    speedAngle = 0,
    isoAngle = 0;
  const photoAngle = -dialAngles['step-drive'];
  let driveAngle = photoAngle,
    eyeAngle = 0;
  let modeAngleCur = 0;
  let modeAngleTarget = 0;
  let evAngleCur = 0;
  let evAngleTarget = 0;
  let currentStyle: 'lineart' | 'studio' = 'lineart';
  let isSilver = true;
  let activePartId: string | null = null;

  const applyMaterials = () => {
    for (const mat of markings) mat.color.setHex(currentStyle === 'studio' ? 0xf6f6f5 : 0x18181b);
    for (const mat of mouldedType) mat.color.setHex(currentStyle === 'studio' ? 0x737374 : 0x18181b);
    for (const mat of deckMarkings)
      mat.color.setHex(currentStyle === 'studio' && !isSilver ? 0xf6f6f5 : 0x18181b);
    satin.color.setHex(isSilver ? 0xc8c6be : 0x262628);
    dialRim.color.copy(satin.color);
    const finish = isSilver ? 'silver' : 'black';
    shadowPlane.visible = currentStyle === 'studio';
    lcdOutline.visible = currentStyle === 'lineart';
    for (const item of dualMeshes) {
      if (item.mesh === modeDialTop) item.studioMat = modeFaces[finish];
      if (item.mesh === expDialTop || item.mesh === shutterBtn) item.studioMat = expFaces[finish];
      item.mesh.material = currentStyle === 'lineart' ? item.lineMat : item.studioMat;
      if (item.edges) {
        item.edges.visible = currentStyle === 'lineart';
        const isSelected = activePartId !== null && item.partId === activePartId;
        item.edges.material = isSelected ? inkHighlightMat : inkEdgeMat;
      }
    }
  };

  const mountLift = (travel: number) => Math.max(0, (travel - 0.35) / 0.65) * 4.4;
  const updateOffsets = () => {
    shutter.position.z = sensorZ + 0.1 + 0.7 * explodeCur;
    for (const [id, g] of parts) {
      let [ox, oy, oz] = EXPLODE_OFFSETS[id];
      ox *= explodeCur;
      oy *= explodeCur;
      oz *= explodeCur;
      if (id === 'shoe-cap') {
        const offset = shoeTravel(shoeSlideCur);
        oz += offset.z;
        oy += offset.y;
      }
      if (id === 'fe40g-lens' || id === 'body-cap') {
        // Unlock before pulling clear of the bayonet. Reverse on installation.
        const travel = id === 'body-cap' ? capDetachCur : lensDetachCur;
        ox += lensOrigin.x;
        oy += lensOrigin.y;
        oz += lensOrigin.z + mountLift(travel);
        g.rotation.z = THREE.MathUtils.smoothstep(travel, 0.065, 0.35) * unlockAngle;
        g.visible = travel < 0.96;
      }
      g.position.set(ox, oy, oz);
    }
  };

  const tickAnimations = (now = performance.now()) => {
    let changed = animateSensor(now) || finderDirty;
    finderDirty = false;
    const k = 0.16;
    const step = (cur: number, tgt: number) => {
      if (cur !== tgt) changed = true;
      return Math.abs(tgt - cur) < 0.001 ? tgt : cur + (tgt - cur) * k;
    };
    for (const [id, bay] of mechanisms) {
      const bottom = id === 'battery-base';
      const removable = bottom || id === 'sd-card';
      const state = bays[id];
      const removed = removable && state?.items.includes('removed');
      const retracting = removable ? !removed && bay.travel > 0 : bay.plugs.size > 0;
      bay.angle = step(bay.angle, state?.open || retracting ? 1 : 0);
      const extending = state?.items.length && bay.angle > 0.96;
      const travel = step(bay.travel, removed ? 2 : removable && extending ? 1 : 0);
      // Do not skip the latch or translate and turn in the same frame.
      bay.travel = bottom ? THREE.MathUtils.clamp(travel, bay.travel - 0.042, bay.travel + 0.042) : travel;
      // Pull the lip clear of the housing before swinging the lid out.
      const lift = Math.min(1, bay.angle * 5);
      bay.contents.visible = lift === 1;
      if (bottom) {
        battery.visible = lift === 1 || bay.travel > 0;
        const path = batteryTravel(bay.travel);
        latch.position.x = center - 0.616 + (latchPreview ?? lift) * 0.376;
        catchTab.position.x = -3.396 + path.catchOffset;
        battery.position.copy(cellCenter);
        battery.position.y -= path.drop;
        battery.position.z += path.shift;
        battery.rotation.z = path.rotation;
        shadowPlane.position.y = -3.72 - Math.max(bay.angle * 3.32, path.drop);
        bay.hinge.rotation.z = Math.max(0, bay.angle - 0.2) * 2.45;
      } else {
        bay.hinge.position.x = 6.15 + lift * 0.28;
        bay.hinge.rotation.y = -Math.max(0, bay.angle - 0.2) * 2.6;
      }
      for (const [key, item] of bay.items) {
        if (bottom) continue;
        else if (removable) {
          item.position.x = 2.66 * Math.min(1.45, bay.travel);
          item.visible = bay.travel < 1.45;
        } else {
          const plug = step(bay.plugs.get(key) ?? 0, extending && state.items.includes(key) ? 1 : 0);
          if (plug) bay.plugs.set(key, plug);
          else bay.plugs.delete(key);
          item.visible = plug > 0;
          item.position.x = 6.31 + (1 - plug) * 1.48;
        }
      }
    }
    drivePivot.rotation.y = step(drivePivot.rotation.y, driveAngle);
    eyePivot.rotation.z = step(eyePivot.rotation.z, eyeAngle);
    ocular.position.z = -2.49 - eyePivot.rotation.z * 0.005;
    frontDial.rotation.y = step(frontDial.rotation.y, apertureAngle);
    rearDial.rotation.y = step(rearDial.rotation.y, speedAngle);
    wheel.rotation.z = step(wheel.rotation.z, isoAngle);
    explodeCur = step(explodeCur, explodeTarget);
    if (activeLens.tick(step, now)) changed = true;
    shoeSlideCur = step(shoeSlideCur, shoeSlideTarget);
    // A lens and a body cap cannot occupy the flange simultaneously.
    // Limit the first few steps so the pin clears before the index turns.
    const turn = (travel: number, target: number) =>
      THREE.MathUtils.clamp(step(travel, target), travel - 0.055, travel + 0.055);
    lensDetachCur = turn(lensDetachCur, capDetachCur < 0.96 ? 1 : lensDetachTarget);
    capDetachCur = turn(capDetachCur, lensDetachCur < 0.96 ? 1 : capDetachTarget);
    // Return the cross shaft to neutral before crossing the corner of the
    // chassis, including when the user reverses a partially completed move.
    const clear = lcdOpenTarget <= -Math.PI / 2;
    if (clear || lcdSwivelCur === 0) lcdOpenCur = step(lcdOpenCur, lcdOpenTarget);
    lcdSwivelCur = step(lcdSwivelCur, clear && lcdOpenCur <= -Math.PI / 2 ? lcdSwivelTarget : 0);
    powerAngleCur = powerPreview ?? step(powerAngleCur, powerAngleTarget);
    powerPivot.rotation.y = powerAngleCur;
    modeAngleCur = step(modeAngleCur, modeAngleTarget);
    evAngleCur = step(evAngleCur, evAngleTarget);

    if (changed) {
      lcdPivot.rotation.y = lcdOpenCur;
      lcdSwivelPivot.rotation.x = lcdSwivelCur;
      // Keep the live image and its raycast UVs upright when the hinge flips over.
      lcdScreen.rotation.z = Math.cos(lcdSwivelCur) < 0 ? Math.PI : 0;
      modeDialPivot.rotation.y = modeAngleCur;
      expDialPivot.rotation.y = evAngleCur;
      updateOffsets();
    }

    // Model a short low-light assist pulse during still-photo autofocus.
    if (
      !shutterHeld ||
      !powerAngleTarget ||
      lensSettings.manualFocus ||
      lensDetachTarget ||
      driveAngle !== photoAngle
    ) {
      assistUntil = 0;
    }
    emitter.emissiveIntensity = step(emitter.emissiveIntensity, now < assistUntil ? 3.4 : 0);

    // Spring-rebound physical button depressions
    for (const [mesh, anim] of pressAnimMap.entries()) {
      if (
        mesh === heldButton ||
        (mesh === lensRelBtn && releaseHeld) ||
        (mesh === shutterBtn && shutterHeld)
      ) {
        anim.target = 0;
        anim.cur = step(anim.cur, mesh === shutterBtn ? 0.48 : 1);
      } else if (!anim.target && !anim.cur) {
        continue;
      } else if (anim.target > 0) {
        changed = true;
        anim.cur += (anim.target - anim.cur) * 0.45;
        if (anim.cur > 0.88) anim.target = 0;
      } else if (anim.cur > 0.002) {
        changed = true;
        anim.cur *= 0.72;
      } else {
        changed = true;
        anim.cur = 0;
      }
      mesh.position.copy(anim.restPos).addScaledVector(anim.axis, anim.cur * anim.depth);
      if (mesh === rocker) {
        rocker.rotation.set(wheelPress.dy * anim.cur * 0.068, -wheelPress.dx * anim.cur * 0.068, 0);
      }
    }
    // The release drives the pin down into the flange while the bayonet turns.
    const travel = Math.min(lensDetachCur, capDetachCur);
    const turning =
      THREE.MathUtils.smoothstep(travel, 0, 0.055) * (1 - THREE.MathUtils.smoothstep(travel, 0.38, 0.44));
    // The sprung pins follow the rear pads until fully extended.
    const lift =
      mountLift(lensDetachCur) +
      explodeCur * (EXPLODE_OFFSETS['fe40g-lens'][2] - EXPLODE_OFFSETS['e-mount'][2]);
    pins.position.z = Math.min(0, lift - 0.082);
    if (lensView === 'body')
      activeLens.exposeMount(lensDetachCur < 0.96 && (lensDetachCur > 0 || explodeCur > 0));
    lockPin.position.z = -0.13 * Math.max(turning, pressAnimMap.get(lensRelBtn)!.cur);
    return changed;
  };

  setLens(DEFAULT_LENS.id);

  return {
    root: sceneRoot,
    setLensView,
    inspectGlass: (visible) => setLensView(visible ? 'glass' : 'body'),
    sensorDie,
    demonstrateSensor: (kind) => {
      motion = { kind, start: performance.now() };
    },
    lcdTexture,
    lcdScreen,
    powerTab,
    driveTab,
    lensTargets,
    lensFront: () => activeLens.front,
    lensAnchors: () => activeLens.anchors,
    previewLensSwitch: (preview) => {
      switchPreview = preview;
    },
    setLensSettings: (settings) => {
      lensSettings = settings;
    },
    setBodyControls: (drive, eye, near = false) => {
      driveAngle = (1 - drive) * photoAngle;
      eyeAngle = eye * dialAngles['step-eye'];
      proximity = near;
      updateFinder();
      finderDirty = true;
    },
    parts,
    clickableButtons,
    interactiveTargets,
    setRenderStyle: (style) => {
      currentStyle = style;
      applyMaterials();
    },
    setColorway: (variant) => {
      isSilver = variant === 'silver';
      applyMaterials();
      if (isSilver) {
        topMetalMat.color.setHex(0xc3c1bb);
      } else {
        topMetalMat.color.setHex(0x1f2229);
      }
    },
    setExplode: (amount) => {
      explodeTarget = amount;
    },
    setLcdPose: (openAngleRad, swivelAngleRad) => {
      lcdOpenTarget = openAngleRad;
      lcdSwivelTarget = swivelAngleRad;
    },
    setLcdOpen: (angleRad) => {
      lcdOpenTarget = angleRad;
      if (Math.abs(angleRad) < 0.01) lcdSwivelTarget = 0;
    },
    setLensAttached: (attached, capped = false) => {
      lensDetachTarget = attached ? 0 : 1;
      capDetachTarget = capped && !attached ? 0 : 1;
    },
    previewBatteryLatch: (progress) => {
      latchPreview = progress;
    },
    slideShoeCap: (progress) => {
      shoeSlideCur = shoeSlideTarget = THREE.MathUtils.clamp(progress, 0, 1);
      updateOffsets();
    },
    setShoeCapRemoved: (removed) => {
      shoeSlideTarget = removed ? 1 : 0;
    },
    setCardBusy: (busy) => {
      paperLed.color.setHex(busy ? 0xff481a : 0xdadada);
      accessLed.emissive.setHex(busy ? 0xff2000 : 0);
      accessLed.color.setHex(busy ? 0xff5620 : 0x481212);
      finderDirty = true;
    },
    previewPower: (position) => {
      powerPreview = position === undefined ? undefined : POWER_SWEEP * position;
    },
    setPowerOn: (on) => {
      powerAngleTarget = on ? POWER_SWEEP : 0;
      updateFinder();
    },
    lids,
    setBays: (state) => {
      bays = state;
    },
    turnEncoder: (dial, steps) => {
      // Endless encoders move even in menus or when exposure is at its limit.
      const travel = dialAngles[dial] * steps;
      if (dial === 'step-aperture') apertureAngle += travel;
      if (dial === 'step-speed') speedAngle += travel;
      if (dial === 'step-iso') isoAngle += travel;
      if (dial === 'step-ev') evAngleTarget += travel;
    },
    setModeAngle: (angleRad) => {
      const delta = angleRad - modeAngleTarget;
      modeAngleTarget += Math.atan2(Math.sin(delta), Math.cos(delta));
    },
    holdButton: (button) => {
      if (typeof button !== 'number') {
        heldButton = button;
        return;
      }
      const direction = dpadSpecs.find((d) => d.code === button);
      if (direction) wheelPress = direction;
      heldButton = direction ? rocker : undefined;
    },
    holdLensRelease: (held) => {
      releaseHeld = held;
    },
    holdShutter: (held) => {
      shutterHeld = held;
      assistUntil = held ? performance.now() + 480 : 0;
    },
    triggerButtonPress: (meshOrKeyCode) => {
      if (typeof meshOrKeyCode === 'number') {
        const direction = dpadSpecs.find((d) => d.code === meshOrKeyCode);
        if (direction) wheelPress = direction;
        for (const b of clickableButtons) {
          if (b.keyCode === meshOrKeyCode) {
            const anim = pressAnimMap.get(b.mesh);
            if (anim) anim.target = 1;
          }
        }
      } else {
        const anim = pressAnimMap.get(meshOrKeyCode);
        if (anim) anim.target = 1;
      }
    },
    highlightPart: (partId) => {
      activePartId = partId;
      updateFinder();
      applyMaterials();
    },
    setLens,
    tickAnimations,
  };
}
