import { createSignal } from 'solid-js';

export const DRIVE_POSITIONS = [['照片', 'Photo'], ['视频', 'Movie'], 'S&Q'] as const;

// These two mechanical controls are independent of the exposure telemetry.
// The eye correction scale is relative to the centre of the demo target.
export function createBodyControls(click: () => void) {
  const [drive, setDrive] = createSignal(0);
  const [proximity, setProximity] = createSignal(false);
  const [eye, setEye] = createSignal(0);
  const changeDrive = (steps?: number) => {
    const next =
      steps === undefined
        ? (drive() + 1) % DRIVE_POSITIONS.length
        : Math.max(0, Math.min(DRIVE_POSITIONS.length - 1, drive() + steps));
    if (next === drive()) return;
    click();
    setDrive(next);
  };
  const changeEye = (steps?: number) => {
    const next =
      steps === undefined ? (eye() === 8 ? -8 : eye() + 1) : Math.max(-8, Math.min(8, eye() + steps));
    if (next === eye()) return;
    click();
    setEye(next);
  };
  const toggleFinder = () => {
    click();
    setProximity((value) => !value);
  };
  return {
    get drive() {
      return drive();
    },
    get eye() {
      return eye();
    },
    get proximity() {
      return proximity();
    },
    changeDrive,
    changeEye,
    toggleFinder,
  };
}

export type BodyControls = ReturnType<typeof createBodyControls>;
