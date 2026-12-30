export interface CalloutPlacement {
  id: string;
  sx: number;
  sy: number;
  ly: number;
  isRight: boolean;
  isSel: boolean;
}

// Sort and position one column in place. Only the label moves, never its anchor.
export function layoutColumn(
  col: CalloutPlacement[],
  vw: number,
  vh: number,
  elevation: number,
  inspectBarrel: boolean,
) {
  // Fan out horizontal rows of buttons. Route the inner button below
  // its neighbour on the bottom row and above it on the top row.
  const rows = [...col].sort((a, b) => Math.abs(a.sx - vw / 2) - Math.abs(b.sx - vw / 2));
  for (let i = 0; i < rows.length; i++) {
    const item = rows[i];
    const sign = item.sy < vh / 2 ? -1 : 1;
    for (let j = i + 1; j < rows.length; j++) {
      const outer = rows[j];
      if (Math.abs(outer.sy - item.sy) > 13 || Math.abs(outer.sx - item.sx) > 120) continue;
      item.ly += sign * 34;
      outer.ly -= sign * 14;
    }
  }
  // The shutter and power collar sit between the mode dial and the
  // right margin. Route the dial leader above both controls.
  const mode = col.find((item) => item.id === 'mode-dial');
  const shutter = col.find((item) => item.id === 'shutter');
  if (mode && shutter && mode.isRight && mode.sx < shutter.sx && elevation > 0.45) {
    mode.ly = Math.max(28, Math.min(mode.sy - 72, shutter.ly - 42));
  }
  const drive = col.find((item) => item.id === 'drive-dial');
  if (drive?.isSel && drive.isRight) drive.ly = drive.sy + 22;
  // Keep leaders clear of the transfer pictogram and ISO legend.
  const fn = col.find((item) => item.id === 'rear-fn');
  if (fn && !fn.isRight) fn.ly = fn.sy + 15;
  const wheel = col.find((item) => item.id === 'control-wheel');
  if (wheel && Math.abs(wheel.ly - wheel.sy) < 60) {
    wheel.ly = wheel.sy + (wheel.isRight ? -76 : 76);
  }
  const eye = col.find((item) => item.id === 'diopter');
  if (eye?.isSel) eye.ly = Math.max(28, eye.sy - 118);
  if (vw < 520 && inspectBarrel) {
    // Leave the middle of narrow side views clear for the lens barrel.
    for (const item of col) {
      const above = item.id === 'focus' || item.id === 'aperture' || item.id === 'zoom';
      item.ly = vh * (above ? 0.21 : 0.79);
    }
  }
  col.sort((a, b) => a.ly - b.ly);
  const minGap = Math.min(30, Math.max(0, vh - 72) / Math.max(1, col.length - 1));
  // Spread dense clusters in both directions, keeping the leader ends
  // above a row of dials instead of pushing later labels across them.
  for (let i = col.length - 1; i >= 0; i--) {
    const limit = i === col.length - 1 ? vh - 44 : col[i + 1].ly - minGap;
    col[i].ly = Math.max(28, Math.min(col[i].ly, limit));
  }
  for (let i = 1; i < col.length; i++) {
    if (col[i].ly - col[i - 1].ly < minGap) {
      col[i].ly = col[i - 1].ly + minGap;
    }
  }
}
