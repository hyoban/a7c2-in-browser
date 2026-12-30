export interface LcdPose {
  open: number;
  swivel: number;
}
export const LCD_PRESETS = {
  closed: { open: 0, swivel: 0 },
  side: { open: 176, swivel: 180 },
  selfie: { open: 176, swivel: 0 },
} satisfies Record<string, LcdPose>;

// One unit is 10 mm. Keep the camera target aligned with the moving bezel.
export const LCD_HINGE = { x: 5.91, y: -0.87, z: -2.14, shaft: 0.505, width: 7.45, inset: 0.06 };

// Horizontal travel swings the door out. A vertical drag turns the
// cross shaft only after the barrel has cleared the rear casting.
export function dragMonitor(start: LcdPose, axis: 'x' | 'y', travel: number): LcdPose {
  if (axis === 'y')
    return {
      open: Math.max(90, start.open),
      swivel: Math.max(-90, Math.min(180, Math.round(start.swivel + travel))),
    };
  const open = Math.max(0, Math.min(176, Math.round(start.open - travel)));
  return { open, swivel: open < 90 ? 0 : start.swivel };
}
