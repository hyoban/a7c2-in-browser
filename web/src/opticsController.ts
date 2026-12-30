import { EXPOSURE_MODES, DEFAULT_LENS, LENS_SPECS, type LensId } from '@hyoban/a7c2-model';
import { batch, createEffect, createMemo, createSignal, on } from 'solid-js';
import type { Encoder } from './cameraInput';
import type { CameraSettings } from './cameraSettings';
import type { SonyA7C2Firmware, FirmwareStatus } from './firmware';
import type { ViewfinderEngine } from './viewfinder';
import {
  apertureAt,
  apertureIndex,
  turnApertureRing,
  ISO_STOPS,
  meteredExposure,
  shiftProgram,
  DEFAULT_SHUTTER,
  SHUTTER_STOPS,
  type LensControls,
  type OpticalState,
} from './cameraTelemetry';
import { tr } from './i18n';

export function createOpticsController(
  firmware: SonyA7C2Firmware,
  fwStatus: FirmwareStatus,
  viewfinder: ViewfinderEngine,
  inform: (text: string) => void,
) {
  const [mount, setMount] = createSignal<'lens' | 'cap' | 'empty'>('lens');
  const lensAttached = createMemo(() => mount() === 'lens');
  const capped = createMemo(() => mount() === 'cap');
  const [lensHold, setLensHold] = createSignal(false);
  const [meterGain, setMeterGain] = createSignal(1);
  const [firmwareMF, setFirmwareMF] = createSignal(false);
  const [dmf, setDmf] = createSignal(false);
  let halfDown = false;
  // Mount position is the single source for both the mesh and guest telemetry.
  type LensSettings = Omit<OpticalState, 'lensMounted'>;
  const [controls, setOptics] = createSignal<LensSettings>({
    lensId: DEFAULT_LENS.id,
    focalMm: DEFAULT_LENS.focalMinMm,
    manualFocus: false,
    focusPosition: 50,
    mode: 'A',
    apertureX100: DEFAULT_LENS.apertureMinX100,
    shutterIdx: DEFAULT_SHUTTER,
    isoIdx: 0,
    evComp: 0,
    afX: 0.5,
    afY: 0.5,
    rollDeg: 0,
    pitchDeg: 0,
    showLevel: false,
  });

  const requested = createMemo(() => ({ ...controls(), lensMounted: lensAttached() }));
  const [ringStops, setRingStops] = createSignal<Partial<Record<LensId, number | null>>>({});
  const ringAperture = createMemo(() => ringStops()[controls().lensId] ?? null);
  const exposure = createMemo(() => {
    const body = requested();
    const ring = ringAperture();
    const manual = body.lensMounted && ring !== null && !['AUTO', 'P', 'S'].includes(body.mode);
    return meteredExposure(manual ? { ...body, apertureX100: ring } : body, meterGain());
  });
  const optics = createMemo(() => ({
    ...requested(),
    apertureX100: exposure().apertureX100,
    shutterIdx: exposure().shutterIdx,
    manualFocus: requested().manualFocus || firmwareMF() || dmf(),
  }));

  let previous: CameraSettings | undefined;
  const syncSettings = (next: CameraSettings) => {
    if (next.focus !== 4) setDmf(false);
    setFirmwareMF(next.focus === 6);
    if (previous?.evComp !== next.evComp) updateOptics({ evComp: next.evComp });
    if (next.iso !== undefined && previous?.iso !== next.iso) {
      updateOptics({ isoIdx: Math.min(ISO_STOPS.length - 1, Math.max(0, next.iso - 1)) });
    }
    previous = next;
  };

  const setHalfDown = (down: boolean) => {
    halfDown = down;
    if (!down) setDmf(false);
  };

  // Only publish telemetry when the corresponding camera values change.
  createEffect(
    on([() => fwStatus.phase, createMemo(() => controls().lensId), lensAttached], () => {
      if (fwStatus.phase !== 'booting' && fwStatus.phase !== 'ready') return;
      const spec = LENS_SPECS[optics().lensId];
      firmware.pushLensTelemetry(
        optics().lensMounted,
        spec.focalMinMm,
        spec.focalMaxMm,
        spec.apertureMinX100,
        spec.apertureMaxX100,
        optics().apertureX100,
        spec.name,
      );
    }),
  );
  createEffect(
    on(
      [
        () => fwStatus.phase,
        createMemo(() => optics().apertureX100),
        createMemo(() => optics().shutterIdx),
        createMemo(() => optics().isoIdx),
        createMemo(() => exposure().iso),
      ],
      () => {
        if (fwStatus.phase !== 'booting' && fwStatus.phase !== 'ready') return;
        const sh = SHUTTER_STOPS[optics().shutterIdx];
        const iso = ISO_STOPS.find((stop) => !stop.auto && stop.value === exposure().iso) ?? ISO_STOPS[0];
        firmware.pushExposureTelemetry(
          optics().apertureX100,
          sh.num,
          sh.den,
          iso.cpByte,
          optics().isoIdx === 0,
        );
      },
    ),
  );

  const updateOptics = (change: Partial<LensSettings> | ((prev: OpticalState) => Partial<LensSettings>)) => {
    setOptics((prev) => {
      const patch = typeof change === 'function' ? change(requested()) : change;
      const next = { ...prev, ...patch };
      const spec = LENS_SPECS[next.lensId];
      next.apertureX100 = Math.max(spec.apertureMinX100, Math.min(spec.apertureMaxX100, next.apertureX100));
      next.focalMm = Math.max(spec.focalMinMm, Math.min(spec.focalMaxMm, next.focalMm));
      if ((Object.keys(patch) as (keyof LensSettings)[]).every((key) => next[key] === prev[key])) return prev;
      return next;
    });
  };

  const [click40, setClick40] = createSignal(true);
  const clickStops = createMemo(() => optics().lensId !== 'fe40g' || click40());
  const stepAperture = (delta: number) => {
    if (lensAttached() && ringAperture() !== null)
      return inform(
        tr(
          '请将镜头光圈环转到 A 档，再用机身调节',
          'Turn the lens aperture ring to A before using the camera dial',
        ),
      );
    updateOptics((prev) => ({ apertureX100: apertureAt(apertureIndex(prev.apertureX100) + delta) }));
  };

  const setRing = (value: number | null) => {
    const current = ringAperture();
    if (value === current) return;
    if (value === null || current === null) viewfinder.playDialClick(1, 'switch');
    else if (clickStops()) viewfinder.playDialClick(apertureIndex(value) - apertureIndex(current), 'ring');
    setRingStops((prev) => ({ ...prev, [controls().lensId]: value }));
    if (value === null)
      inform(tr('光圈环 A 档 · 机身控制光圈', 'Aperture ring at A · The camera sets the aperture'));
    else if (['AUTO', 'P', 'S'].includes(controls().mode))
      inform(
        tr(
          '当前模式自动选择光圈，请切到 A 或 M 使用镜头光圈值',
          'This mode sets the aperture automatically. Switch to A or M to use the ring value',
        ),
      );
  };

  const stepShutter = (delta: number) => {
    updateOptics((prev) => ({
      shutterIdx: Math.max(0, Math.min(SHUTTER_STOPS.length - 1, prev.shutterIdx + delta)),
    }));
  };

  const stepIso = (delta: number) => {
    updateOptics((prev) => ({ isoIdx: Math.max(0, Math.min(ISO_STOPS.length - 1, prev.isoIdx + delta)) }));
  };

  // Keep each lens's fitted accessories when it goes back into the bag.
  const [fitted, setFitted] = createSignal<Partial<Record<LensId, LensControls['accessories']>>>({});
  const selectedLens = createMemo(() => controls().lensId);
  const accessories = createMemo(
    () =>
      fitted()[selectedLens()] ?? {
        hood: !!LENS_SPECS[selectedLens()].suppliedHood,
        filter: false,
        reversed: false,
      },
  );
  const lensControls: LensControls = {
    get mfSwitch() {
      return requested().manualFocus;
    },
    get clickStops() {
      return clickStops();
    },
    toggleClick: () => {
      viewfinder.playDialClick();
      setClick40((prev) => !prev);
    },
    get ringAperture() {
      return ringAperture();
    },
    toggleAutoIris: () => setRing(ringAperture() === null ? optics().apertureX100 : null),
    turnRing: (delta) =>
      setRing(turnApertureRing(LENS_SPECS[selectedLens()], ringAperture(), delta, !clickStops())),
    holdFocus: (held) => {
      setLensHold(held);
      viewfinder.focusInputs.setLocked(held);
    },
    get accessories() {
      return accessories();
    },
    flipHood: () => {
      if (!LENS_SPECS[selectedLens()].suppliedHood) return;
      const current = accessories();
      viewfinder.playDialClick(1, 'switch');
      setFitted((prev) => ({
        ...prev,
        [selectedLens()]: { ...current, hood: true, reversed: !current.reversed },
      }));
    },
    toggleAccessory: (item) => {
      viewfinder.playDialClick(1, 'switch');
      const current = accessories();
      setFitted((prev) => ({
        ...prev,
        [selectedLens()]: {
          ...current,
          [item]: !current[item],
          reversed: item === 'hood' ? false : current.reversed,
        },
      }));
    },
    toggleFocus: () => {
      viewfinder.playDialClick();
      if (firmwareMF() && requested().manualFocus)
        inform(tr('镜头已切换到 AF，机身仍设为 MF', 'The lens is set to AF, but the body is still in MF'));
      updateOptics((prev) => ({ manualFocus: !prev.manualFocus }));
    },
    stepFocus: (steps) => {
      if (!optics().lensMounted) return;
      if (!optics().manualFocus) {
        if (previous?.focus !== 4 || !halfDown)
          return inform(
            tr('请切换至 MF，或在 DMF 下半按快门', 'Switch to MF, or half-press the shutter in DMF'),
          );
        setDmf(true);
      }
      updateOptics((prev) => ({
        focusPosition: Math.max(0, Math.min(100, prev.focusPosition + steps)),
      }));
    },
    stepZoom: (steps) => {
      updateOptics((prev) => ({ focalMm: prev.focalMm + steps }));
    },
  };

  const handleSelectLens = (lensId: LensId) => {
    viewfinder.playDialClick();
    const spec = LENS_SPECS[lensId];
    batch(() => {
      setMount('lens');
      updateOptics({
        lensId,
        manualFocus: false,
        focusPosition: 50,
        focalMm: spec.focalMinMm,
        apertureX100: spec.apertureMinX100,
      });
    });
  };

  const handleCycleMode = (delta: number) => {
    viewfinder.playDialClick(delta, 'switch');
    const modes = EXPOSURE_MODES;
    updateOptics((prev) => {
      const { shutterIdx, apertureX100 } = meteredExposure(prev, meterGain());
      return {
        shutterIdx,
        apertureX100,
        mode: modes[(modes.indexOf(prev.mode) + (delta % modes.length) + modes.length) % modes.length],
      };
    });
  };

  const applyDial = (encoder: Encoder, delta: number) => {
    // The guest consumes the physical dial. Only emulate the missing lens/CP
    // response during live view. Menu rotations must not change the sensor.
    // appFw applies the configured step size and limits, then updates BK4.
    // Applying the detent here too would count the same event twice.
    if (encoder === 'top') return;
    if (encoder === 'wheel') return stepIso(delta);
    if (optics().mode === 'AUTO') return;
    if (optics().mode === 'S') return stepShutter(delta);
    if (optics().mode === 'A') return stepAperture(delta);
    if (optics().mode === 'P') {
      updateOptics((prev) => shiftProgram(prev, delta));
      return;
    }
    if (encoder === 'front') stepAperture(delta);
    else stepShutter(delta);
  };

  return {
    mount,
    setMount,
    lensAttached,
    capped,
    optics,
    exposure,
    updateOptics,
    lensControls,
    lensHold,
    setHalfDown,
    setMeterGain,
    syncSettings,
    handleCycleMode,
    handleSelectLens,
    applyDial,
  };
}
