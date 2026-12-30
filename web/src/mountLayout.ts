// Approximate front-view angles in degrees, counter-clockwise from +X.
export const MOUNT_LANDS = [
  [15, 60],
  [122, 182],
  [243, 300],
] as const;
export const MOUNT_CONTACTS = Array.from({ length: 10 }, (_, i) => {
  const angle = (i - 4.5) * 0.127;
  return { x: Math.sin(angle) * 2.047, y: -Math.cos(angle) * 2.047 };
});
export const unlockAngle = -Math.PI / 5;
