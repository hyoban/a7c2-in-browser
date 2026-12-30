export type LensId = 'fe2070g' | 'fe40g' | 'fe2470gm2' | 'fe50gm';
export const EXPOSURE_MODES = ['AUTO', 'P', 'A', 'S', 'M', '1', '2', '3'] as const;
export type ExposureMode = (typeof EXPOSURE_MODES)[number];
export const MODE_LEGENDS = EXPOSURE_MODES;

export interface LensSpec {
  id: LensId;
  name: string;
  shortName: string;
  focalMinMm: number;
  focalMaxMm: number;
  apertureMinX100: number;
  apertureMaxX100: number;
  blades: number;
  filterMm: number;
  suppliedHood?: string;
  barrelLengthMm: number;
  barrelDiameterMm: number;
  accentColor: string;
}

export const LENS_SPECS: Record<LensId, LensSpec> = {
  fe2070g: {
    id: 'fe2070g',
    name: 'FE 20-70mm F4 G',
    shortName: '20-70mm F4 G',
    focalMinMm: 20,
    focalMaxMm: 70,
    apertureMinX100: 400,
    apertureMaxX100: 2200,
    blades: 9,
    filterMm: 72,
    suppliedHood: 'ALC-SH174',
    barrelLengthMm: 99,
    barrelDiameterMm: 78.7,
    accentColor: '#71717a',
  },
  fe40g: {
    id: 'fe40g',
    name: 'FE 40mm F2.5 G',
    shortName: '40mm F2.5 G',
    focalMinMm: 40,
    focalMaxMm: 40,
    apertureMinX100: 250,
    apertureMaxX100: 2200,
    blades: 7,
    filterMm: 49,
    barrelLengthMm: 45,
    barrelDiameterMm: 68,
    accentColor: '#71717a',
  },
  fe2470gm2: {
    id: 'fe2470gm2',
    name: 'FE 24-70mm F2.8 GM II',
    shortName: '24-70mm GM II',
    focalMinMm: 24,
    focalMaxMm: 70,
    apertureMinX100: 280,
    apertureMaxX100: 2200,
    blades: 11,
    filterMm: 82,
    barrelLengthMm: 119.9,
    barrelDiameterMm: 87.8,
    accentColor: '#d9531e',
  },
  fe50gm: {
    id: 'fe50gm',
    name: 'FE 50mm F1.4 GM',
    shortName: '50mm F1.4 GM',
    focalMinMm: 50,
    focalMaxMm: 50,
    apertureMinX100: 140,
    apertureMaxX100: 1600,
    blades: 11,
    filterMm: 67,
    barrelLengthMm: 96,
    barrelDiameterMm: 80.6,
    accentColor: '#d9531e',
  },
};

export const DEFAULT_LENS = LENS_SPECS.fe2070g;

const APERTURE_STOPS_X100 = [
  140, 160, 180, 200, 220, 250, 280, 320, 350, 400, 450, 500, 560, 630, 710, 800, 900, 1000, 1100, 1300, 1400,
  1600, 1800, 2000, 2200,
] as const;

// Interpolate in stops so a free-running aperture ring can sit between
// engraved values without sending an invalid dial index to the body.
export function apertureIndex(value: number) {
  const stops = APERTURE_STOPS_X100;
  const next = stops.findIndex((stop) => stop >= value);
  if (next < 0) return stops.length - 1;
  if (next === 0 || stops[next] === value) return next;
  const lower = stops[next - 1];
  return next - 1 + Math.log(value / lower) / Math.log(stops[next] / lower);
}

export function apertureAt(index: number) {
  const stops = APERTURE_STOPS_X100;
  const position = Math.max(0, Math.min(stops.length - 1, index));
  const i = Math.floor(position);
  if (position === i) return stops[i];
  return Math.round(stops[i] * (stops[i + 1] / stops[i]) ** (position - i));
}

// A sits past the highest engraved f-number. A de-clicked ring still
// has a discrete handoff to the body at the end of the manual range.
export function turnApertureRing(lens: LensSpec, value: number | null, delta: number, smooth: boolean) {
  if (!delta) return value;
  const end = apertureIndex(lens.apertureMaxX100);
  const current = value === null ? end + 1 : apertureIndex(value);
  const origin = smooth ? current : delta > 0 ? Math.floor(current) : Math.ceil(current);
  const next = origin + delta;
  if (next > end && delta > 0) return null;
  return Math.max(lens.apertureMinX100, apertureAt(Math.min(end, next)));
}

interface ShutterStop {
  num: number;
  den: number;
  label: string;
  ev: number;
}

export const SHUTTER_STOPS: ShutterStop[] = [
  ...[
    4000, 3200, 2500, 2000, 1600, 1250, 1000, 800, 640, 500, 400, 320, 250, 200, 160, 125, 100, 80, 60, 50,
    40, 30, 25, 20, 15, 13, 10, 8, 6, 5, 4, 3,
  ].map((den, index) => ({ num: 1, den, label: '1/' + den, ev: 12 - index / 3 })),
  ...[0.4, 0.5, 0.6, 0.8, 1, 1.3, 1.6, 2, 2.5, 3.2, 4, 5, 6, 8, 10, 13, 15, 20, 25, 30].map(
    (time, index) => ({ num: Math.round(time * 10), den: 10, label: time + '"', ev: (4 - index) / 3 }),
  ),
];

export const DEFAULT_SHUTTER = SHUTTER_STOPS.findIndex((stop) => stop.den === 125);

export function shiftProgram(state: OpticalState, steps: number) {
  const spec = LENS_SPECS[state.lensId];
  const index = apertureIndex(state.apertureX100);
  const delta = Math.max(
    -state.shutterIdx,
    apertureIndex(spec.apertureMinX100) - index,
    Math.min(steps, SHUTTER_STOPS.length - 1 - state.shutterIdx, apertureIndex(spec.apertureMaxX100) - index),
  );
  return { apertureX100: apertureAt(index + delta), shutterIdx: state.shutterIdx + Math.trunc(delta) };
}

interface IsoStop {
  value: number;
  cpByte: number;
  auto: boolean;
  label: string;
}

export const ISO_STOPS: IsoStop[] = [
  { value: 400, cpByte: 0x0b, auto: true, label: 'ISO AUTO' },
  ...[
    50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000,
    5000, 6400, 8000, 10000, 12800, 16000, 20000, 25600, 32000, 40000, 51200, 64000, 80000, 102400, 128000,
    160000, 204800,
  ].map((value, index) => ({ value, cpByte: 8 + index, auto: false, label: 'ISO ' + value })),
];

export interface OpticalState {
  lensId: LensId;
  lensMounted: boolean;
  focalMm: number;
  manualFocus: boolean;
  focusPosition: number;
  mode: ExposureMode;
  apertureX100: number;
  shutterIdx: number;
  isoIdx: number;
  evComp: number;
  afX: number;
  afY: number;
  rollDeg: number;
  pitchDeg: number;
  showLevel: boolean;
}

export function formatAperture(apX100: number): string {
  const v = apX100 / 100;
  return v >= 10 ? `F${Math.round(v)}` : `F${v.toFixed(1)}`;
}

// Match the studio's reference level at f/4, 1/125 and ISO 400. Solve
// only the free controls, respecting the current lens and discrete stops.
export function meteredExposure(state: OpticalState, gain = 1) {
  const lens = LENS_SPECS[state.lensId];
  const requested = 2 ** state.evComp * Math.max(0.5, Math.min(2, gain));
  let apertureX100 = state.apertureX100;
  let shutterIdx = state.shutterIdx;
  const seconds = (idx: number) => SHUTTER_STOPS[idx].num / SHUTTER_STOPS[idx].den;
  const closest = (values: number[], target: number) =>
    values.reduce(
      (best, n, i) =>
        Math.abs(Math.log2(n / target)) < Math.abs(Math.log2(values[best] / target)) ? i : best,
      0,
    );
  const auto = !state.isoIdx;
  let iso = ISO_STOPS[state.isoIdx].value;
  if (state.mode === 'A' || state.mode === 'AUTO' || state.mode === 'P') {
    const time = (requested * (apertureX100 / 400) ** 2 * 400) / iso / 125;
    const limit = 1 / Math.max(30, state.focalMm);
    shutterIdx = closest(
      SHUTTER_STOPS.map((_, i) => seconds(i)),
      auto ? Math.min(time, limit) : time,
    );
  } else if (state.mode === 'S') {
    const stops = APERTURE_STOPS_X100.filter((n) => n >= lens.apertureMinX100 && n <= lens.apertureMaxX100);
    apertureX100 =
      stops[closest(stops, 400 * Math.sqrt((seconds(shutterIdx) * 125 * iso) / 400 / requested))];
  }
  const light = seconds(shutterIdx) * 125 * (400 / apertureX100) ** 2;
  if (auto) {
    const stops = ISO_STOPS.slice(1).filter((stop) => stop.value >= 100 && stop.value <= 51200);
    iso =
      stops[
        closest(
          stops.map((stop) => stop.value),
          (400 * requested) / light,
        )
      ].value;
  }
  const actual = (light * iso) / 400;
  return { apertureX100, shutterIdx, iso, brightness: Math.max(0.08, Math.min(4, actual ** 0.45)) };
}

type LensAccessory = 'hood' | 'filter';
export interface LensControls {
  mfSwitch: boolean;
  clickStops: boolean;
  toggleClick: () => void;
  // null is the physical A detent, independent of the current iris opening.
  ringAperture: number | null;
  toggleAutoIris: () => void;
  turnRing: (delta: number) => void;
  accessories: Record<LensAccessory, boolean> & { reversed: boolean };
  flipHood: () => void;
  toggleAccessory: (item: LensAccessory) => void;
  holdFocus: (held: boolean) => void;
  toggleFocus: () => void;
  stepFocus: (steps: number) => void;
  stepZoom: (steps: number) => void;
}

export function exposureTiming(index: number) {
  const { num, den } = SHUTTER_STOPS[index] ?? SHUTTER_STOPS[DEFAULT_SHUTTER];
  const duration = (1000 * num) / den;
  return { duration, samples: Math.min(12, Math.max(1, Math.ceil(duration / 65))) };
}
