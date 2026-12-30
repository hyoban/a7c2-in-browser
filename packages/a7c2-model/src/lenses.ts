export type LensId = 'fe2070g' | 'fe40g' | 'fe2470gm2' | 'fe50gm';
export const EXPOSURE_MODES = ['AUTO', 'P', 'A', 'S', 'M', '1', '2', '3'] as const;
export type ExposureMode = (typeof EXPOSURE_MODES)[number];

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
