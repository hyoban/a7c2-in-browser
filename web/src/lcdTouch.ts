import { SONY_KEY as K } from './constants/sonyKeys.ts';

// The firmware exports pixels and key input, but no widget tree. Find a solid
// orange selection band, ignoring isolated orange icons and setting values.
function selection(data: Uint8ClampedArray) {
  let top = 0,
    left = 640,
    right = 0;
  for (let y = 0; y <= 480; y++) {
    let start = 640,
      end = 0,
      count = 0;
    for (let x = 0; x < 640; x += 2) {
      const i = (y * 640 + x) * 4;
      if (data[i] > 130 && data[i + 1] < data[i] * 0.65 && data[i + 2] < 48) {
        start = Math.min(start, x);
        end = x;
        count++;
      }
    }
    if (count >= 20 && count * 4 >= end - start) {
      left = Math.min(left, start);
      right = Math.max(right, end);
      continue;
    }
    if (y - top >= 36) return { left, right, top, bottom: y };
    top = y + 1;
    left = 640;
    right = 0;
  }
}

// The factory page can paint the highlight before the last language.
// Look for light text inside every row, excluding borders and the scrollbar.
export function languageSelection(data: Uint8ClampedArray) {
  const box = selection(data);
  if (box?.left !== 80 || box.right !== 558) return;
  for (let top = 65; top <= 345; top += 70) {
    let ink = 0;
    for (let y = top + 6; y < top + 50 && ink < 20; y += 2) {
      for (let x = 200; x < 440; x += 2) {
        if (data[(640 * y + x) * 4 + 1] > 180) ink++;
      }
    }
    if (ink < 20) return;
  }
  return box.top;
}

// The Fn overlay uses a 6 × 2 grid over a transparent live image. Count
// orange pixels inside each tile to ignore the orange title and white icons.
export function fnTouchKey(data: Uint8ClampedArray, x: number, y: number) {
  if (y >= 426) {
    if (x >= 550) return K.MENU;
    if (x >= 460 && x < 536) return K.C2;
    return;
  }
  if (y < 306 || x < 0 || x >= 640) return;
  const row = y < 366 ? 0 : 1;
  const col = Math.floor((x * 6) / 640);
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 6; c++) {
      let orange = 0;
      const start = Math.round((c * 640) / 6);
      for (let dy = 6; dy < 56; dy += 5) {
        for (let dx = 6; dx < 102; dx += 5) {
          const i = ((306 + 60 * r + dy) * 640 + start + dx) * 4;
          if (data[i] > 130 && data[i + 1] < data[i] * 0.65 && data[i + 2] < 48) orange++;
        }
      }
      if (orange < 80) continue;
      if (r !== row) return row > r ? K.DOWN : K.UP;
      if (c !== col) return col > c ? K.RIGHT : K.LEFT;
      return K.ENTER;
    }
  }
}

// Native Fn detail pages put the selected value in the middle of the
// left-hand strip. Adjacent values and scroll arrows move one step only.
export function fnDetailKey(data: Uint8ClampedArray, x: number, y: number) {
  if (y >= 426) {
    if (x >= 550) return K.ENTER;
    if (x >= 360 && x < 535) return K.MENU;
    if (x >= 270 && x < 350) return K.C2;
    return;
  }
  // The Spot size strip scrolls under a fixed orange selection at x=380.
  // Only react to a visible choice or arrow, once per tap.
  if (y >= 336 && y < 379 && x >= 120 && x < 630) {
    const center = (351 * 640 + 365) * 4;
    if (!(data[center] > 140 && data[center + 1] < data[center] * 0.65)) return;
    const offset = Math.round((x - 380) / 88);
    if (!offset) return;
    if (x >= 170 && x < 585) {
      const i = center + offset * 88 * 4;
      if (!(data[i] > 155 && data[i + 1] > 155)) return;
    }
    return { once: offset < 0 ? K.LEFT : K.RIGHT };
  }
  if (x < 0 || x >= 112) return;
  if (y < 182) return { once: K.UP };
  if (y >= 246) return { once: K.DOWN };
  return K.ENTER;
}

// Movie Fn uses a horizontal audio level control instead of a list.
export function audioLevelKey(data: Uint8ClampedArray, x: number, y: number) {
  if (y >= 426) return x >= 155 && x < 350 ? K.C2 : fnDetailKey(data, x, y);
  if (y < 312 || y > 380) return;
  if (x >= 70 && x <= 165) return { once: K.LEFT };
  if (x >= 475 && x <= 570) return { once: K.RIGHT };
}

// Emit only one direction per frame. Confirm only once the touched cell is
// actually selected, even when firmware skips disabled items.
export function touchKey(data: Uint8ClampedArray, x: number, y: number) {
  const box = selection(data);
  // The world map and the date editor have separate arrows and an OK footer.
  const date = box?.top === 253 && box.bottom === 311;
  if (!box || date) {
    if (y >= 425) {
      if (x >= 550) return K.ENTER;
      if (x >= 360) return K.MENU;
      if (x >= 156) return { once: date ? K.C2 : K.UP };
    }
    if (!box) {
      if (y >= 213 && y <= 267 && (x < 80 || x > 560)) return { once: x < 80 ? K.LEFT : K.RIGHT };
      return;
    }
    if (x >= box.left && x <= box.right) {
      if (y >= 183 && y <= 237) return { once: K.UP };
      if (y >= 325 && y <= 379) return { once: K.DOWN };
    }
    if (y >= box.top && y < box.bottom && x >= 16 && x <= 625) {
      if (x < box.left) return K.LEFT;
      if (x > box.right) return K.RIGHT;
    }
    return;
  }
  const { left, right, top, bottom } = box;
  const language = left === 80 && right === 558;
  if (left === 36 && top === 338 && y >= 425 && x >= 105 && x <= 535) return K.C2;
  const grid = bottom - top > 70 && right - left < 130;
  const list = bottom - top === 53 && (right === 634 || right === 364 || right === 312);
  if (y >= 425 && bottom <= 425) {
    if (x >= 550) return language ? K.C2 : K.MENU;
    if (x >= 460 && x < 536) return K.C2;
    return;
  }
  if (y < 43 && (grid || list)) return;
  if (x < left || x > right) {
    if (grid && x >= 138 && x <= 635) return x < left ? K.LEFT : K.RIGHT;
    if (list && x > right) return K.RIGHT;
    return;
  }
  if (y >= top && y < bottom) return K.ENTER;
  const pitch = grid ? 77 : list ? 53 : language ? 70 : 66;
  const offset = Math.round((y - (top + bottom) / 2) / pitch);
  if (!offset || Math.abs(y - (top + bottom) / 2 - pitch * offset) > pitch / 2 - 2) return;
  // Dialog options and setup lists have outlined edges. Don't navigate when
  // the user taps instructions, the title or an empty part of the LCD.
  if (!list && !grid) {
    if (left === 200 && (y < 271 || y > 398)) return;
    const row = Math.round((top + bottom) / 2 + pitch * offset);
    let border = false;
    for (let col = left - 3; col <= left + 3; col++) {
      const i = (row * 640 + col) * 4;
      if (data[i] >= 50 && data[i] < 180 && data[i] === data[i + 1]) border = true;
    }
    if (!border) return;
  }
  return offset < 0 ? K.UP : K.DOWN;
}

// 2.01 native Fn adjustment pages. Keep reset and +/- single-shot even
// when a value change redraws the same page.
export function whiteBalanceKey(data: Uint8ClampedArray, x: number, y: number) {
  if (x >= 128 && x < 182 && y >= 178 && y < 248) return { once: K.RIGHT };
  return fnDetailKey(data, x, y);
}

export function creativeLookKey(data: Uint8ClampedArray, x: number, y: number) {
  if (x >= 134 && x < 620 && y >= 348 && y < 406) return { once: K.RIGHT };
  return fnDetailKey(data, x, y);
}

function adjustmentFooter(x: number) {
  if (x >= 550) return K.ENTER;
  if (x >= 360 && x < 535) return K.MENU;
  if (x >= 150 && x < 350) return { once: K.C2 };
}

export function whiteBalanceShiftKey(_data: Uint8ClampedArray, x: number, y: number) {
  if (y >= 426) return adjustmentFooter(x);
  if (x >= 450 && x < 506) {
    if (y >= 116 && y < 175) return { once: K.UP };
    if (y >= 352 && y < 412) return { once: K.DOWN };
  }
  if (y >= 233 && y < 292) {
    if (x >= 338 && x < 398) return { once: K.LEFT };
    if (x >= 556 && x < 616) return { once: K.RIGHT };
  }
}

export function creativeAdjustKey(data: Uint8ClampedArray, x: number, y: number) {
  if (y >= 426) return adjustmentFooter(x);
  if (x >= 18 && x < 84 && y >= 178 && y < 248) return K.MENU;
  if (x >= 556 && x < 627) {
    if (y >= 15 && y < 72) return { once: K.UP };
    if (y >= 275 && y < 332) return { once: K.DOWN };
  }
  if (x < 92 || x >= 628 || y < 348 || y >= 406) return;
  // Eight parameters. Moving the highlight selects a parameter without
  // committing it or leaving the adjustment page.
  const target = Math.floor((x - 92) / 67);
  for (let current = 0; current < 8; current++) {
    // Use the padding above and below each icon. The glyph itself
    // interrupts the orange band in the middle.
    let orange = 0;
    for (const line of [356, 397]) {
      for (let dx = 9; dx < 58; dx += 2) {
        const i = (line * 640 + 92 + current * 67 + dx) * 4;
        if (data[i] > 130 && data[i + 1] < data[i] * 0.65 && data[i + 2] < 48) orange++;
      }
    }
    if (orange < 30) continue;
    if (current === target) return;
    return current < target ? K.RIGHT : K.LEFT;
  }
}

export function guideKey(_data: Uint8ClampedArray, x: number, y: number) {
  if (x >= 550 && y >= 426) return K.ENTER;
}

// Disabled items have no icon. On the grid the entire selected tile is
// orange, while in a value list the selected icon slot is transparent.
export function blankFnSelection(data: Uint8ClampedArray, grid: boolean) {
  const blank = (left: number, top: number) => {
    for (let y = top + 6; y < top + 54; y++) {
      for (let x = left + 10; x < left + 96; x++) {
        const i = (y * 640 + x) * 4;
        if (grid ? data[i] !== 170 || data[i + 1] !== 51 || data[i + 2] !== 0 : data[i + 3] !== 0)
          return false;
      }
    }
    return true;
  };
  if (!grid) return blank(0, 184);
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 6; col++) {
      if (blank(Math.round((col * 640) / 6), 306 + row * 60)) return true;
    }
  }
  return false;
}
