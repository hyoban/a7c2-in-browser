import { Show, createSignal, createMemo, createEffect, onMount, onCleanup, on, type JSX } from 'solid-js';
import { dialAngles, dialGesture, type Dial } from './dialGesture';
import { SHOE } from './shoeGeometry';
import { zoomExtension } from './lensGeometry';
import { dragMonitor, LCD_HINGE, DRIVE_POSITIONS, type LcdPose, type BodyControls } from './cameraControls';
import { isBay, type Bay, type BayState } from './compartments';
import { SONY_KEY } from './constants/sonyKeys';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildA7C2Model, POWER_SWEEP, type SensorMotion, type Interactive3DTarget } from './a7c2Model';
import { PART_BY_ID, PART_VIEWS } from './partViews';
import { createTechnicalDrawing } from './technicalDrawing';
import type { ViewId } from './cameraParts';
import {
  EXPOSURE_MODES,
  LENS_SPECS,
  SHUTTER_STOPS,
  ISO_STOPS,
  type OpticalState,
  type LensId,
  type ExposureMode,
  type LensControls,
} from './cameraTelemetry';

import { createStudioEnvironment } from './modelMaterials';
import { BOOT_STEPS, bootPercent, type BootProgress } from './bootProgress';
import { say, tr, type Copy } from './i18n';
import { dark, STAGE_COLOR } from './theme';
import { createModelCallouts, LENS_LABELS, type CalloutFrame, type CalloutProps } from './modelCallouts';

/** Canvas edges covered by the interface. The model is framed inside them. */
export interface StageInsets {
  top: number;
  right: number;
  bottom: number;
}

// Keep leaders close to the camera on wide windows.
const MAX_LABEL_WIDTH = 1240;

interface Props extends CalloutProps {
  insets: StageInsets;
  sensorPulse: { kind: SensorMotion } | null;
  view: ViewId;
  focus: { part?: string };
  zoom: number;
  capped: boolean;
  onToggleCap: () => void;
  colorway: 'silver' | 'black';
  lcdPose: LcdPose;
  powerOn: boolean;
  cardBusy: boolean;
  exposureMode: ExposureMode;
  evComp: number;
  lastKeyPulse?: { code: number; seq: number };
  firmwareCanvas: HTMLCanvasElement;
  onLcdReady: (refresh?: () => void) => void;
  onSelectPart?: (id: string, preserveView?: boolean) => void;
  onToggleShoeCap?: () => void;
  onTogglePower?: () => void;
  onToggleLens?: () => void;
  onCycleLcdPose?: () => void;
  onLcdPose: (pose: LcdPose) => void;
  bays: BayState;
  lensControls: LensControls;
  bodyControls: BodyControls;
  onBay: (id: Bay, item?: string) => void;
  optics: OpticalState;
  onAperture: (delta: number) => void;
  onShutterSpeed: (delta: number) => void;
  playbackIndex: number;
  playbackMode?: 'zoom' | 'delete' | 'index' | 'calendar' | 'multiple';
  photoCount: number;
  onControlWheel: (delta: number) => void;
  onCycleMode?: (delta: number) => void;
  onStepEv?: (delta: number) => void;
  onLcdTouchUv?: (nx: number, ny: number) => void;
  onPanelDown?: (x: number, y: number) => ((x: number, y: number, end: boolean) => void) | undefined;
  onButtonClick: () => void;
  /** Set while the firmware starts. */
  boot?: BootProgress;
  onPressKey: (code: number, label: string) => (() => void) | undefined;
  onSendKey: (keyCode: number, label: string) => void | false;
}

const VIEW_CAM_POS: Record<ViewId, [number, number, number]> = {
  front: [-18, 10, 32],
  rear: [-3.5, 2.4, -34.5],
  top: [0, 34.5, -8.5],
  side: [35.0, 2.8, 4.0],
  bottom: [0.4, -34.0, 9.0],
};

function mapToModelPartId(id: string) {
  if (id === 'fe40g') return PART_BY_ID.get(id)?.group ?? id;
  return id;
}

function mapFromModelPartId(id: string): string {
  const map: Record<string, string> = {
    'fe40g-lens': 'fe40g',
    ports: 'io-ports',
    'rear-controls': 'control-wheel',
    'top-plate': 'mic',
  };
  return map[id] ?? id;
}

export function A7C2ThreeViewport(props: Props) {
  let hostElement!: HTMLDivElement;
  let overlayFrame!: HTMLDivElement;
  let overlaySvg!: SVGSVGElement;
  const inspectGlass = createMemo(
    () =>
      props.focus.part === 'glass' && props.selectedPart === 'fe40g' && props.lensAttached && !props.explode,
  );
  const batteryRemoved = createMemo(() => !!props.bays['battery-base']?.items.includes('removed'));
  const inspectRear = createMemo(
    () => props.focus.part === 'rear-mount' && props.selectedPart === 'fe40g' && !props.explode,
  );
  const lensView = createMemo(() => (inspectRear() ? 'rear' : inspectGlass() ? 'glass' : 'body'));
  let previousPulse = props.sensorPulse;
  const [hoverInfo, setHoverInfo] = createSignal<{
    label: Copy;
    hint: Copy;
    dial?: boolean;
    partId?: string;
    wheel?: boolean;
    isLcd?: boolean;
  } | null>(null);
  const showBoot = () => !!props.boot && (!hoverInfo() || !!hoverInfo()?.isLcd);
  let labelDrag: { pointer: number; x: number; y: number; axis?: 'x' | 'y' } | null = null;
  const lens = createMemo(() => LENS_SPECS[props.lensId]);
  const lensReadout = createMemo(() => {
    const { focalMm, apertureX100, manualFocus, focusPosition } = props.optics;
    const { focalMinMm, focalMaxMm } = lens();
    const end =
      focalMinMm === focalMaxMm
        ? ''
        : focalMm === focalMinMm
          ? tr('广角端 ', 'Wide ')
          : focalMm === focalMaxMm
            ? tr('长焦端 ', 'Tele ')
            : '';
    const focus = manualFocus
      ? 'MF ' +
        focusPosition +
        (focusPosition === 0 || focusPosition === 100 ? tr('（端点）', ' (end stop)') : '')
      : 'AF';
    const ring = props.lensControls.ringAperture;
    const iris = ring === null ? 'A · F' + apertureX100 / 100 : 'F' + ring / 100;
    return `${iris}　${end}${focalMm} mm　${focus}`;
  });
  const labelControl = (id: string, label: string): JSX.GSVGAttributes<SVGGElement> => {
    const button =
      id === 'switch'
        ? props.lensControls.toggleFocus
        : id === 'click'
          ? props.lensControls.toggleClick
          : id === 'filter' || id === 'hood'
            ? () => props.lensControls.toggleAccessory(id)
            : null;
    const ring =
      id === 'zoom' || id === 'zoomGroup'
        ? {
            step: props.lensControls.stepZoom,
            value: props.optics.focalMm,
            min: lens().focalMinMm,
            max: lens().focalMaxMm,
            unit: 'mm',
            pixels: 4,
          }
        : id === 'focus' || id === 'focusGroup'
          ? {
              step: props.lensControls.stepFocus,
              value: props.optics.focusPosition,
              min: 0,
              max: 100,
              unit: '',
              pixels: 2,
            }
          : id === 'aperture' || id === 'stop' || id === 'pupil'
            ? {
                step: props.lensControls.turnRing,
                value: (props.lensControls.ringAperture ?? lens().apertureMaxX100 + 100) / 100,
                min: lens().apertureMinX100 / 100,
                max: lens().apertureMaxX100 / 100 + 1,
                unit: '',
                pixels: 18,
              }
            : null;
    if (!ring && !button) return { 'aria-hidden': true, style: { 'pointer-events': 'none' } };
    const hint = () =>
      setHoverInfo({
        label,
        partId: 'fe40g',
        hint: ring
          ? tr('向右或向上拖动增加 · 反向减少', 'Drag right or up to increase · Reverse to decrease')
          : tr('点击操作', 'Click to operate'),
      });
    return {
      role: ring ? 'slider' : 'button',
      tabindex: 0,
      'aria-label': label,
      'aria-pressed': id === 'hood' || id === 'filter' ? props.lensControls.accessories[id] : undefined,
      'aria-valuemin': ring?.min,
      'aria-valuemax': ring?.max,
      'aria-valuenow': ring?.value,
      'aria-valuetext':
        ring?.step === props.lensControls.turnRing && props.lensControls.ringAperture === null
          ? tr('A · 机身控制', 'A · set by the camera body')
          : ring
            ? String(ring.value) + ring.unit
            : undefined,
      style: {
        'pointer-events': 'auto',
        cursor: ring ? 'ew-resize' : 'pointer',
        'touch-action': 'none',
        'user-select': 'none',
      },
      onPointerEnter: hint,
      onFocus: hint,
      onPointerLeave: () => {
        if (!labelDrag) setHoverInfo(null);
      },
      onBlur: () => setHoverInfo(null),
      onClick: button ?? undefined,
      onPointerDown: (e) => {
        if (!ring || !e.isPrimary || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        labelDrag = { pointer: e.pointerId, x: e.clientX, y: e.clientY };
        hint();
      },
      onPointerMove: (e) => {
        const drag = labelDrag;
        if (!ring || drag?.pointer !== e.pointerId) return;
        // At the viewport edge there may be little horizontal room to drag.
        const dx = e.clientX - drag.x,
          dy = drag.y - e.clientY;
        if (!drag.axis && Math.max(Math.abs(dx), Math.abs(dy)) < 4) return;
        drag.axis ??= Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
        const travel = (drag.axis === 'x' ? dx : dy) / ring.pixels;
        const steps =
          ring.step === props.lensControls.turnRing && !props.lensControls.clickStops
            ? travel
            : Math.trunc(travel);
        if (!steps) return;
        if (drag.axis === 'x') drag.x += steps * ring.pixels;
        else drag.y -= steps * ring.pixels;
        ring.step(steps);
      },
      onLostPointerCapture: (e) => {
        if (labelDrag?.pointer === e.pointerId) {
          labelDrag = null;
          setHoverInfo(null);
        }
      },
      onKeyDown: (e) => {
        if (button && (e.key === 'Enter' || e.key === ' ')) button();
        else if (ring && ['ArrowLeft', 'ArrowDown'].includes(e.key)) ring.step(-1);
        else if (ring && ['ArrowRight', 'ArrowUp'].includes(e.key)) ring.step(1);
        else if (ring && (e.key === 'Home' || e.key === 'End')) ring.step(e.key === 'Home' ? -100 : 100);
        else return;
        e.preventDefault();
        e.stopPropagation();
        hint();
      },
    };
  };
  let hoverTarget: Interactive3DTarget | null = null;

  const [inspectPlate, setInspectPlate] = createSignal(false);
  let usingPreset = true;
  let flyTargetPos: THREE.Vector3 | null = null;
  let flyTargetLook: THREE.Vector3 | null = null;
  const lcdDetail = createMemo(
    () => props.focus.part === 'lcd' && props.selectedPart === 'lcd' && !props.explode,
  );
  let redraw = true;
  let schedule: () => void = () => {};
  const invalidate = () => {
    redraw = true;
    schedule();
  };
  createEffect(on(() => props.showCallouts, invalidate));

  onMount(() => {
    const host = hostElement;

    const scene = new THREE.Scene();
    const stage = new THREE.Color();
    scene.background = stage;

    const w = Math.max(300, host.clientWidth);
    const h = Math.max(300, host.clientHeight);
    // Low 26° FOV gives a crisp architectural / technical CAD drawing look
    const camera = new THREE.PerspectiveCamera(26, w / h, 0.2, 140);
    camera.position.set(...VIEW_CAM_POS[props.view]);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const drawing = createTechnicalDrawing(renderer, camera);
    let environment: THREE.WebGLRenderTarget | undefined;

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.75);
    keyLight.position.set(10, 14, 12);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.85);
    fillLight.position.set(-12, 6, -10);
    scene.add(fillLight);
    scene.add(new THREE.HemisphereLight(0xffffff, 0xe5edff, 1.1));

    const model = buildA7C2Model(props.firmwareCanvas);
    // Keep individual subscriptions so moving a dial never reapplies
    // materials or rebuilds the mounted lens.
    const sync = (update: () => void) =>
      createEffect(() => {
        update();
        invalidate();
      });
    sync(() => {
      // The drawing pass inverts its own light background.
      const night = dark() && props.renderStyle === 'studio';
      stage.setHex(night ? STAGE_COLOR.dark : STAGE_COLOR.light);
      // Rim light separates the black body and lens from a dark stage.
      fillLight.intensity = night ? 3.2 : 0.85;
      scene.environmentIntensity = night ? 1.25 : 1;
    });
    sync(() => model.setRenderStyle(props.renderStyle));
    sync(() => model.setColorway(props.colorway));
    sync(() => model.setLensAttached(props.lensAttached, props.capped));
    sync(() => model.setLens(props.lensId));
    sync(() => model.setLensView(lensView()));
    sync(() => model.setShoeCapRemoved(props.shoeCapRemoved));
    sync(() => model.setExplode(props.explode ? 1 : 0));
    sync(() => model.setPowerOn(props.powerOn));
    // Keep brief native writes visible without prolonging the actual card lock.
    let ledUntil = 0;
    sync(() => {
      if (!props.powerOn) ledUntil = 0;
      else if (props.cardBusy) ledUntil = performance.now() + 120;
      else if (ledUntil > performance.now()) {
        const timer = window.setTimeout(() => {
          model.setCardBusy(false);
          invalidate();
        }, ledUntil - performance.now());
        onCleanup(() => clearTimeout(timer));
        return;
      }
      model.setCardBusy(props.powerOn && props.cardBusy);
    });
    sync(() => model.setBays(props.bays));
    sync(() => model.highlightPart(mapToModelPartId(props.selectedPart)));
    sync(() =>
      model.setLcdPose(
        -THREE.MathUtils.degToRad(props.lcdPose.open),
        THREE.MathUtils.degToRad(props.lcdPose.swivel),
      ),
    );
    sync(() =>
      model.setBodyControls(props.bodyControls.drive, props.bodyControls.eye, props.bodyControls.proximity),
    );
    sync(() => model.setModeAngle(EXPOSURE_MODES.indexOf(props.exposureMode) * dialAngles['cycle-mode']));
    const aperture = createMemo(() => props.optics.apertureX100);
    const focalMm = createMemo(() => props.optics.focalMm);
    const focusPosition = createMemo(() => props.optics.focusPosition);
    const manualFocus = createMemo(() => props.optics.manualFocus);
    sync(() =>
      model.setLensSettings({
        ...props.lensControls.accessories,
        clickStops: props.lensControls.clickStops,
        mfSwitch: props.lensControls.mfSwitch,
        ringAperture: props.lensControls.ringAperture,
        apertureX100: aperture(),
        focalMm: focalMm(),
        focusPosition: focusPosition(),
        manualFocus: manualFocus(),
      }),
    );
    sync(() => {
      if (props.sensorPulse && previousPulse !== props.sensorPulse) {
        model.demonstrateSensor(props.sensorPulse.kind);
        previousPulse = props.sensorPulse;
      }
    });
    sync(() => {
      if (props.lastKeyPulse && props.lastKeyPulse.seq > 0) model.triggerButtonPress(props.lastKeyPulse.code);
    });
    scene.add(model.root);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 12;
    controls.maxDistance = 130;
    controls.target.set(0, 0, 0);

    // Cancel auto fly-to immediately when user drags or zooms
    const cancelFly = () => {
      usingPreset = false;
      flyTargetPos = null;
      flyTargetLook = null;
    };

    controls.addEventListener('change', invalidate);
    controls.addEventListener('start', cancelFly);

    // Raycast interactive 3D targets (hover tooltip + click action + wheel-on-dial + direct 3D UV touch)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const occluders: THREE.Mesh[] = [];
    const targetByMesh = new Map<THREE.Object3D, Interactive3DTarget>();
    for (const target of model.interactiveTargets) {
      target.mesh.traverse((obj) => {
        if (obj instanceof THREE.Mesh && !obj.material.transparent) targetByMesh.set(obj, target);
      });
    }
    const interactiveMeshes: THREE.Mesh[] = [];
    const refreshOccluders = () => {
      interactiveMeshes.length = 0;
      occluders.length = 0;
      model.root.traverseVisible((obj) => {
        if (obj instanceof THREE.Mesh && !Array.isArray(obj.material) && !obj.material.transparent) {
          occluders.push(obj);
          const lensTarget = model.lensTargets.get(obj);
          if (lensTarget) targetByMesh.set(obj, lensTarget);
          if (targetByMesh.has(obj)) interactiveMeshes.push(obj);
        }
      });
    };
    const findInteractive = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(interactiveMeshes, false);
      if (hits.length > 0) {
        const hit = hits[0];
        // Stop controls on the far side from accepting clicks through the body.
        const [nearest] = raycaster.intersectObjects(occluders, false);
        if (nearest && nearest.distance + 0.025 < hit.distance) return null;
        const target = targetByMesh.get(hit.object);
        if (target) return { target: target.resolveHit?.(hit.point) ?? target, hit };
      }
      return null;
    };

    const dialAction = (target: Interactive3DTarget) => {
      if (target.partId === 'control-wheel' && target.keyCode !== SONY_KEY.ENTER) return 'step-iso';
      switch (target.action) {
        case 'cycle-mode':
        case 'step-ev':
        case 'step-zoom':
        case 'step-focus':
        case 'step-aperture':
        case 'step-speed':
        case 'step-iso':
        case 'step-drive':
        case 'step-eye':
          return target.action;
      }
    };
    // One wheel notch and 16 CSS pixels of travel cover the same range.
    const unitsPerNotch = (target: Interactive3DTarget) =>
      target.action === 'step-zoom' ? 2 : target.action === 'step-focus' ? 5 : 1;
    const bodyDial = (target: Interactive3DTarget) => {
      const action = dialAction(target);
      return action && target.partId !== 'fe40g' && action in dialAngles ? (action as Dial) : undefined;
    };
    let turnGesture: ReturnType<typeof dialGesture> | undefined;
    const adjust = (target: Interactive3DTarget, steps: number) => {
      const cb = props;
      if (target.partId) cb.onSelectPart?.(target.partId, true);
      const dial = bodyDial(target);
      if (dial) {
        model.turnEncoder(dial, steps);
        invalidate();
      }
      switch (dialAction(target)) {
        case 'cycle-mode':
          cb.onCycleMode?.(steps);
          break;
        case 'step-ev':
          cb.onStepEv?.(steps);
          break;
        case 'step-aperture':
          if (target.partId === 'fe40g') cb.lensControls.turnRing(steps);
          else cb.onAperture(steps);
          break;
        case 'step-focus':
          cb.lensControls.stepFocus(steps);
          break;
        case 'step-zoom':
          cb.lensControls.stepZoom(steps);
          break;
        case 'step-speed':
          cb.onShutterSpeed(steps);
          break;
        case 'step-drive':
          cb.bodyControls.changeDrive(steps);
          break;
        case 'step-eye':
          cb.bodyControls.changeEye(steps);
          break;
        case 'step-iso':
          cb.onControlWheel(steps);
          break;
      }
    };
    let downX = 0;
    let downY = 0;
    let pointerId: number | undefined;
    let captured: Interactive3DTarget | undefined;
    let axis: 'x' | 'y' | undefined;
    let last = 0;
    let consumed = false;
    let halfPress: number | undefined;
    let monitorDrag: LcdPose | undefined;
    let latchDrag: { axis: THREE.Vector2; value: number } | undefined;
    let powerDrag: { axis: THREE.Vector2; origin: number; position: number } | undefined;
    let switchDrag:
      | {
          action: 'toggle-af' | 'toggle-click';
          lens: LensId;
          axis: THREE.Vector2;
          origin: number;
          position: number;
        }
      | undefined;
    let shoeDrag: { axis: THREE.Vector2; origin: number; value: number } | undefined;
    const previewPose = ({ open, swivel }: LcdPose) =>
      model.setLcdPose(-THREE.MathUtils.degToRad(open), THREE.MathUtils.degToRad(swivel));
    let releaseKey: (() => void) | undefined;
    let shutterHeld = false,
      fullPress = false;
    let panel:
      | { send: (x: number, y: number, end: boolean) => void; x: number; y: number; time: number }
      | undefined;
    const resetGesture = () => {
      invalidate();
      if (panel) {
        panel.send(panel.x, panel.y, true);
        panel = undefined;
      }
      if (releaseKey) {
        releaseKey();
        releaseKey = undefined;
        model.holdButton();
        invalidate();
      }
      if (shutterHeld) {
        shutterHeld = fullPress = false;
        props.onSendKey(SONY_KEY.SHUTTER_HALF, 'SHUTTER_RELEASE');
      }
      window.clearTimeout(halfPress);
      if (latchDrag) {
        model.previewBatteryLatch();
        latchDrag = undefined;
        invalidate();
      }
      if (powerDrag) {
        model.previewPower();
        powerDrag = undefined;
      }
      if (switchDrag) {
        model.previewLensSwitch();
        switchDrag = undefined;
      }
      if (shoeDrag) model.setShoeCapRemoved(props.shoeCapRemoved);
      shoeDrag = undefined;
      if (monitorDrag) previewPose(props.lcdPose);
      monitorDrag = undefined;
      if (captured?.action === 'key') model.holdButton();
      if (captured?.action === 'hold-focus') {
        model.holdButton();
        props.lensControls.holdFocus(false);
      }
      if (captured?.action === 'shutter-press') model.holdShutter(false);
      if (captured?.action === 'toggle-lens') model.holdLensRelease(false);
      captured = undefined;
      turnGesture = undefined;
      pointerId = undefined;
      axis = undefined;
      consumed = false;
      last = 0;
    };
    const cancelGesture = () => {
      resetGesture();
      onPointerLeave();
    };
    const onCancel = (e: PointerEvent) => {
      if (pointerId === e.pointerId) cancelGesture();
    };
    const onPointerDown = (e: PointerEvent) => {
      invalidate();
      if (!e.isPrimary || e.button !== 0) return;
      resetGesture();
      pointerId = e.pointerId;
      downX = e.clientX;
      downY = e.clientY;
      const found = findInteractive(downX, downY);
      const target = found?.target;
      if (target?.action === 'lcd-touch' && found?.hit.uv) {
        const x = found.hit.uv.x,
          y = 1 - found.hit.uv.y;
        const send = props.onPanelDown?.(x, y);
        if (send) {
          panel = { send, x, y, time: 0 };
          consumed = true;
          e.stopImmediatePropagation();
          renderer.domElement.setPointerCapture(e.pointerId);
          return;
        }
      }
      const physicalKey =
        target?.action === 'key' &&
        (target.keyCode === SONY_KEY.FN ||
          target.keyCode === SONY_KEY.C1 ||
          target.keyCode === SONY_KEY.AF_ON);
      const reversibleHood = target?.action === 'toggle-hood' && lens().suppliedHood;
      const card = target?.partId === 'sd-card' && target.action === 'bay' && target.item === 'card';
      if (
        !target ||
        (!card &&
          !reversibleHood &&
          target.action !== 'key' &&
          !dialAction(target) &&
          ![
            'toggle-power',
            'battery-latch',
            'toggle-shoe-cap',
            'cycle-lcd',
            'hold-focus',
            'shutter-press',
            'toggle-af',
            'toggle-click',
            'toggle-lens',
          ].includes(target.action))
      )
        return;
      // Capture before OrbitControls receives the pointer, including on touch screens.
      e.stopImmediatePropagation();
      renderer.domElement.setPointerCapture(e.pointerId);
      captured = target;
      const dial = bodyDial(target);
      if (dial && found) {
        cancelFly();
        turnGesture = dialGesture(
          dial,
          target.mesh,
          found.hit.point,
          camera,
          renderer.domElement.getBoundingClientRect(),
          downX,
          downY,
        );
      }
      hoverTarget = target;
      setHoverInfo({
        partId: target.partId,
        label: target.label,
        hint: target.hint,
        dial: !!dialAction(target),
        wheel: target.partId === 'control-wheel',
      });
      if (target.action === 'toggle-power' && found) {
        cancelFly();
        // Project the arc at the actual contact point on the tilted collar.
        const pivot = target.mesh.parent!;
        const center = pivot.getWorldPosition(new THREE.Vector3());
        const normal = new THREE.Vector3(0, 1, 0).transformDirection(pivot.matrixWorld);
        const origin = Number(props.powerOn);
        const project = (position: number) =>
          found.hit.point
            .clone()
            .sub(center)
            .applyAxisAngle(normal, (position - origin) * POWER_SWEEP)
            .add(center)
            .project(camera);
        const off = project(0),
          on = project(1);
        const path = new THREE.Vector2(
          ((on.x - off.x) * renderer.domElement.clientWidth) / 2,
          ((on.y - off.y) * renderer.domElement.clientHeight) / 2,
        );
        const distance = Math.max(16, path.length());
        powerDrag = { axis: path.normalize().divideScalar(distance), origin, position: origin };
        return;
      }
      if (reversibleHood) {
        const lensId = props.lensId;
        halfPress = window.setTimeout(() => {
          consumed = true;
          if (!props.lensAttached || props.lensId !== lensId) return;
          props.lensControls.flipHood();
          setHoverInfo({
            label: tr('遮光罩', 'Lens hood'),
            hint: props.lensControls.accessories.reversed
              ? tr('反装收纳', 'Reversed for storage')
              : tr('正装拍摄', 'Mounted for shooting'),
          });
        }, 500);
        return;
      }
      if (card) {
        halfPress = window.setTimeout(() => {
          consumed = true;
          props.onSelectPart?.('sd-card', true);
          props.onBay('sd-card', 'removed');
          setHoverInfo({
            label: tr('SD 卡已取出', 'SD card removed'),
            hint: tr('点击空卡槽放回', 'Click the empty slot to put it back'),
          });
        }, 550);
        return;
      }
      if (
        target.action === 'key' &&
        (target.partId !== 'control-wheel' || target.keyCode === SONY_KEY.ENTER)
      ) {
        model.holdButton(target.mesh);
        invalidate();
      }
      if (physicalKey && target.keyCode !== undefined) {
        releaseKey = props.onPressKey(target.keyCode, say(target.label));
        if (releaseKey) {
          props.onButtonClick();
          consumed = true;
          if (target.partId) props.onSelectPart?.(mapFromModelPartId(target.partId), true);
          invalidate();
        }
        return;
      }
      // Direction pads share the draggable wheel. Wait for a stationary
      // hold before repeating, so a rotation never emits a stray arrow.
      if (
        target.partId === 'control-wheel' &&
        target.keyCode !== undefined &&
        [SONY_KEY.UP, SONY_KEY.DOWN, SONY_KEY.LEFT, SONY_KEY.RIGHT].some((k) => k === target.keyCode)
      ) {
        const code = target.keyCode;
        halfPress = window.setTimeout(() => {
          consumed = true;
          model.holdButton(code);
          props.onButtonClick();
          invalidate();
          const repeat = () => props.onSendKey(code, say(target.label));
          if (repeat() === false || !props.powerOn) return;
          const timer = window.setInterval(repeat, 160);
          releaseKey = () => window.clearInterval(timer);
        }, 410);
      }
      if (target.action === 'battery-latch' && target.mesh.parent?.rotation.z === 0) {
        cancelFly();
        const start = target.mesh.getWorldPosition(new THREE.Vector3()).project(camera);
        const end = target.mesh.localToWorld(new THREE.Vector3(0.376, 0, 0)).project(camera);
        const path = new THREE.Vector2(
          ((end.x - start.x) * renderer.domElement.clientWidth) / 2,
          ((end.y - start.y) * renderer.domElement.clientHeight) / 2,
        );
        const distance = Math.max(18, path.length());
        latchDrag = { axis: path.normalize().divideScalar(distance), value: 0 };
      }
      if (target.action === 'toggle-af' || target.action === 'toggle-click') {
        cancelFly();
        // Local +Y points to AF or ON, including on the opposite side of the barrel.
        const af = target.action === 'toggle-af';
        const start = target.mesh.getWorldPosition(new THREE.Vector3()).project(camera);
        const end = target.mesh.localToWorld(new THREE.Vector3(0, af ? 0.35 : 0.308, 0)).project(camera);
        const path = new THREE.Vector2(
          ((end.x - start.x) * renderer.domElement.clientWidth) / 2,
          ((end.y - start.y) * renderer.domElement.clientHeight) / 2,
        );
        const origin = (af ? !props.lensControls.mfSwitch : props.lensControls.clickStops) ? 1 : -1;
        const distance = Math.max(18, path.length());
        switchDrag = {
          action: target.action,
          lens: props.lensId,
          axis: path.normalize().multiplyScalar(2 / distance),
          origin,
          position: origin,
        };
      }
      if (target.action === 'toggle-shoe-cap') {
        cancelFly();
        // Project the local back-slide into pointer space so the same gesture
        // works when viewing the camera from the front or either side.
        const holder = model.parts.get('shoe-cap')!;
        const start = holder.localToWorld(new THREE.Vector3(SHOE.x, SHOE.y, SHOE.z));
        const travel = new THREE.Vector3(0, SHOE.lift, -SHOE.slide);
        if (props.shoeCapRemoved) start.sub(travel);
        const end = start.clone().add(travel).project(camera);
        start.project(camera);
        const element = renderer.domElement;
        const path = new THREE.Vector2(
          ((end.x - start.x) * element.clientWidth) / 2,
          ((end.y - start.y) * element.clientHeight) / 2,
        );
        if (path.length() < 12) path.set(0, -60);
        const origin = Number(props.shoeCapRemoved);
        const distance = Math.max(52, path.length());
        shoeDrag = { axis: path.normalize().divideScalar(distance), origin, value: origin };
      }
      if (target.action === 'hold-focus') {
        props.onButtonClick();
        consumed = true;
        model.holdButton(target.mesh);
        const cb = props;
        const active = cb.powerOn && !cb.optics.manualFocus;
        cb.lensControls.holdFocus(active);
        setHoverInfo({
          label: tr('对焦保持', 'Focus hold'),
          hint: active
            ? tr('对焦已锁定 · 松开恢复', 'Focus locked · Release to resume')
            : cb.powerOn
              ? tr('请切换到 AF', 'Switch to AF')
              : tr('请先开机', 'Power on first'),
        });
      }
      if (target.action === 'toggle-lens') {
        model.holdLensRelease(true);
        halfPress = window.setTimeout(() => {
          consumed = true;
          setHoverInfo({
            label: tr('卡口锁销已回缩', 'Mount pin retracted'),
            hint: tr('松开复位 · 短按拆装镜头', 'Release to reset · Tap to detach or attach the lens'),
          });
        }, 360);
      }
      if (target.action === 'shutter-press') {
        halfPress = window.setTimeout(() => {
          consumed = true;
          model.holdShutter(true);
          invalidate();
          releaseKey = props.onPressKey(SONY_KEY.SHUTTER, 'SHUTTER');
          if (releaseKey) {
            setHoverInfo({
              label: tr('连拍', 'Continuous shooting'),
              hint: tr('松开结束', 'Release to stop'),
            });
            return;
          }
          shutterHeld = true;
          props.onSendKey(SONY_KEY.SHUTTER_HALF, 'SHUTTER_HALF');
          setHoverInfo({
            label: tr('快门半按', 'Shutter half-pressed'),
            hint: props.powerOn
              ? tr('向下拖动拍摄 · 松开结束', 'Drag down to shoot · Release to stop')
              : tr('请先开机', 'Power on first'),
          });
        }, 360);
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!e.isPrimary) return;
      if (pointerId === e.pointerId) {
        if (panel) {
          if (e.timeStamp - panel.time < 16) return;
          const found = findInteractive(e.clientX, e.clientY);
          if (found?.target.action === 'lcd-touch' && found.hit.uv) {
            panel.time = e.timeStamp;
            panel.x = found.hit.uv.x;
            panel.y = 1 - found.hit.uv.y;
            panel.send(panel.x, panel.y, false);
          }
          return;
        }
        const dx = e.clientX - downX;
        const dy = downY - e.clientY;
        // A held S1 can continue to S2 without a second half-press.
        if (shutterHeld && !fullPress && captured?.action === 'shutter-press' && dy < -22) {
          fullPress = true;
          props.onSendKey(SONY_KEY.SHUTTER, 'S2');
          return;
        }
        // The diopter wheel can be only 18 px across in the default rear view.
        const threshold = captured?.action === 'step-eye' ? 1.5 : turnGesture ? 4 : 6;
        if (Math.hypot(dx, dy) > threshold) {
          consumed = true;
          window.clearTimeout(halfPress);
          if (!axis && captured?.partId === 'control-wheel') {
            releaseKey?.();
            releaseKey = undefined;
            model.holdButton();
            invalidate();
          }
          axis ??= Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
        }
        if (axis && latchDrag) {
          const delta = latchDrag.axis.x * dx + latchDrag.axis.y * dy;
          latchDrag.value = THREE.MathUtils.clamp(delta, 0, 1);
          model.previewBatteryLatch(latchDrag.value);
          invalidate();
          setHoverInfo({
            label: tr('仓盖锁扣', 'Cover latch'),
            hint:
              latchDrag.value >= 0.6
                ? tr('松手开盖', 'Release to open')
                : tr('向 OPEN 滑动', 'Slide towards OPEN'),
          });
        }
        if (axis && powerDrag) {
          const { origin, axis: path } = powerDrag;
          powerDrag.position = THREE.MathUtils.clamp(origin + path.x * dx + path.y * dy, 0, 1);
          model.previewPower(powerDrag.position);
          invalidate();
          setHoverInfo({
            label: tr('电源', 'Power'),
            hint:
              powerDrag.position >= 0.5
                ? tr('松手拨到 ON', 'Release to turn ON')
                : tr('松手拨到 OFF', 'Release to turn OFF'),
          });
        }
        if (axis && switchDrag) {
          const drag = switchDrag;
          const delta = drag.axis.x * dx + drag.axis.y * dy;
          drag.position = THREE.MathUtils.clamp(drag.origin + delta, -1, 1);
          model.previewLensSwitch(drag);
          const af = drag.action === 'toggle-af';
          const next = af ? (drag.position >= 0 ? 'AF' : 'MF') : drag.position >= 0 ? 'ON' : 'OFF';
          setHoverInfo({ label: af ? 'AF / MF' : 'CLICK', hint: tr('松手设为 ', 'Release to set ') + next });
          invalidate();
        }
        if (axis && shoeDrag) {
          const delta = shoeDrag.axis.x * dx + shoeDrag.axis.y * dy;
          shoeDrag.value = THREE.MathUtils.clamp(shoeDrag.origin + delta, 0, 1);
          model.slideShoeCap(shoeDrag.value);
          invalidate();
          setHoverInfo({
            label: tr('热靴盖', 'Shoe cap'),
            hint:
              shoeDrag.value >= 0.5
                ? tr('松手取下', 'Release to remove')
                : tr('松手装回', 'Release to refit'),
          });
        }
        if (axis && captured?.action === 'cycle-lcd') {
          const pxPerDegree = Math.min(1.2, renderer.domElement.clientWidth / 300);
          const horizontal = camera.position.z < controls.target.z ? dx : -dx;
          monitorDrag = dragMonitor(props.lcdPose, axis, (axis === 'x' ? horizontal : dy) / pxPerDegree);
          previewPose(monitorDrag);
          invalidate();
          setHoverInfo({
            label: tr('侧开', 'Open') + ` ${monitorDrag.open}°`,
            hint: tr('旋转', 'Rotation') + ` ${monitorDrag.swivel}°`,
          });
        }
        if (axis && captured && turnGesture) {
          const steps = turnGesture(e.clientX, e.clientY);
          if (steps) adjust(captured, steps);
          return;
        }
        if (axis && captured && dialAction(captured)) {
          const value = axis === 'x' ? dx : dy;
          const smooth =
            captured.action === 'step-aperture' &&
            captured.partId === 'fe40g' &&
            !props.lensControls.clickStops;
          // Quantize at 1 mm or one focus unit, keeping fractional travel
          // between pointer events. Body dials still move by whole detents.
          const position = (value * unitsPerNotch(captured)) / 16;
          const steps = smooth ? position - last : Math.trunc(position - last);
          if (steps) {
            adjust(captured, steps);
            last += steps;
          }
        }
        return;
      }
      const found = findInteractive(e.clientX, e.clientY);
      const next = found?.target ?? null;
      if (next !== hoverTarget) {
        invalidate();
        hoverTarget = next;
        if (next) {
          setHoverInfo({
            partId: next.partId,
            label: next.label,
            hint: next.hint,
            dial: !!dialAction(next),
            wheel: next.partId === 'control-wheel',
            isLcd: next.action === 'lcd-touch',
          });
          if (next.partId) model.highlightPart(next.partId);
        } else {
          setHoverInfo(null);
          model.highlightPart(mapToModelPartId(props.selectedPart));
        }
      }
    };
    const onPointerLeave = () => {
      hoverTarget = null;
      setHoverInfo(null);
      model.highlightPart(mapToModelPartId(props.selectedPart));
      invalidate();
    };
    const onPointerUp = (e: PointerEvent) => {
      invalidate();
      if (pointerId !== e.pointerId) return;
      const skip = consumed;
      const pressed = captured;
      if (latchDrag && latchDrag.value >= 0.6) {
        props.onSelectPart?.('battery-base', true);
        props.onBay('battery-base');
      }
      if (
        powerDrag &&
        consumed &&
        powerDrag.position >= 0.5 !== props.powerOn &&
        powerDrag.origin === Number(props.powerOn)
      )
        props.onTogglePower?.();
      if (switchDrag && consumed && switchDrag.lens === props.lensId && props.lensAttached) {
        const positive = switchDrag.position >= 0;
        if (switchDrag.action === 'toggle-af') {
          if (positive === props.lensControls.mfSwitch) props.lensControls.toggleFocus();
        } else if (positive !== props.lensControls.clickStops) props.lensControls.toggleClick();
      }
      if (shoeDrag && consumed) {
        const removed = shoeDrag.value >= 0.5;
        model.setShoeCapRemoved(removed);
        if (removed !== props.shoeCapRemoved) props.onToggleShoeCap?.();
        props.onSelectPart?.('shoe-cap', true);
        shoeDrag = undefined;
      }
      if (monitorDrag) {
        props.onLcdPose(monitorDrag);
        props.onSelectPart?.('lcd', true);
        monitorDrag = undefined;
      }
      resetGesture();
      if (skip) {
        onPointerLeave();
        onPointerMove(e);
        return;
      }
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const found = findInteractive(e.clientX, e.clientY);
      if (pressed && found?.target !== pressed) return;
      if (found) {
        const { target, hit } = found;
        model.triggerButtonPress(target.mesh);
        if (
          target.partId &&
          target.action !== 'lcd-touch' &&
          (target.action === 'key' || !dialAction(target))
        ) {
          props.onSelectPart?.(mapFromModelPartId(target.partId), true);
        }
        switch (target.action) {
          case 'inspect-plate':
            usingPreset = true;
            setInspectPlate((value) => !value);
            return;
          case 'toggle-shoe-cap':
            props.onToggleShoeCap?.();
            return;
          case 'toggle-power':
            props.onTogglePower?.();
            return;
          case 'shutter-press':
            props.onSendKey(SONY_KEY.SHUTTER, 'SHUTTER');
            return;
          case 'battery-latch':
          case 'bay':
            if (target.partId && isBay(target.partId)) props.onBay(target.partId, target.item);
            return;
          case 'step-drive':
          case 'step-eye':
            if (target.partId) props.onSelectPart?.(target.partId, true);
            if (target.action === 'step-drive') props.bodyControls.changeDrive();
            else props.bodyControls.changeEye();
            return;
          case 'toggle-click':
            props.lensControls.toggleClick();
            return;
          case 'toggle-af':
            props.lensControls.toggleFocus();
            return;
          case 'toggle-filter':
          case 'toggle-hood':
            props.lensControls.toggleAccessory(target.action === 'toggle-hood' ? 'hood' : 'filter');
            onPointerLeave();
            return;
          case 'step-aperture':
            if (target.partId === 'fe40g') props.lensControls.toggleAutoIris();
            else adjust(target, 1);
            return;
          case 'step-focus':
          case 'step-zoom':
          case 'cycle-mode':
          case 'step-speed':
          case 'step-iso':
          case 'step-ev':
            adjust(target, unitsPerNotch(target));
            return;
          case 'remove-cap':
            props.onToggleCap();
            return;
          case 'toggle-lens':
            props.onToggleLens?.();
            return;
          case 'toggle-finder':
            props.bodyControls.toggleFinder();
            return;
          case 'cycle-lcd':
            props.onCycleLcdPose?.();
            return;
          case 'lcd-touch':
            if (hit.uv) {
              props.onLcdTouchUv?.(hit.uv.x, 1 - hit.uv.y);
            }
            return;
          case 'key':
            if (target.keyCode !== undefined) {
              props.onButtonClick();
              props.onSendKey(target.keyCode, say(target.label));
            }
            return;
        }
      }

      if (lensView() === 'rear') return;
      const [hit] = raycaster.intersectObjects(occluders, false);
      let obj: THREE.Object3D | null = hit?.object ?? null;
      while (obj && !obj.userData.partId) obj = obj.parent;
      if (obj) props.onSelectPart?.(mapFromModelPartId(obj.userData.partId), false);
    };
    let wheelSum = 0;
    let wheelTime = 0;
    let wheelTarget: string | undefined;
    const onWheel = (e: WheelEvent) => {
      const hovered = findInteractive(e.clientX, e.clientY)?.target;
      if (!hovered || !dialAction(hovered) || e.ctrlKey) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (wheelTarget !== hovered.action || e.timeStamp - wheelTime > 180) wheelSum = 0;
      wheelTime = e.timeStamp;
      wheelTarget = hovered.action;
      wheelSum += e.deltaMode ? Math.sign(e.deltaY) * 60 : THREE.MathUtils.clamp(e.deltaY, -60, 60);
      if (Math.abs(wheelSum) >= 60) {
        adjust(hovered, -Math.sign(wheelSum) * unitsPerNotch(hovered));
        wheelSum -= Math.sign(wheelSum) * 60;
      }
    };
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', cancelGesture);
    renderer.domElement.addEventListener('pointercancel', onCancel);
    renderer.domElement.addEventListener('lostpointercapture', onCancel);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false, capture: true });

    const insets = { ...props.insets };
    const frame: CalloutFrame = { left: 0, top: 0, width: 1, height: 1, canvasWidth: 1, canvasHeight: 1 };
    // The canvas fills the window. Offset the projection so the model stays
    // centered in the part that the toolbar and detail card leave free.
    const layout = () => {
      const width = Math.max(240, host.clientWidth);
      const height = Math.max(240, host.clientHeight);
      const freeWidth = Math.max(200, width - insets.right);
      const freeHeight = Math.max(160, height - insets.top - insets.bottom);
      // Reserve gutters for the leaders on portrait and split-screen viewports.
      camera.zoom = Math.min(1.12, freeWidth / freeHeight);
      camera.setViewOffset(freeWidth, freeHeight, 0, -insets.top, width, height);
      frame.width = Math.min(freeWidth, MAX_LABEL_WIDTH);
      frame.height = freeHeight;
      frame.left = (freeWidth - frame.width) / 2;
      frame.top = insets.top;
      frame.canvasWidth = width;
      frame.canvasHeight = height;
      Object.assign(overlayFrame.style, {
        left: `${frame.left}px`,
        top: `${frame.top}px`,
        width: `${frame.width}px`,
        height: `${frame.height}px`,
      });
    };
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    /** Ease toward the requested insets. Returns true while still moving. */
    const easeInsets = () => {
      let changed = false;
      let moving = false;
      for (const edge of ['top', 'right', 'bottom'] as const) {
        const delta = props.insets[edge] - insets[edge];
        if (!delta) continue;
        changed = true;
        if (reducedMotion.matches || Math.abs(delta) < 0.5) insets[edge] = props.insets[edge];
        else {
          insets[edge] += delta * 0.2;
          moving = true;
        }
      }
      if (changed) {
        layout();
        redraw = true;
      }
      return moving;
    };
    createEffect(on(() => props.insets, invalidate));

    const ro = new ResizeObserver(() => {
      renderer.setSize(Math.max(240, host.clientWidth), Math.max(240, host.clientHeight));
      layout();
      invalidate();
    });
    ro.observe(host);

    const updateCallouts = createModelCallouts(
      props,
      frame,
      overlaySvg,
      camera,
      controls.target,
      model,
      occluders,
      lensView,
      lcdDetail,
    );

    const from = new THREE.Spherical();
    const to = new THREE.Spherical();
    const offset = new THREE.Vector3();
    let lastLcdVersion = -1;
    let raf = 0;
    const animate = () => {
      raf = 0;
      if (flyTargetPos && flyTargetLook) {
        // Orbit along the shortest arc instead of cutting through the body.
        from.setFromVector3(offset.subVectors(camera.position, controls.target));
        to.setFromVector3(offset.subVectors(flyTargetPos, flyTargetLook));
        const angle = to.theta - from.theta;
        from.theta += Math.atan2(Math.sin(angle), Math.cos(angle)) * 0.16;
        from.phi = THREE.MathUtils.lerp(from.phi, to.phi, 0.16);
        from.radius = THREE.MathUtils.lerp(from.radius, to.radius, 0.16);
        controls.target.lerp(flyTargetLook, 0.16);
        camera.position.setFromSpherical(from).add(controls.target);
        if (
          camera.position.distanceTo(flyTargetPos) < 0.08 &&
          controls.target.distanceTo(flyTargetLook) < 0.05
        ) {
          flyTargetPos = null;
          flyTargetLook = null;
        }
      }
      const easing = easeInsets();
      controls.update();
      const moved = model.tickAnimations();
      if (moved || flyTargetPos || easing) schedule();
      const layoutChanged = redraw || moved;
      if (!layoutChanged && lastLcdVersion === model.lcdTexture.version) return;
      lastLcdVersion = model.lcdTexture.version;
      redraw = false;
      if (props.renderStyle === 'lineart') drawing.render(scene, dark());
      else {
        scene.environment = (environment ??= createStudioEnvironment(renderer)).texture;
        renderer.render(scene, camera);
      }
      if (layoutChanged) {
        refreshOccluders();
        updateCallouts();
      }
    };
    // Coalesce input, LCD and animation work. A stationary camera needs
    // no frame callbacks, and LCD-only frames skip the label raycasts.
    schedule = () => {
      if (!raf) raf = requestAnimationFrame(animate);
    };
    props.onLcdReady(() => {
      model.lcdTexture.needsUpdate = true;
      schedule();
    });
    schedule();

    onCleanup(() => {
      schedule = () => {};
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.removeEventListener('change', invalidate);
      controls.removeEventListener('start', cancelFly);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      resetGesture();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', cancelGesture);
      renderer.domElement.removeEventListener('pointercancel', onCancel);
      renderer.domElement.removeEventListener('lostpointercapture', onCancel);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('wheel', onWheel, { capture: true });
      controls.dispose();
      environment?.dispose();
      drawing.dispose();
      renderer.dispose();
      props.onLcdReady();
    });
  });

  // Keep a custom orbit intact when changing the assembly.
  createEffect(
    on([() => props.view, () => props.zoom, () => props.focus, () => lensView()], () => {
      usingPreset = true;
      setInspectPlate(false);
    }),
  );

  createEffect(
    on([() => props.lensId, () => lensView()], () => {
      if (lensView() !== 'body') usingPreset = true;
    }),
  );

  createEffect(
    on(
      [
        () => props.view,
        () => props.focus,
        () => props.zoom,
        inspectGlass,
        inspectRear,
        inspectPlate,
        () => props.capped,
        () => props.lensId,
        () => props.lensAttached,
        () => props.explode,
        () => props.lcdPose,
        () => props.showCallouts,
        () => props.shoeCapRemoved,
        createMemo(() => props.optics.focalMm),
        batteryRemoved,
      ],
      () => {
        if (!usingPreset) return;
        invalidate();
        const [x, y, z] = VIEW_CAM_POS[props.view];
        const extension = zoomExtension(props.lensId, props.optics.focalMm);
        const extraLength = props.lensAttached
          ? (LENS_SPECS[props.lensId].barrelLengthMm - LENS_SPECS.fe40g.barrelLengthMm) / 10 + extension
          : 0;
        const profileView = props.view !== 'front' && props.view !== 'rear';
        const centerZ =
          profileView && props.lensAttached ? 1.4 + extraLength / 2 + (props.explode ? 2 : 0) : 0;
        const extended = props.lcdPose.open > 90 && props.view !== 'side';
        const centerX = extended ? 3 : 0;
        const distance =
          (props.explode ? 1.5 : 1) + (extended ? 0.55 : 0) + extraLength / (profileView ? 16 : 32);
        const part = props.focus.part ? PART_BY_ID.get(props.focus.part) : null;
        if (inspectPlate() && !props.explode) {
          flyTargetLook = new THREE.Vector3(3.68, -3.59, -0.273);
          flyTargetPos = flyTargetLook.clone().add(new THREE.Vector3(0, -12.15, 0.25));
          return;
        }
        if (inspectRear()) {
          const look = new THREE.Vector3(0, 0, 0.65);
          const { top, right, bottom } = props.insets;
          const width = Math.max(1, (hostElement?.clientWidth ?? 1) - right);
          const aspect = Math.max(1, ((hostElement?.clientHeight ?? 1) - top - bottom) / width);
          const framing =
            ((props.showCallouts ? 26 : 20) * aspect * LENS_SPECS[props.lensId].barrelDiameterMm) / 68;
          flyTargetLook = look;
          flyTargetPos = look
            .clone()
            .addScaledVector(
              new THREE.Vector3(0.38, 0.19, -1).normalize(),
              Math.max(12, framing / props.zoom),
            );
          return;
        }
        if (inspectGlass()) {
          const look = new THREE.Vector3(0, 0, (props.lensId === 'fe40g' ? 0.55 : 1.15) + extension / 2);
          const distance =
            { fe2070g: 44, fe40g: 24, fe50gm: 38, fe2470gm2: 53 }[props.lensId] + extension * 1.8;
          flyTargetLook = look;
          flyTargetPos = look
            .clone()
            .addScaledVector(new THREE.Vector3(-1, 0.17, 0.36).normalize(), distance / props.zoom);
          return;
        }
        if (part?.id === 'battery-base' && !props.explode) {
          const removed = batteryRemoved();
          const look = removed
            ? new THREE.Vector3(-4.26, -4.55, -1.65)
            : new THREE.Vector3(-4.02, -3.96, 0.47);
          const dir = (
            removed ? new THREE.Vector3(-0.148, -1, 0.018) : new THREE.Vector3(-0.48, -1, 0.12)
          ).normalize();
          const range = removed ? 30 : 21;
          flyTargetLook = look;
          flyTargetPos = look.clone().addScaledVector(dir, Math.max(12, range / props.zoom));
          return;
        }
        if (
          !props.explode &&
          (part?.id === 'lens-release' || (part?.id === 'e-mount' && props.lensAttached))
        ) {
          // Look through the space below the grip so the barrel cannot hide the latch.
          const look = new THREE.Vector3(-1.2, -1.14, 1.96);
          flyTargetLook = look;
          flyTargetPos = look
            .clone()
            .addScaledVector(
              new THREE.Vector3(-0.52, -0.55, 1).normalize(),
              Math.max(12, (24 + extraLength * 0.5) / props.zoom),
            );
          return;
        }
        if ((part?.id === 'mi-shoe' || part?.id === 'shoe-cap') && !props.explode && props.zoom > 1) {
          const look = new THREE.Vector3(SHOE.x, SHOE.y, SHOE.z - (props.shoeCapRemoved ? 1.26 : 0.25));
          const direction = new THREE.Vector3(0.36, 1, -0.51).normalize();
          flyTargetLook = look;
          flyTargetPos = look.clone().addScaledVector(direction, 28 / props.zoom);
          return;
        }
        if (part?.id === 'lcd' && !props.explode) {
          const angle = THREE.MathUtils.degToRad(props.lcdPose.open);
          const hinge = LCD_HINGE;
          const radius = hinge.shaft + hinge.width / 2 + hinge.inset;
          const center = new THREE.Vector3(
            hinge.x - radius * Math.cos(angle),
            hinge.y,
            hinge.z - radius * Math.sin(angle),
          );
          const look = new THREE.Vector3(0.8 + 2.9 * Math.sin(angle / 2), -0.4, -1.6).lerp(
            center,
            Math.min(1, (props.zoom - 1) * 1.38),
          );
          const selfie = props.lcdPose.open === 176 && props.lcdPose.swivel === 0;
          const direction = new THREE.Vector3(0.29, 0.19, selfie ? 1 : -1).normalize();
          // In close-up, look towards the active face even at intermediate tilts.
          if (props.zoom > 1) {
            const tilt = THREE.MathUtils.degToRad(props.lcdPose.swivel);
            const face = new THREE.Vector3(
              Math.sin(angle) * Math.cos(tilt),
              Math.sin(tilt),
              -Math.cos(angle) * Math.cos(tilt),
            );
            face.x += 0.24;
            face.y += 0.1;
            direction.copy(face).normalize();
          }
          flyTargetLook = look;
          flyTargetPos = look
            .clone()
            .addScaledVector(
              direction,
              (38 + (selfie ? 18 + extraLength : 12) * Math.sin(angle / 2)) / props.zoom,
            );
          return;
        }
        if (part?.id === 'e-mount' && !props.lensAttached && !props.capped && !props.explode) {
          const look = new THREE.Vector3(1.16, 0.08, 1.42);
          flyTargetLook = look;
          flyTargetPos = look
            .clone()
            .addScaledVector(new THREE.Vector3(-0.34, 0.14, 1).normalize(), Math.max(12, 20 / props.zoom));
          return;
        }
        if (part?.id === 'sensor' && !props.lensAttached && !props.capped) {
          const look = new THREE.Vector3(1.16, 0.08, props.explode ? 3.52 : 0.14);
          flyTargetLook = look;
          flyTargetPos = look
            .clone()
            .addScaledVector(
              (props.explode ? new THREE.Vector3(-0.89, 0.24, 1) : new THREE.Vector3(0, 0, 1)).normalize(),
              Math.max(12, (props.explode ? 23 : 16.5) / props.zoom),
            );
          return;
        }
        if (
          props.focus.part === 'click-switch' &&
          props.lensId === 'fe40g' &&
          props.lensAttached &&
          !props.explode
        ) {
          const look = new THREE.Vector3(-1.4, -1.17, 4.18);
          flyTargetLook = look;
          flyTargetPos = look
            .clone()
            .addScaledVector(new THREE.Vector3(-1, -0.46, 0.41).normalize(), Math.max(12, 17 / props.zoom));
          return;
        }
        if (props.focus.part === 'iris' && props.lensAttached && !props.explode) {
          const spec = LENS_SPECS[props.lensId];
          const look = new THREE.Vector3(1.16, 0.08, 1.94 + spec.barrelLengthMm / 10 + extension);
          flyTargetLook = look;
          flyTargetPos = look
            .clone()
            .add(new THREE.Vector3(0, 0, Math.max(12, spec.barrelDiameterMm / (3.22 * props.zoom))));
          return;
        }
        const direction = new THREE.Vector3(x, y, z);
        if (part) direction.fromArray(part.direction);
        if (part?.id === 'fe40g' && props.explode) direction.set(1, 0.24, 0.42);
        direction.normalize();
        const look = new THREE.Vector3(centerX, 0, centerZ);
        if (part && !props.explode) {
          const anchor = new THREE.Vector3(...part.anchor);
          if (part.id === 'body-cap') anchor.set(1.16, 0.08, 2.46);
          if (part.id === 'fe40g') anchor.set(1.16, 0.08, 5.7 + extraLength);
          if (part.id === 'shoe-cap' && props.shoeCapRemoved)
            anchor.add(new THREE.Vector3(0, SHOE.lift, -SHOE.slide));
          look.lerp(anchor, Math.min(1, (props.zoom - 1) * 0.83 + 0.08));
        }
        if (part?.id === 'fe40g' && props.explode) look.z += 5.4;
        if (!part && props.view === 'front' && props.lensAttached && !props.explode) {
          // Center the camera and lens together in the opening view.
          const length = LENS_SPECS[props.lensId].barrelLengthMm / 99;
          look.add(new THREE.Vector3(0.9, -0.9, 4).multiplyScalar(length));
        }
        const closeUp =
          part &&
          !props.explode &&
          (part.group === 'rear-controls' || part.group === 'mode-dial' || part.group === 'grip');
        // Keep the full silhouette at 1×. Move towards the selected detail as
        // magnification increases, except for small ports which need immediate access.
        const smallPart =
          part &&
          !props.explode &&
          (isBay(part.id) || part.id === 'diopter' || part.id === 'evf' || part.id === 'drive-dial');
        const detail = smallPart || (closeUp && props.zoom > 1);
        if (part && detail) look.fromArray(part.anchor);
        if (part?.id === 'diopter' && !props.explode) look.x += 0.68;
        const overview = (props.showCallouts ? 51 : 38) * distance;
        const macro = props.showCallouts ? 27 : 22;
        const framing =
          detail && !smallPart && props.zoom === 1.5
            ? (macro + (props.showCallouts ? 51 : 38)) / 2
            : detail
              ? macro
              : overview;
        flyTargetPos = direction
          .multiplyScalar(THREE.MathUtils.clamp(framing / props.zoom, 12, 128))
          .add(look);
        flyTargetLook = look;
      },
    ),
  );

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative' }}>
      <div
        ref={(el) => {
          hostElement = el;
        }}
        style={{
          width: '100%',
          height: '100%',
          cursor: hoverInfo() ? (hoverInfo()!.isLcd ? 'crosshair' : 'pointer') : 'grab',
        }}
      />
      <div
        ref={(el) => {
          overlayFrame = el;
        }}
        class="stage-overlay"
      >
        <svg
          ref={(el) => {
            overlaySvg = el;
          }}
          class="three-callouts-svg"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            'pointer-events': 'none',
            overflow: 'visible',
          }}
        >
          {Object.entries(LENS_LABELS).map(([id, label]) => (
            <g data-lens={id} {...labelControl(id, label)}>
              <path
                class="halo"
                pointer-events="none"
                fill="none"
                stroke-width="2.6"
                opacity={props.renderStyle === 'studio' ? 0.6 : 0}
              />
              <path class="leader" pointer-events="none" fill="none" />
              <circle pointer-events="none" />
              <rect height="22" rx="5" />
              <text
                text-anchor="middle"
                font-size="12"
                font-family="-apple-system, BlinkMacSystemFont, sans-serif"
              />
            </g>
          ))}
          {PART_VIEWS.map((p) => (
            <g
              data-part={p.id}
              role="button"
              aria-label={p.id === 'fe40g' ? LENS_SPECS[props.lensId].shortName : p.label}
              aria-pressed={props.selectedPart === p.id}
              tabindex={0}
              style={{ 'pointer-events': 'auto', cursor: 'pointer' }}
              onClick={() => props.onSelectPart?.(p.id, false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  props.onSelectPart?.(p.id, false);
                }
              }}
            >
              <path
                class="halo"
                pointer-events="none"
                fill="none"
                stroke-width="2.6"
                opacity={props.renderStyle === 'studio' ? 0.6 : 0}
              />
              <path class="leader" pointer-events="none" fill="none" stroke-width="1" />
              <circle pointer-events="none" r="3" />
              <rect height="22" rx="5" stroke-width="1" />
              <text
                text-anchor="middle"
                font-size="12"
                font-weight="400"
                font-family="-apple-system, BlinkMacSystemFont, sans-serif"
              >
                {p.label}
              </text>
            </g>
          ))}
        </svg>
        <Show when={showBoot() && props.boot}>
          {(boot) => (
            <div class="three-orbit-hint boot-status">
              <span class="boot-steps" aria-hidden="true">
                {BOOT_STEPS.map((_, index) => (
                  <i
                    style={{
                      '--share':
                        index < boot().step ? 1 : index === boot().step ? (boot().percent ?? 0) / 100 : 0,
                    }}
                    classList={{ current: index === boot().step }}
                  />
                ))}
              </span>
              <span>
                <strong role="status">{say(BOOT_STEPS[boot().step])}</strong>
                {bootPercent(boot())} ·{' '}
                {tr('等待时可以拆镜头、转拨盘', 'Take off the lens or turn a dial while you wait')}
              </span>
            </div>
          )}
        </Show>
        <div class={`three-orbit-hint ${hoverInfo() ? 'active' : ''}`} hidden={showBoot()}>
          {props.playbackMode === 'calendar'
            ? tr(
                '方向键选择日期 · 左侧年月栏上下换月 · 中央键查看',
                'Arrow keys pick a date · Up and down in the left column change the month · Center button opens',
              )
            : props.playbackMode === 'index'
              ? tr(
                  '方向键选择 · 中央键查看或勾选 · 选中左栏按中央键打开日历',
                  'Arrow keys select · Center button opens or ticks · Center button on the left bar opens the calendar',
                )
              : props.playbackMode === 'multiple'
                ? tr(
                    '中央键勾选或取消 · 下键进入索引 · MENU 确定',
                    'Center button ticks · Down opens the index · MENU confirms',
                  )
                : props.playbackMode === 'delete'
                  ? tr(
                      '上下键选择 · 中央键确认 · MENU 取消',
                      'Up and down select · Center button confirms · MENU cancels',
                    )
                  : props.playbackMode === 'zoom'
                    ? tr(
                        '控制轮缩放 · 方向键移动 · 拨盘换图 · 中央键退出放大',
                        'Control wheel zooms · Arrow keys pan · Dials change the photo · Center button exits',
                      )
                    : hoverInfo()?.partId === 'af-on' && props.playbackIndex >= 0
                      ? tr(
                          '放大照片 · 转动控制轮调整倍率',
                          'Enlarge the photo · Turn the control wheel to zoom',
                        )
                      : hoverInfo()?.partId === 'fe40g'
                        ? `${say(hoverInfo()!.label)} · ${say(hoverInfo()!.hint)}　${lensReadout()}`
                        : hoverInfo()?.isLcd && props.playbackIndex >= 0
                          ? tr(
                              '点击画面两侧翻页 · 点击中央退出回放',
                              'Click the sides to browse · Click the center to exit playback',
                            )
                          : hoverInfo()?.isLcd && !props.powerOn
                            ? tr('点击屏幕开机', 'Click the screen to power on')
                            : hoverInfo()?.partId === 'drive-dial'
                              ? `${tr('下层拨杆', 'Lower lever')} · ${say(DRIVE_POSITIONS[props.bodyControls.drive])}　${tr('上层曝光', 'Upper dial')} · ${props.exposureMode}`
                              : hoverInfo()?.partId === 'evf'
                                ? props.bodyControls.proximity
                                  ? tr(
                                      '点击移开眼睛 · 关闭目镜预览',
                                      'Click to move your eye away · Turns the finder off',
                                    )
                                  : tr(
                                      '点击模拟靠近目镜 · 开机后同步彩色画面',
                                      'Click to look through the finder · Shows the live picture when powered on',
                                    )
                                : hoverInfo()?.partId === 'diopter'
                                  ? `${tr('屈光度演示', 'Diopter demo')} · ${props.bodyControls.eye > 0 ? '+' : ''}${props.bodyControls.eye}　${tr('拖动或滚轮调节', 'Drag or scroll to adjust')}`
                                  : hoverInfo()?.wheel && props.playbackIndex >= 0
                                    ? `${tr(tr('回放', 'Playback'), 'Playback')}　${props.playbackIndex + 1} / ${props.photoCount} · ${tr('左右键翻页 · 下键进入索引', 'Left and right browse · Down opens the index')}`
                                    : hoverInfo()?.dial
                                      ? `${say(hoverInfo()!.label)} · ${tr('拖动调节', 'Drag to adjust')}　${props.exposureMode}　F${props.optics.apertureX100 / 100}　${SHUTTER_STOPS[props.optics.shutterIdx].label}　${ISO_STOPS[props.optics.isoIdx].label}　EV ${props.evComp.toFixed(1)}`
                                      : hoverInfo()
                                        ? `${say(hoverInfo()!.label)} · ${say(hoverInfo()!.hint)}`
                                        : inspectRear()
                                          ? tr(
                                              '镜头后卡口 · 拖动镜筒旋转 · 拖动后组玻璃调节光圈',
                                              'Rear mount · Drag the barrel to rotate · Drag the rear glass to change the aperture',
                                            )
                                          : inspectGlass()
                                            ? tr(
                                                '镜组剖面 · 拖动旋转 · 在标注的截面上拖动调节',
                                                'Glass section · Drag to rotate · Drag a labeled section to adjust it',
                                              )
                                            : props.playbackIndex >= 0
                                              ? tr(
                                                  '点击画面两侧翻页 · 点击中央退出回放',
                                                  'Click the sides to browse · Click the center to exit playback',
                                                )
                                              : props.selectedPart === 'lcd' && props.powerOn
                                                ? tr(
                                                    '方向键选择 · Enter 确认 · Delete 代替 C2 · M 菜单 · 空格拍摄',
                                                    'Arrow keys select · Enter confirms · Delete is C2 · M opens the menu · Space shoots',
                                                  )
                                                : props.selectedPart === 'lcd'
                                                  ? tr(
                                                      '左右拖动屏幕边框开合 · 上下拖动翻转',
                                                      'Drag the screen frame sideways to open or close · Drag up or down to rotate',
                                                    )
                                                  : props.selectedPart === 'shoe-cap' ||
                                                      props.selectedPart === 'mi-shoe'
                                                    ? props.shoeCapRemoved
                                                      ? tr(
                                                          '沿导轨推回热靴盖 · 拖动机身旋转',
                                                          'Slide the shoe cap back along the rails · Drag the body to rotate',
                                                        )
                                                      : tr(
                                                          '向机背拖出热靴盖 · 拖动机身旋转',
                                                          'Slide the shoe cap out towards the rear · Drag the body to rotate',
                                                        )
                                                    : props.selectedPart === 'battery-base'
                                                      ? !props.bays['battery-base']?.open
                                                        ? tr(
                                                            '向 OPEN 滑动锁扣开盖',
                                                            'Slide the latch towards OPEN',
                                                          )
                                                        : batteryRemoved()
                                                          ? tr(
                                                              '点击电池放回仓内',
                                                              'Click the battery to put it back',
                                                            )
                                                          : tr(
                                                              '点击电池弹出或推回',
                                                              'Click the battery to eject or push it in',
                                                            )
                                                      : props.selectedPart === 'sensor' &&
                                                          !props.lensAttached &&
                                                          !props.capped
                                                        ? tr(
                                                            '点击上方按钮演示后帘与防抖 · 拖动机身旋转',
                                                            'Use the buttons above for the sensor demos · Drag the body to rotate',
                                                          )
                                                        : props.selectedPart === 'fe40g' && props.lensAttached
                                                          ? `${props.optics.focalMm} mm · F${props.optics.apertureX100 / 100} · ${props.optics.manualFocus ? 'MF ' + props.optics.focusPosition : 'AF'}　${props.showCallouts ? tr('拖动镜环或对应标注调节', 'Drag a ring or its label to adjust') : tr('拖动镜环调节', 'Drag a ring to adjust')}`
                                                          : tr(
                                                              '拖动机身旋转 · 拖动拨轮调参 · 点击仓盖、卡片或接口操作',
                                                              'Drag the body to rotate · Drag dials to adjust · Click covers, cards and ports',
                                                            )}
        </div>
      </div>
    </div>
  );
}
