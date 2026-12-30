// ILCE-7CM2 2.01. Switch positions and encoder values are not key presses.
export const MODE_VALUES = { AUTO: 1, P: 3, A: 5, S: 4, M: 6, '1': 7, '2': 19, '3': 20 } as const;
const ENCODERS = {
  front: [0x1000001c, 22],
  rear: [0x10000016, 30],
  top: [0x10000013, 1024],
  wheel: [0x1000001d, 24],
} as const;
export type Encoder = keyof typeof ENCODERS;

export function inputLine(seq: number, code: number, value?: number) {
  if (!Number.isInteger(code) || code < 0 || code > 0xffffffff) throw new RangeError('Invalid camera key');
  if (value !== undefined && value !== (value | 0))
    throw new RangeError('Invalid camera switch or dial value');
  return [seq, code.toString(16), value === undefined ? '2' : '3 ' + value].join(' ');
}

export function encoderEvents(name: Encoder, steps: number) {
  const [code, unit] = ENCODERS[name];
  return Array.from({ length: Math.min(64, Math.abs(Math.trunc(steps))) }, () => ({
    code,
    value: Math.sign(steps) * unit,
  }));
}

// Observed ILCE-7CM2 2.01 UI events after appFw converts physical keys.
export const UI_EVENT = {
  DRIVE: 0x2240002,
  MODE: 0x2240003,
  ENTER: 0x201000c,
  HALF: 0x2060000,
  RELEASE: 0x2060001,
  FULL: 0x2070000,
  REC: 0x2150012,
  AF_ON: 0x215001a,
  AF_OFF: 0x215001b,
} as const;

// S1 and AF-ON request autofocus independently. Lens Focus Hold only
// freezes the current result, even when both body controls are released.
export class FocusInputs {
  private half = false;
  private afOn = false;
  private locked = false;
  private frozen = false;

  setLocked(held: boolean) {
    if (held !== this.locked) this.frozen = held && this.requested;
    this.locked = held;
  }

  get showBox() {
    return this.frozen || this.tracking;
  }

  get requested() {
    return this.half || this.afOn;
  }
  get tracking() {
    return this.requested && !this.locked;
  }

  update(event: number) {
    const previous = this.requested;
    if (event === UI_EVENT.HALF) this.half = true;
    if (event === UI_EVENT.RELEASE) this.half = false;
    if (event === UI_EVENT.AF_ON) this.afOn = true;
    if (event === UI_EVENT.AF_OFF) this.afOn = false;
    return !previous && this.tracking;
  }

  reset() {
    this.half = this.afOn = this.frozen = false;
  }
}

export function dialEvent(event: number) {
  const index = event - 0x2050000;
  if (!Number.isInteger(index) || index < 0 || index > 7) return;
  return { encoder: (['front', 'rear', 'wheel', 'top'] as const)[index >> 1], steps: index % 2 ? -1 : 1 };
}

export function dispatchedInput(line: string) {
  const fields = line.trim().split(/\s+/).map(Number);
  if ((fields.length !== 5 && fields.length !== 6) || !fields.every(Number.isSafeInteger)) return;
  const [seq, event, before, after, result] = fields;
  if (seq <= 0 || event <= 0) return;
  if (fields.length === 5) return { seq, event, before, after, result };
  const inhibit = fields[5];
  if (inhibit < 0 || inhibit > 0xffffffff) return;
  return { seq, event, before, after, result, inhibit };
}

export interface Hardware {
  battery: boolean;
  charge: number;
  usb: boolean;
  card: boolean;
  drive: number;
  lens: string;
  mounted: boolean;
  capped: boolean;
  focalMm: number;
  manualFocus: boolean;
  focusHeld: boolean;
  focusPosition: number;
  afX: number;
  afY: number;
  evf: boolean;
  open: number;
  swivel: number;
  microphone: boolean;
  hdmi: boolean;
  headphones: boolean;
}

export function hardwareLine(h: Hardware) {
  const flags = [
    h.battery,
    h.usb,
    h.card,
    h.mounted,
    h.capped,
    h.manualFocus,
    h.focusHeld,
    h.evf,
    h.microphone,
    h.hdmi,
    h.headphones,
  ].reduce((v, on, i) => (on ? v | (1 << i) : v), 0);
  return (
    [flags, h.charge, h.drive, h.focalMm * 10, h.focusPosition, h.afX * 1000, h.afY * 1000, h.open, h.swivel]
      .map(Math.round)
      .join(' ') +
    ' ' +
    h.lens
  );
}

// 2.01 InfraInputEvent 0x270 uses panel pixels regardless of CSS size.
// Low two keybus bits carry phase. The guest unpacks it before dispatch.
export function panelContact(nx: number, ny: number, phase: 0 | 1 | 2) {
  if (![nx, ny].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) return;
  const x = Math.min(639, Math.floor(nx * 640));
  const y = Math.min(479, Math.floor(ny * 480));
  return (((x << 16) | y) << 2) | phase;
}
