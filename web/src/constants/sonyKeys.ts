/** Verified Sony α7C II (ILCE-7CM2) raw key codes accepted by appFw+0x17988b4 / 0x5503e0 */
export const SONY_KEY = {
  TOUCH: 0x270,
  UP: 0x3,
  DISP: 0x3,
  DOWN: 0x30,
  LEFT: 0x15,
  RIGHT: 0x1af,
  ENTER: 0x1ac,
  MENU: 0x1ab,
  FN: 0x7095,
  PLAY: 0x1f7,
  C2: 0x1f8,
  SHUTTER_HALF: 0x1f1,
  SHUTTER: 0xa7,
  REC: 0x1f0,
  AF_ON: 0x0f000004,
  C1: 0x66,
  MODE: 0x7025,
  DRIVE: 0x71c9,
} as const;

export const KEYBOARD_TO_SONY: Record<string, [number, string]> = {
  Delete: [SONY_KEY.C2, 'C2'],
  Backspace: [SONY_KEY.C2, 'C2'],
  Enter: [SONY_KEY.ENTER, 'ENTER'],
  ArrowUp: [SONY_KEY.UP, 'UP'],
  ArrowDown: [SONY_KEY.DOWN, 'DOWN'],
  ArrowLeft: [SONY_KEY.LEFT, 'LEFT'],
  ArrowRight: [SONY_KEY.RIGHT, 'RIGHT'],
  m: [SONY_KEY.MENU, 'MENU'],
  M: [SONY_KEY.MENU, 'MENU'],
  Escape: [SONY_KEY.MENU, 'MENU'],
};
