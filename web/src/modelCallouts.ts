import { layoutColumn, type CalloutPlacement } from './calloutLayout';
import * as THREE from 'three';
import type { A7C2ModelHandle } from './a7c2Model';
import { isBay } from './compartments';
import { PART_VIEWS } from './partViews';
import { LENS_SPECS, type LensId } from './cameraTelemetry';

interface ProjectedItem extends CalloutPlacement {
  g: SVGGElement;
  label: string;
  tw: number;
}

export const LENS_LABELS = {
  contacts: 'Contacts',
  lug: 'Bayonet Lug',
  socket: 'Lock Socket',
  pupil: 'Rear Element',
  aperture: 'Aperture Ring',
  focus: 'Focus Ring',
  zoom: 'Zoom Ring',
  focusGroup: 'Focus Group',
  zoomGroup: 'Zoom Group',
  stop: 'Iris',
  switch: 'AF / MF',
  click: 'Aperture Click',
  filter: 'Filter',
  hood: 'Lens Hood',
};

export interface CalloutProps {
  selectedPart: string;
  lensAttached: boolean;
  lensId: LensId;
  shoeCapRemoved: boolean;
  explode: boolean;
  showCallouts: boolean;
  renderStyle: 'studio' | 'lineart';
}

/** The label area within the canvas, in CSS pixels. */
export interface CalloutFrame {
  left: number;
  top: number;
  width: number;
  height: number;
  canvasWidth: number;
  canvasHeight: number;
}

const LABEL_FONT = '12px -apple-system, BlinkMacSystemFont, sans-serif';
const labelWidths = new Map<string, number>();
let measure: CanvasRenderingContext2D | null = null;

/** Label width including 8px of padding on each side. */
function labelWidth(label: string) {
  let width = labelWidths.get(label);
  if (width === undefined) {
    measure ??= document.createElement('canvas').getContext('2d')!;
    measure.font = LABEL_FONT;
    width = Math.ceil(measure.measureText(label).width) + 16;
    labelWidths.set(label, width);
  }
  return width;
}

function labelElements(group: SVGGElement) {
  return {
    dot: group.querySelector('circle'),
    rect: group.querySelector('rect'),
    text: group.querySelector('text'),
    poly: group.querySelector('.leader'),
    halo: group.querySelector('.halo'),
  };
}

export function createModelCallouts(
  props: CalloutProps,
  frame: CalloutFrame,
  overlaySvg: SVGSVGElement,
  camera: THREE.PerspectiveCamera,
  target: THREE.Vector3,
  model: A7C2ModelHandle,
  occluders: THREE.Mesh[],
  lensView: () => 'body' | 'glass' | 'rear',
  lcdDetail: () => boolean,
) {
  // Project 3D part anchors into crisp non-overlapping architectural callout leader lines
  const dir = new THREE.Vector3();
  const line = new THREE.Vector2();
  const tmpVec = new THREE.Vector3();
  const leaderRay = new THREE.Raycaster();
  const toAnchor = new THREE.Vector3();
  const nodes = new Map<SVGGElement, ReturnType<typeof labelElements>>();
  for (const group of overlaySvg.querySelectorAll<SVGGElement>('g[data-part], g[data-lens]')) {
    nodes.set(group, labelElements(group));
  }
  const labelNodes = new Map(
    PART_VIEWS.map((part) => [part.id, overlaySvg.querySelector<SVGGElement>(`g[data-part="${part.id}"]`)]),
  );
  const lensLabels = Object.entries(LENS_LABELS).map(([id, label]) => ({
    id,
    label,
    g: overlaySvg.querySelector<SVGGElement>(`g[data-lens="${id}"]`),
  }));
  return function updateCallouts() {
    if (!props.showCallouts) {
      overlaySvg.style.display = 'none';
      return;
    }
    overlaySvg.style.display = 'block';
    const { width: vw, height: vh } = frame;
    const screenX = (x: number) => ((x + 1) * frame.canvasWidth) / 2 - frame.left;
    const screenY = (y: number) => ((1 - y) * frame.canvasHeight) / 2 - frame.top;
    const selId = props.selectedPart;
    dir.subVectors(camera.position, target).normalize();
    const facing = { front: dir.z, rear: -dir.z, top: dir.y, side: dir.x, bottom: -dir.y };

    const leftCol: ProjectedItem[] = [];
    const rightCol: ProjectedItem[] = [];

    // Add the lens-specific leaders only when examining the barrel.
    const inspect = selId === 'fe40g' && props.lensAttached && Math.abs(dir.z) < 0.91;
    for (const { id, g, label } of lensLabels) {
      if (!g) continue;
      g.style.display = 'none';
      const section = id === 'focusGroup' || id === 'zoomGroup' || id === 'stop';
      const rear = id === 'contacts' || id === 'lug' || id === 'socket' || id === 'pupil';
      if (
        rear
          ? lensView() !== 'rear' || dir.z > -0.22
          : !inspect || lensView() !== (section ? 'glass' : 'body')
      )
        continue;
      const point = model.lensAnchors().get(id);
      if (!point || !point.parent?.parent) continue;
      point.getWorldPosition(tmpVec);
      toAnchor.subVectors(tmpVec, camera.position);
      leaderRay.far = toAnchor.length() - 0.22;
      leaderRay.set(camera.position, toAnchor.normalize());
      if (leaderRay.intersectObjects(occluders, false).length) continue;
      tmpVec.project(camera);
      const sx = screenX(tmpVec.x),
        sy = screenY(tmpVec.y);
      const isRight = section || rear ? sx > vw / 2 : id === 'switch' || id === 'aperture' || id === 'zoom';
      const tw = labelWidth(label);
      if (Math.abs(tmpVec.x) > 1 || Math.abs(tmpVec.y) > 1 || (isRight ? vw - sx : sx) < tw + 18) continue;
      const offset = rear
        ? id === 'pupil' || id === 'lug'
          ? -72
          : 68
        : section
          ? id === 'stop'
            ? 105
            : -110
          : id === 'focus'
            ? -75
            : id === 'hood'
              ? 76
              : (sy - vh / 2) * 0.65;
      const ly = Math.max(28, Math.min(vh - 44, sy + offset));
      (isRight ? rightCol : leftCol).push({ id, label, g, sx, sy, ly, isRight, tw, isSel: false });
      g.style.display = 'block';
    }

    for (const part of PART_VIEWS) {
      const g = labelNodes.get(part.id);
      if (!g) continue;
      const group = model.parts.get(part.group);
      const lens = part.id === 'fe40g';
      const hidden =
        lensView() !== 'body' ||
        !group?.visible ||
        (lcdDetail() &&
          part.id !== 'lcd' &&
          (dir.z > 0 || !['evf', 'diopter', 'menu-btn', 'playback'].includes(part.id))) ||
        (inspect &&
          !lens &&
          (!props.explode || !['e-mount', 'sensor', 'shoe-cap', 'lcd'].includes(part.id))) ||
        (lens && !props.lensAttached) ||
        (part.id === 'evf' && selId === 'diopter') ||
        (part.id === 'mi-shoe' && !props.shoeCapRemoved && !props.explode) ||
        (part.id === 'sensor' &&
          (props.lensAttached || model.parts.get('body-cap')?.visible) &&
          !props.explode);
      const visibleFace = facing[part.face] > (part.face === 'top' ? 0.26 : 0.13) || (lens && dir.z > -0.28);
      if (hidden || (!visibleFace && !props.explode && part.id !== selId)) {
        g.style.display = 'none';
        continue;
      }
      tmpVec.fromArray(part.anchor);
      if (lens) {
        const spec = LENS_SPECS[props.lensId];
        const r = spec.barrelDiameterMm / 20 - 0.34;
        tmpVec.set(-0.8 * r, 0.6 * r, spec.barrelLengthMm / 10 - 0.155);
        model.lensFront().localToWorld(tmpVec);
      } else if (part.id === 'sensor') model.sensorDie.localToWorld(tmpVec.set(-1.49, 0.93, 0));
      else if (part.id === 'lcd') {
        // Place the leader on the outer bezel, clear of the live image.
        model.lcdScreen.getWorldPosition(tmpVec);
        const side = screenX(tmpVec.project(camera).x) < vw / 2 ? -1 : 1;
        const right = toAnchor
          .set(1, 0, 0)
          .transformDirection(model.lcdScreen.matrixWorld)
          .dot(tmpVec.setFromMatrixColumn(camera.matrixWorld, 0));
        const edge = Math.sign(right) * side;
        model.lcdScreen.localToWorld(
          tmpVec.set(edge * 3.49 - 0.24 * Math.cos(model.lcdScreen.rotation.z), -1.72, 0),
        );
      } else if (part.id === 'drive-dial') model.driveTab.localToWorld(tmpVec.set(-0.1, 0.08, 0));
      else if (part.id === 'power-switch') model.powerTab.getWorldPosition(tmpVec);
      else if (isBay(part.id)) {
        const lid = model.lids.get(part.id);
        const edge =
          part.id === 'battery-base' ? -0.94 * Math.min(1, Math.abs(lid?.parent?.rotation.z ?? 0)) : 0;
        lid?.localToWorld(tmpVec.set(edge, 0, 0));
      } else tmpVec.applyMatrix4(group.matrixWorld);
      // Skip hidden anchors. Cast only up to the surface, leaving a small
      // tolerance for the recessed glass, lettering and raised button rims.
      if (
        !lens &&
        (part.id !== selId || part.id === 'lens-release' || (part.id === 'e-mount' && props.lensAttached))
      ) {
        toAnchor.subVectors(tmpVec, camera.position);
        leaderRay.far = toAnchor.length() - 0.36;
        leaderRay.set(camera.position, toAnchor.normalize());
        if (leaderRay.intersectObjects(occluders, false).length) {
          g.style.display = 'none';
          continue;
        }
      }
      tmpVec.project(camera);
      if (Math.abs(tmpVec.z) > 1 || Math.abs(tmpVec.x) > 1 || Math.abs(tmpVec.y) > 1) {
        g.style.display = 'none';
        continue;
      }
      g.style.display = 'block';
      const sx = screenX(tmpVec.x);
      const sy = screenY(tmpVec.y);
      const isRight =
        part.id === 'drive-dial' && Math.abs(sx - vw / 2) < 100
          ? true
          : Math.abs(sx - vw / 2) < 22
            ? part.id === 'mode-dial' || (part.face === 'rear' && part.id !== 'lcd')
            : sx >= vw / 2;
      const label = lens ? LENS_SPECS[props.lensId].shortName : part.label;
      const tw = labelWidth(label);
      // Leave the actual control exposed when a close-up reaches the margin.
      if (part.id !== selId && (isRight ? vw - sx : sx) < tw + 24) {
        g.style.display = 'none';
        continue;
      }
      const item: ProjectedItem = {
        id: part.id,
        g,
        sx,
        sy,
        ly: Math.max(28, Math.min(vh - 44, vh / 2 + (sy - vh / 2) * 1.57)),
        isRight,
        label,
        tw,
        isSel: part.id === selId,
      };
      // Lift the lens name above the hood instead of laying it over the glass.
      if (lens && !item.isSel && dir.z > 0.5) item.ly = Math.max(28, sy - vh * 0.22);
      if (isRight) rightCol.push(item);
      else leftCol.push(item);
    }

    const inspectBarrel = inspect && lensView() === 'body';
    layoutColumn(leftCol, vw, vh, dir.y, inspectBarrel);
    layoutColumn(rightCol, vw, vh, dir.y, inspectBarrel);

    for (const it of [...leftCol, ...rightCol]) {
      const { dot, poly, rect, text, halo } = nodes.get(it.g)!;
      it.g.classList.toggle('selected', it.isSel);
      const rx = it.isRight ? vw - it.tw - 12 : 12;
      const edgeX = it.isRight ? rx : rx + it.tw;

      if (dot) {
        dot.setAttribute('cx', it.sx.toFixed(1));
        dot.setAttribute('cy', it.sy.toFixed(1));
        dot.setAttribute('r', it.isSel ? '3' : '2.2');
      }
      if (poly) {
        const dx = edgeX - it.sx;
        const rise = Math.abs(it.ly - it.sy);
        const run = it.id === 'mode-dial' && it.isRight && dir.y > 0.45 ? rise * 0.24 : rise;
        const midX = it.sx + Math.sign(dx) * Math.min(Math.abs(dx) * 0.7, Math.max(18, run));
        const elbow = Math.min(5, Math.abs(dx) * 0.14);
        line.set(midX - it.sx, it.ly - it.sy).normalize();
        const path = `M ${it.sx} ${it.sy} L ${midX - line.x * elbow} ${it.ly - line.y * elbow} Q ${midX} ${it.ly} ${midX + Math.sign(dx) * elbow} ${it.ly} H ${edgeX}`;
        poly.setAttribute('d', path);
        if (props.renderStyle === 'studio') halo?.setAttribute('d', path);
        poly.setAttribute('stroke-width', it.isSel ? '1.65' : '0.75');
      }
      if (text && rect) {
        if (text.textContent !== it.label) text.textContent = it.label;
        rect.setAttribute('x', rx.toFixed(1));
        rect.setAttribute('y', (it.ly - 11).toFixed(1));
        rect.setAttribute('width', it.tw.toFixed(1));
        text.setAttribute('x', (rx + it.tw / 2).toFixed(1));
        text.setAttribute('y', (it.ly + 3.5).toFixed(1));
      }
    }
  };
}
