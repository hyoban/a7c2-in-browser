import { SONY_KEY } from '@hyoban/a7c2-model';

export { SONY_KEY };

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
