import {
  Show,
  batch,
  createSignal,
  createMemo,
  createEffect,
  onMount,
  onCleanup,
  on,
  untrack,
} from 'solid-js';
import { createStore } from 'solid-js/store';
import { jpegRating } from './jpegRating';
import { PlaybackZoom } from './playbackZoom';
import { histogramPlane } from './histogram';
import { UI_EVENT, MODE_VALUES, type Encoder } from './cameraInput';
import { capturePlan, defaultSettings, type CameraSettings } from './cameraSettings';
import { recordSensor } from './recording';
import type { SensorMotion } from './a7c2Model';
import { createBodyControls, LCD_PRESETS, type LcdPose } from './cameraControls';
import { changeBay, type BayState, type Bay } from './compartments';
import { CAMERA_PARTS, type PartCategory, type ViewId } from './cameraParts';
import { A7C2ThreeViewport, type StageInsets } from './A7C2ThreeViewport';
import { LENS_SPECS, type LensId } from './cameraTelemetry';
import { locale, say, toggleLocale, tr, type Copy } from './i18n';
import { createOpticsController } from './opticsController';
import { CameraTools, MediaDownload } from './components/CameraTools';
import { ExternalDevices } from './components/ExternalDevices';
import { ChevronIcon, CloseIcon } from './components/Icons';
import { PartsPanel } from './components/PartsPanel';
import { KEYBOARD_TO_SONY, SONY_KEY } from './constants/sonyKeys';
import { SonyA7C2Firmware, type FirmwareStatus } from './firmware';
import { isLensDetail, readScene, writeScene, type SceneState } from './sceneLink';
import { loadPhotos, loadPending, stageCapture, savePhotos } from './nvram';
import { ViewfinderEngine, type CapturedPhoto } from './viewfinder';

const CATEGORIES: Array<[PartCategory, Copy]> = [
  ['Front', ['正面', 'Front']],
  ['Top', ['顶部', 'Top']],
  ['Rear', ['背面', 'Rear']],
  ['Sides & Bottom', ['侧面与底部', 'Sides & bottom']],
  ['Lenses', ['镜头', 'Lenses']],
  ['Accessories', ['配件', 'Accessories']],
];

const groupedParts = CATEGORIES.map(([cat, label]) => ({
  label,
  items: CAMERA_PARTS.filter((p) => p.category === cat),
}));

const VIEW_TABS: Array<{ id: ViewId; label: Copy }> = [
  { id: 'front', label: ['正面', 'Front'] },
  { id: 'rear', label: ['背面', 'Rear'] },
  { id: 'top', label: ['顶部', 'Top'] },
  { id: 'side', label: ['侧面', 'Side'] },
  { id: 'bottom', label: ['底部', 'Bottom'] },
];

export function App() {
  const firmware = new SonyA7C2Firmware();
  let disposed = false;
  const viewfinder = new ViewfinderEngine();
  const comp = document.createElement('canvas');
  comp.width = 640;
  comp.height = 480;
  let refreshLcd: (() => void) | undefined;
  let blit: () => void = () => {};
  let playbackImage: HTMLImageElement | HTMLVideoElement | null = null;
  let magnifier = new PlaybackZoom();
  // Only direct gallery previews (including non-JPEG media) follow gallery order.
  const [galleryPreview, setGalleryPreview] = createSignal(false);
  const [menuPlayback, setMenuPlayback] = createSignal(false);
  const [nativeDialog, setNativeDialog] = createSignal(false);
  let decodedPhoto: string | null = null;
  let displayedPhoto: CapturedPhoto | null = null;

  const [fwStatus, setFwStatus] = createStore<FirmwareStatus>({
    phase: 'idle',
    message: 'Power Off',
    boot: { step: 0 },
    nonzeroPixels: 0,
    frameCount: 0,
    elapsedSec: 0,
    nvramState: 'factory',
    nvramWrites: 0,
    logs: [],
  });
  createEffect(() => {
    document.documentElement.lang = tr('zh-CN', 'en');
    document.title = tr(
      'α7C II 3D 交互相机 — 在浏览器中运行原厂固件',
      'α7C II interactive 3D camera — real firmware in your browser',
    );
  });
  createEffect(on(locale, () => firmware.refreshSplash(), { defer: true }));
  const [cardOpen, setCardOpen] = createSignal(false);
  const [cardHeight, setCardHeight] = createSignal(0);
  const compactQuery = window.matchMedia('(max-width: 860px)');
  const [compact, setCompact] = createSignal(compactQuery.matches);
  const onCompact = () => setCompact(compactQuery.matches);
  compactQuery.addEventListener('change', onCompact);
  onCleanup(() => compactQuery.removeEventListener('change', onCompact));
  // Match the card and toolbar sizes in styles.css.
  const insets = createMemo<StageInsets>(() =>
    compact()
      ? { top: 52, right: 0, bottom: 72 + (cardOpen() ? cardHeight() + 8 : 0) }
      : { top: 63, right: cardOpen() ? 346 : 0, bottom: 63 },
  );
  const [view, setView] = createSignal<ViewId>('front');
  const [focus, setFocus] = createSignal<{ part?: string }>({});
  const showView = (next: ViewId) => {
    setFocus({});
    setView(next);
  };
  const [zoom, setZoom] = createSignal<1 | 1.5 | 2>(1);
  const [selectedPart, setSelectedPart] = createSignal<string>('');
  const bodyControls = createBodyControls(() => viewfinder.playDialClick());
  const [bays, setBays] = createSignal<BayState>({});
  const operateBay = (id: Bay, item?: string) => {
    viewfinder.playDialClick();
    setBays((prev) => changeBay(prev, id, item));
  };
  const [shoeCapRemoved, setShoeCapRemoved] = createSignal(false);
  const [explode, setExplode] = createSignal(false);
  const [showCallouts, setShowCallouts] = createSignal(true);
  const [webcamOn, setWebcamOn] = createSignal(false);
  const [photos, setPhotos] = createSignal<CapturedPhoto[]>([]);
  const [playbackPhoto, setPlaybackPhoto] = createSignal<CapturedPhoto | null>(null);
  const [galleryReady, setGalleryReady] = createSignal(false);
  const inserted = createMemo(() => !bays()['sd-card']?.items.length);
  const battery = createMemo(() => !bays()['battery-base']?.items.length);
  const usb = createMemo(() => !!bays()['io-ports']?.items.includes('usb'));
  const [charge, setCharge] = createSignal(100);
  const powered = createMemo(() => battery() && charge() > 0);
  const [notice, setNotice] = createSignal('');
  let noticeTimer = 0;
  const inform = (text: string) => {
    clearTimeout(noticeTimer);
    setNotice(text);
    noticeTimer = window.setTimeout(() => setNotice(''), 3200);
  };
  createEffect(() => {
    if (battery() && !usb() && charge() === 5)
      inform(tr('电量仅剩 5%，请连接 USB-C', 'Battery at 5%. Connect USB-C'));
  });
  const microphone: { current: MediaStream | null } = { current: null };
  let loadedMedia: CapturedPhoto[] = [];
  const [routes, setRoutes] = createSignal(0);
  let shootingSession = 0;
  let wakeCountdown: (() => void) | undefined;
  const cancelShooting = () => {
    shootingSession++;
    wakeCountdown?.();
  };
  let burst = false;
  const [timerSeconds, setTimerSeconds] = createSignal(0);
  const counting = () => timerSeconds() > 0;
  const statusText = () =>
    notice() ||
    (counting()
      ? tr(
          `自拍倒计时 ${timerSeconds()} 秒 · 按快门或转盘左键取消`,
          `Self-timer ${timerSeconds()} s · Press the shutter or left on the wheel to cancel`,
        )
      : '');
  const headphones = createMemo(() => !!(routes() & 1024) && !!bays().hdmi?.items.includes('phones'));
  let recorder: ReturnType<typeof recordSensor> | null = null;
  const [recording, setRecording] = createSignal(false);
  let settings: CameraSettings = defaultSettings;
  let nextNumber = 1;
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  // Storage is newest first, while Sony playback numbers the oldest shot 1.
  const galleryIndex = createMemo(() => {
    const id = playbackPhoto()?.id;
    return id ? photos().findIndex((photo) => photo.id === id) : -1;
  });
  const playbackIndex = createMemo(() => (galleryIndex() < 0 ? -1 : photos().length - 1 - galleryIndex()));
  const openPhoto = async (photo: CapturedPhoto) => {
    if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
    if (recorder || captureLock || pendingWrite)
      return inform(tr('请等待拍摄完成', 'Wait for the current shot to finish'));
    if (
      nativeDialog() ||
      firmware.deleting ||
      firmware.editingStill ||
      firmware.nativeIndex ||
      firmware.enlarged
    )
      return inform(tr('请先退出当前回放操作', 'Finish the current playback action first'));
    focusScreen();
    if (fwStatus.phase === 'ready' && firmware.hasNativeStill(photo.id)) {
      setGalleryPreview(false);
      const result = await firmware.selectStill(photo.id);
      if (result === 'cancelled') return;
      if (result === 'selected') {
        setPlaybackPhoto(photo);
        return;
      }
    }
    if (firmware.inPlayback) exitNativePlayback();
    setGalleryPreview(true);
    setPlaybackPhoto(photo);
  };

  const browsePhotos = (delta: number) => {
    if (nativeDialog() || firmware.deleting) return;
    if (!galleryPreview()) {
      if (firmware.enlarged) void firmware.switchEnlarged(delta);
      else if (firmware.inPlayback)
        void firmware.sendKey(delta < 0 ? SONY_KEY.LEFT : SONY_KEY.RIGHT, 'Playback');
      return;
    }
    if (playbackPhoto() && photos().length)
      void openPhoto(photos()[(galleryIndex() - Math.sign(delta) + photos().length) % photos().length]);
  };
  const [sensorPulse, setSensorPulse] = createSignal<{ kind: SensorMotion } | null>(null);
  const [cardBusy, setCardBusy] = createSignal(false);
  const [shutterBusy, setShutterBusy] = createSignal(false);
  const [threeStyle, setThreeStyle] = createSignal<'studio' | 'lineart'>('studio');
  const [colorway, setColorway] = createSignal<'silver' | 'black'>('silver');
  const [lcdPose, setLcdPose] = createSignal<LcdPose>(LCD_PRESETS.closed);
  const [lastKeyPulse, setLastKeyPulse] = createSignal<{ code: number; seq: number }>({ code: 0, seq: 0 });
  const {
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
  } = createOpticsController(firmware, fwStatus, viewfinder, inform);

  createEffect(
    on(confirmDelete, () => {
      blit();
    }),
  );

  const frameCount = () => fwStatus.frameCount;
  const elapsedSeconds = () => fwStatus.elapsedSec;
  const backupWrites = () => fwStatus.nvramWrites;
  let switches: { mode: string; drive: number } | null = null;
  createEffect(() => {
    if (fwStatus.phase !== 'ready' && fwStatus.phase !== 'booting') {
      switches = null;
      return;
    }
    // Screen readiness follows guest frames only until the initial switch
    // pair is sent. Subsequent changes depend on the actual dials.
    if (!switches) {
      frameCount();
      elapsedSeconds();
      backupWrites();
      if (fwStatus.phase === 'booting' ? !firmware.waitingForModeDial : !firmware.readyForModeDial) return;
    } else if (fwStatus.phase === 'booting') return;
    const last = switches;
    const { mode } = optics();
    const { drive } = bodyControls;
    if (last?.mode !== mode) firmware.setInput(SONY_KEY.MODE, MODE_VALUES[mode], mode);
    if (last?.drive !== drive) firmware.setInput(SONY_KEY.DRIVE, drive + 1, 'DRIVE');
    switches = { mode, drive };
  });

  createEffect(
    on([optics, capped, () => bodyControls.drive, recording], () => {
      viewfinder.setSensorSettings(settings, bodyControls.drive !== 0 || recording());
      viewfinder.setOptics(optics(), capped(), exposure());
    }),
  );

  createEffect(() => {
    firmware.setHardware({
      battery: battery(),
      charge: charge(),
      usb: usb(),
      card: inserted(),
      drive: bodyControls.drive,
      lens: optics().lensId,
      mounted: optics().lensMounted,
      capped: capped(),
      focalMm: optics().focalMm,
      manualFocus: optics().manualFocus,
      focusHeld: lensHold(),
      afX: optics().afX,
      afY: optics().afY,
      focusPosition: optics().focusPosition,
      evf: bodyControls.proximity,
      ...lcdPose(),
      microphone: !!bays()['io-ports']?.items.includes('mic'),
      hdmi: !!bays().hdmi?.items.includes('hdmi'),
      headphones: !!bays().hdmi?.items.includes('phones'),
    });
  });

  let batteryLevel = 100;
  createEffect(
    on(
      [battery, usb, recording, () => fwStatus.phase, routes, cardBusy, createMemo(() => charge() === 0)],
      () => {
        if (!battery() || (!usb() && fwStatus.phase !== 'ready')) return;
        // Simulated percentage points per minute. Only charge from the passive
        // cable while off. During operation the external supply carries the load.
        const rate = usb()
          ? fwStatus.phase === 'idle' || charge() === 0
            ? 1
            : 0
          : -(1 + Number(recording()) + Number(!!(routes() & 512)) * 0.25 + Number(cardBusy()) * 0.15);
        let last = performance.now();
        const tick = () => {
          const now = performance.now();
          batteryLevel = Math.max(0, Math.min(100, batteryLevel + (rate * (now - last)) / 60000));
          last = now;
          setCharge(Math.ceil(batteryLevel));
        };
        const timer = window.setInterval(tick, 1000);
        onCleanup(() => {
          clearInterval(timer);
          tick();
        });
      },
    ),
  );

  createEffect(
    on([inserted, photos, powered, () => fwStatus.phase], () => {
      firmware.syncCard(inserted(), photos());
      if (fwStatus.phase === 'idle' || fwStatus.phase === 'error') setRoutes(0);
      if (!inserted() || !powered()) {
        cancelShooting();
        burst = false;
        setPlaybackPhoto(null);
        recorder?.stop();
      }
      if (!powered() && fwStatus.phase === 'ready') {
        viewfinder.setPaused(true);
        void firmware.powerOff();
      }
    }),
  );

  const exitNativePlayback = () => {
    if (fwStatus.phase === 'ready' && powered() && firmware.inPlayback)
      void firmware.sendKey(SONY_KEY.PLAY, 'PLAY exit');
  };

  createEffect(
    on(playbackPhoto, (photo) => {
      if (!galleryPreview() && displayedPhoto && !photo && !firmware.live && !firmware.emptyPlayback)
        exitNativePlayback();
      displayedPhoto = photo;
      setConfirmDelete(false);
      if (!photo) {
        setGalleryPreview(false);
        setMenuPlayback(false);
        setNativeDialog(false);
        playbackImage = null;
        blit();
        return;
      }
      const img = photo.video ? document.createElement('video') : new Image();
      playbackImage = img;
      let raf = 0;
      const paint = () => {
        blit();
        if (img instanceof HTMLVideoElement) raf = requestAnimationFrame(paint);
      };
      if (img instanceof HTMLVideoElement) {
        img.muted = !headphones();
        img.playsInline = true;
        img.loop = true;
        img.onloadeddata = paint;
      } else img.onload = paint;
      // SIDB selects the still and Fsys reads it. Use the browser decoder
      // for the image plane because the guest lacks the camera's codec.
      const still =
        !galleryPreview() && firmware.currentStill?.id === photo.id ? firmware.currentStill : null;
      decodedPhoto = still?.id ?? null;
      if (still) {
        playbackImage = still.image;
        paint();
      } else img.src = photo.dataUrl;
      if (img instanceof HTMLVideoElement)
        void img
          .play()
          .catch(() => inform(tr('视频无法自动播放', 'The video could not start automatically')));
      onCleanup(() => {
        cancelAnimationFrame(raf);
        img.onload = null;
        if (img instanceof HTMLVideoElement) {
          img.onloadeddata = null;
          img.pause();
          img.removeAttribute('src');
        }
      });
    }),
  );

  createEffect(
    on(headphones, () => {
      const player = playbackImage;
      if (player instanceof HTMLVideoElement) player.muted = !headphones();
    }),
  );

  const handleCycleLcdPose = () => {
    viewfinder.playDialClick();
    setLcdPose((p) =>
      p.open !== 176 ? LCD_PRESETS.side : p.swivel !== 0 ? LCD_PRESETS.selfie : LCD_PRESETS.closed,
    );
  };

  const focusScreen = () => {
    setExplode(false);
    setView('rear');
    setZoom(window.matchMedia('(max-width: 600px)').matches ? 1 : 1.5);
    setSelectedPart('lcd');
    setFocus({ part: 'lcd' });
  };

  let powerRequested = false;
  let finishingClip = false;
  const finishPowerOff = () => {
    if (!powerRequested || pendingWrite || captureLock || recordPending || finishingClip) return;
    if (recorder) {
      firmware.sensorEvent('power switch stopping recorder');
      return recorder.stop();
    }
    cancelShooting();
    setPlaybackPhoto(null);
    viewfinder.setPaused(true);
    void firmware.powerOff().finally(() => {
      powerRequested = false;
    });
  };

  const handlePower = () => {
    if (powerRequested) return inform(tr('正在关机', 'Powering off'));
    if (!powered())
      return inform(
        battery()
          ? tr('电量不足，请连接 USB-C', 'Battery low. Connect USB-C')
          : tr('请先装入电池', 'Insert the battery first'),
      );
    burst = false;
    if (fwStatus.phase === 'idle' || fwStatus.phase === 'error') {
      setPlaybackPhoto(null);
      focusScreen();
      void firmware.boot();
    } else if (fwStatus.phase === 'ready' || firmware.canCancelBoot) {
      powerRequested = true;
      if (counting()) cancelShooting();
      finishPowerOff();
    } else inform(tr('正在启动，请稍候', 'Starting up, please wait'));
  };

  const handlePanelDown = (x: number, y: number) => {
    if (
      !firmware.panelEnabled ||
      bodyControls.proximity ||
      galleryPreview() ||
      nativeDialog() ||
      confirmDelete() ||
      firmware.enlarged ||
      (playbackPhoto() && !firmware.nativeIndex && !menuPlayback())
    )
      return;
    const live = firmware.live;
    const contact = firmware.contact(x, y);
    if (!contact) return;
    return (nx: number, ny: number, end: boolean) => {
      contact(nx, ny, end);
      if (!live || !end || !firmware.live || optics().manualFocus || !optics().lensMounted) return;
      const cancel = nx >= 0.7 && nx <= 0.8 && ny > 0.07 && ny < 0.17;
      if (!cancel && (nx < 0.11 || nx > 0.89 || ny < 0.17 || ny > 0.87)) return;
      const point = viewfinder.imagePoint(nx, ny);
      if (!cancel && !point) return;
      void firmware.touchFocusResult().then((accepted) => {
        if (disposed || !firmware.live || lensHold()) return;
        if (accepted && !cancel && point) updateOptics(point);
        if (accepted === false && cancel) updateOptics({ afX: 0.5, afY: 0.5 });
      });
    };
  };

  const handleLcdTouchUv = (nx: number, ny: number) => {
    if (bodyControls.proximity) return bodyControls.toggleFinder();
    const screen = firmware.activeScreen;
    if ((screen === 0x15d || screen === 0x15e) && nx > 0.46 && ny > 0.88)
      return handleBodySendKey(SONY_KEY.C2, 'Format mode');
    if (firmware.nativeIndex) return void firmware.tapIndex(nx, ny);
    if (menuPlayback()) {
      if (firmware.activeScreen === 0x40) {
        if (ny > 0.87 && nx > 0.82) return handleBodySendKey(SONY_KEY.ENTER, 'Rating OK');
        if (ny < 0.22 && nx > 0.3 && nx < 0.7) {
          return handleBodySendKey(nx < 0.5 ? SONY_KEY.LEFT : SONY_KEY.RIGHT, 'Rating');
        }
        return;
      }
      if (firmware.multiple || firmware.editingStill) {
        const code =
          ny > 0.87 && nx > 0.72
            ? SONY_KEY.MENU
            : nx < 0.3
              ? SONY_KEY.LEFT
              : nx > 0.7
                ? SONY_KEY.RIGHT
                : SONY_KEY.ENTER;
        return handleBodySendKey(code, 'Multiple images');
      }
      return void firmware.tapMenu(nx, ny);
    }
    if (confirmDelete()) {
      if (ny > 0.5 && nx > 0.5 && playbackPhoto()) handleDeletePhoto(playbackPhoto()!.id);
      setConfirmDelete(false);
      return;
    }
    if (playbackPhoto()) {
      if (firmware.deleting) return;
      if (nativeDialog()) {
        if (nx < 0.2 || nx > 0.8 || ny < 0.37 || ny > 0.71) {
          handleBodySendKey(SONY_KEY.MENU, 'MENU');
        } else {
          handleBodySendKey(ny < 0.55 ? SONY_KEY.UP : SONY_KEY.DOWN, 'Delete selection');
        }
        return;
      }
      if (firmware.enlarged) {
        if (nx > 0.8 && ny > 0.87) handleBodySendKey(SONY_KEY.MENU, 'MENU');
        else {
          // Pan only after receiving the converted direction events.
          const move = (distance: number, negative: number, positive: number) => {
            for (let i = 0; i < Math.round(Math.abs(distance) * 5); i++)
              void firmware.sendKey(distance < 0 ? negative : positive, 'Zoom pan');
          };
          move(nx - 0.5, SONY_KEY.LEFT, SONY_KEY.RIGHT);
          move(ny - 0.5, SONY_KEY.UP, SONY_KEY.DOWN);
        }
        return;
      }
      if (nx < 0.3 || nx > 0.7) browsePhotos(nx < 0.3 ? -1 : 1);
      else if (playbackPhoto()!.video) handleBodySendKey(SONY_KEY.ENTER, 'Movie');
      else setPlaybackPhoto(null);
      return;
    }
    setSelectedPart('lcd');
    if (fwStatus.phase === 'idle' || fwStatus.phase === 'error') {
      handlePower();
      return;
    }
    if (controlsUnavailable()) return;
    if (firmware.live && lensHold())
      return inform(tr('请先松开镜头对焦保持键', 'Release the focus hold button first'));
    if (firmware.live && optics().lensMounted && optics().manualFocus)
      return inform(tr('手动对焦中，请转动对焦环', 'Manual focus is on. Turn the focus ring'));
    if (firmware.live) {
      setPlaybackPhoto(null);
      const point = viewfinder.imagePoint(nx, ny);
      if (!point) return;
      updateOptics(point);
      void firmware.sendKey(SONY_KEY.SHUTTER_HALF, 'TOUCH_AF_S1');
    } else {
      void firmware.tapMenu(nx, ny);
    }
  };

  createEffect(
    on(
      () => fwStatus.phase,
      (phase) => {
        if (phase !== 'ready') {
          setHalfDown(false);
          viewfinder.focusInputs.reset();
        }
      },
    ),
  );

  const handleFocusEvent = (event: number) => {
    if (event === UI_EVENT.HALF) setHalfDown(true);
    if (event === UI_EVENT.RELEASE) {
      setHalfDown(false);
    }
    if (capped() || optics().manualFocus || !optics().lensMounted) return;
    if (viewfinder.focusInputs.update(event)) {
      const acquired = viewfinder.triggerAfBox(480);
      firmware.sensorEvent(acquired ? 'contrast acquired' : 'insufficient contrast');
      if (acquired && settings.shootingAudio && settings.focus !== 2 && !settings.silent)
        viewfinder.playAfBeep();
    }
  };

  const [recoverable, setRecoverable] = createSignal<CapturedPhoto[]>([]);
  let pendingWrite = false;
  const addMedia = (item: CapturedPhoto) => setPhotos((prev) => [item, ...prev]);
  let captureLock = false;
  let recordPending = false;
  const saveMedia = async (item: CapturedPhoto) => {
    const payload = item.dataUrl.length - item.dataUrl.indexOf(',') - 1;
    const padding = item.dataUrl.endsWith('==') ? 2 : item.dataUrl.endsWith('=') ? 1 : 0;
    const bytes = item.rawOnly ? 0 : (item.heif?.byteLength ?? Math.floor((payload * 3) / 4) - padding);
    if (pendingWrite) return false;
    pendingWrite = true;
    const session = shootingSession;
    let staged = false;
    try {
      await stageCapture(item);
      staged = true;
      if (!firmware.hasCardReceipt(item) && !firmware.canFit(bytes, item.negative?.byteLength ?? 0))
        throw new Error('Insufficient space');
      if (session !== shootingSession || !(await firmware.writeCapture(item))) {
        throw new Error('Card write not confirmed');
      }
      addMedia(item);
      setRecoverable((prev) => prev.filter((p) => p.id !== item.id));
      return true;
    } catch {
      setRecoverable((prev) => [item, ...prev.filter((p) => p.id !== item.id)]);
      inform(
        staged
          ? tr('写入未完成，可在 SD 中下载或重试', 'Write incomplete. Download or retry it under SD')
          : tr(
              '浏览器暂存失败，请在刷新前从 SD 下载文件',
              'Browser storage failed. Download the file under SD before reloading',
            ),
      );
      return false;
    } finally {
      pendingWrite = false;
      finishPowerOff();
    }
  };
  const toggleRecording = async (shutter = false) => {
    const session = shootingSession;
    if (fwStatus.phase !== 'ready') return;
    if (powerRequested) return inform(tr('正在关机', 'Powering off'));
    if (pendingWrite || finishingClip) return inform(tr('正在写入存储卡', 'Writing to the card'));
    if (recordPending || captureLock) return inform(tr('正在处理上一项拍摄', 'Processing the previous shot'));
    if (recorder && (!firmware.live || playbackPhoto())) {
      void firmware.sendKey(SONY_KEY.REC, 'REC stop');
      return recorder.stop();
    }
    if (!firmware.live || playbackPhoto() || !powered() || !galleryReady())
      return inform(tr('请先返回取景', 'Return to the live view first'));
    recordPending = true;
    try {
      if (!(await (shutter ? firmware.triggerShutter() : firmware.triggerRecord()))) {
        if (shutter && firmware.activeScreen === 0x37f)
          return inform(
            tr('请按机顶红圈 MOVIE 键开始录像', 'Press the red-ringed MOVIE button on top to record'),
          );
        return inform(tr('固件未处理录像操作', 'The firmware did not handle the recording request'));
      }
      if (powerRequested || session !== shootingSession || !firmware.live) return;
      if (recorder) return recorder.stop();
      const reason = await firmware.sensorReady(settings.requireLens);
      if (reason) return inform(reason);
      if (session !== shootingSession || powerRequested) return;
      if (!firmware.canFit(1)) return inform(tr('存储卡已满', 'The card is full'));
      recorder = recordSensor(
        viewfinder,
        microphone.current,
        settings,
        bodyControls.drive === 2,
        async (clip) => {
          recorder = null;
          setRecording(false);
          finishingClip = true;
          try {
            if (session !== shootingSession)
              return inform(tr('录像中断，片段未写入', 'Recording interrupted. The clip was not saved'));
            if (clip) {
              firmware.sensorEvent('recording finished ' + clip.filename);
              await saveMedia(clip);
            } else inform(tr('视频编码失败', 'Video encoding failed'));
          } finally {
            finishingClip = false;
            finishPowerOff();
          }
        },
      );
      firmware.sensorEvent(bodyControls.drive === 2 ? 'S&Q started' : 'recording started');
      setRecording(true);
    } catch {
      inform(tr('浏览器不支持视频录制', 'This browser cannot record video'));
    } finally {
      recordPending = false;
      finishPowerOff();
    }
  };
  const handleShutter = async () => {
    if (powerRequested) return inform(tr('正在关机', 'Powering off'));
    if (pendingWrite || finishingClip) return inform(tr('正在写入存储卡', 'Writing to the card'));
    if (counting()) {
      cancelShooting();
      return inform(tr('已取消自拍', 'Self-timer cancelled'));
    }
    const session = shootingSession;
    if (galleryPreview()) return void setPlaybackPhoto(null);
    if (!firmware.live && fwStatus.phase === 'ready') {
      if (!firmware.deleting && !firmware.editingStill && !nativeDialog()) firmware.returnWithShutter();
      return;
    }
    if (captureLock || recordPending) return inform(tr('正在处理上一项拍摄', 'Processing the previous shot'));
    if (!galleryReady()) return inform(tr('正在读取虚拟卡', 'Reading the virtual card'));
    if (!firmware.live || !powered()) return;
    if (bodyControls.drive || recording()) return toggleRecording(true);
    captureLock = true;
    setShutterBusy(true);
    try {
      if (!(await firmware.triggerShutter())) {
        if (firmware.live)
          inform(tr('未收到快门回执，照片未保存', 'The shutter was not confirmed. No photo was saved'));
        return;
      }
      if (!inserted() || session !== shootingSession)
        return inform(tr('未保存照片，请检查 SD 卡', 'Photo not saved. Check the SD card'));
      const options = settings;
      const { delay, count } = capturePlan(options);
      const active = () => !powerRequested && session === shootingSession && firmware.live;
      // Anchor each tick to the original deadline. A late browser callback
      // may skip a displayed second but must not postpone the exposure.
      const deadline = performance.now() + delay * 1000;
      if (delay) setNotice('');
      while (delay && active()) {
        const remaining = deadline - performance.now();
        if (remaining <= 0) break;
        const seconds = Math.ceil(remaining / 1000);
        setTimerSeconds(seconds);
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, Math.ceil(remaining - (seconds - 1) * 1000));
          wakeCountdown = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        wakeCountdown = undefined;
      }
      setTimerSeconds(0);
      for (let n = 0; n < count || (options.drive === 1 && burst); n++) {
        if (!active()) return;
        const reason = await firmware.sensorReady(options.requireLens);
        if (reason) return inform(reason);
        if (!active()) return;
        if (!firmware.canFit(1)) return inform(tr('存储卡已满', 'The card is full'));
        setSensorPulse({ kind: 'capture' });
        firmware.sensorEvent('exposure started ' + (n + 1));
        const photo = await viewfinder.capturePhoto(
          options,
          nextNumber++,
          () =>
            session === shootingSession && firmware.live && (!options.requireLens || viewfinder.lensMounted),
          (...args) => firmware.recordStill(...args),
        );
        if (!photo) {
          firmware.sensorEvent('exposure interrupted');
          return;
        }
        firmware.sensorEvent('encoded ' + photo.filename);
        if (session !== shootingSession) return;
        if (!(await saveMedia(photo))) return;
        if (options.heif && !photo.rawOnly && !photo.heif)
          inform(tr('HEIF 不可用，已保存 JPEG', 'HEIF is unavailable. Saved a JPEG instead'));
      }
    } catch {
      inform(tr('照片生成失败', 'The photo could not be created'));
    } finally {
      setTimerSeconds(0);
      setShutterBusy(false);
      captureLock = false;
      finishPowerOff();
    }
  };

  createEffect(() => {
    if (!galleryReady() || loadedMedia === photos()) return;
    loadedMedia = photos();
    const snapshot = photos();
    void savePhotos(snapshot)
      .then(() => firmware.sensorEvent('gallery committed count=' + snapshot.length))
      .catch(() => {
        firmware.sensorEvent('gallery persistence failed');
        inform(tr('浏览器存储失败，请下载保留文件', 'Browser storage failed. Download the file to keep it'));
      });
  });

  const handleDeletePhoto = (id: string) => {
    setConfirmDelete(false);
    if (photos().some((item) => item.id === id && item.protected))
      return inform(tr('请先在相机中取消保护', 'Unprotect the file in the camera first'));
    setPhotos((prev) => prev.filter((p) => p.id !== id));
    setPlaybackPhoto((cur) => (cur?.id === id ? null : cur));
  };

  const handleClearPhotos = () => {
    if (!recoverable().length && !photos().some((item) => item.protected)) nextNumber = 1;
    setPhotos((prev) => prev.filter((item) => item.protected));
    setPlaybackPhoto(null);
  };

  const handleToggleWebcam = async () => {
    if (webcamOn()) {
      viewfinder.stopWebcam();
      setWebcamOn(false);
    } else {
      setWebcamOn(await viewfinder.enableWebcam());
    }
  };

  const download = (file: Blob, name: string) => {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const handleExportBackup = async () => {
    const bytes = await firmware.exportBackupBlob();
    if (!bytes) return window.alert(tr('还没有可导出的备份。', 'There is no backup to export yet.'));
    download(new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }), 'Backup.bin');
  };

  const handleImportBackupFile = async (e: Event & { currentTarget: HTMLInputElement }) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    try {
      const ok = await firmware.importBackupBlob(new Uint8Array(await file.arrayBuffer()));
      if (!ok) window.alert(tr('请选择有效的 Backup.bin 文件。', 'Choose a valid Backup.bin file.'));
    } catch {
      inform(
        tr('备份保存失败，请检查浏览器存储空间', 'The backup was not saved. Check your browser storage'),
      );
    }
  };

  const handleImportJpgFile = (e: Event & { currentTarget: HTMLInputElement }) => {
    if (!galleryReady() || !inserted()) return inform(tr('虚拟卡不可用', 'The virtual card is unavailable'));
    if (pendingWrite || captureLock || recorder)
      return inform(tr('请等待拍摄完成', 'Wait for the current shot to finish'));
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    const reader = new FileReader();
    const session = shootingSession;
    reader.onerror = () => inform(tr('无法读取照片', 'The photo could not be read'));
    reader.onload = () => {
      if (session !== shootingSession || pendingWrite || captureLock || recorder || powerRequested)
        return inform(tr('相机状态已变化，请重新导入', 'The camera state changed. Import the photo again'));
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      const photo: CapturedPhoto = {
        id: crypto.randomUUID(),
        filename: file.name.toUpperCase().slice(0, 16),
        dataUrl,
        rating:
          file.type === 'image/jpeg'
            ? jpegRating(Uint8Array.from(atob(dataUrl.split(',')[1]), (c) => c.charCodeAt(0)))
            : undefined,
        timestamp: viewfinder.metadata(file.lastModified).timestamp ?? new Date().toLocaleString(),
        lens: 'Imported JPG',
        shutter: '—',
        aperture: '—',
        iso: '—',
        source: 'virtual-cmos',
      };
      const number = Number(/^DSC(\d{5})\./.exec(photo.filename)?.[1]);
      if (number) nextNumber = Math.max(nextNumber, number + 1);
      // Imported files can also be prepared offline. Keep existing DCF
      // names stable when the browser supplies a duplicate camera name.
      if (
        [...loadedMedia, ...recoverable()].some((p) => p.filename === photo.filename) &&
        /^DSC\d{5}\.JPG$/.test(photo.filename)
      ) {
        photo.filename = 'DSC' + String(nextNumber++).padStart(5, '0') + '.JPG';
      }
      if (firmware.live) void saveMedia(photo);
      else if (fwStatus.phase === 'idle') addMedia(photo);
      else inform(tr('请回到取景画面后导入', 'Return to the live view before importing'));
    };
    reader.readAsDataURL(file);
  };

  // Mount firmware engine, viewfinder compositor, and keyboard listener
  onMount(() => {
    const compCtx = comp.getContext('2d')!;

    const unsub = firmware.subscribe(setFwStatus);
    firmware.onDevices = setRoutes;
    firmware.onLeaveLive = () => {
      if (!counting() || powerRequested) return;
      cancelShooting();
      inform(tr('已取消自拍', 'Self-timer cancelled'));
    };
    firmware.onUnconfirmed = (kind) =>
      inform(
        kind === 'format'
          ? tr(
              '未收到格式化结果，图库已保留。按 MENU 返回',
              'Formatting was not confirmed, so the gallery was kept. Press MENU to go back',
            )
          : tr(
              '未收到分级结果，照片评级未保存。按 MENU 返回',
              'The rating was not confirmed or saved. Press MENU to go back',
            ),
      );
    firmware.onCardBusy = setCardBusy;
    firmware.onWriteFailure = (path) =>
      inform(
        tr('虚拟卡同步失败，图库保留原文件 ', 'Card sync failed. The gallery kept the original ') +
          path.split('/').pop(),
      );
    firmware.onPlayback = (id, image) => {
      if (galleryPreview()) return;
      const still = loadedMedia.find((photo) => photo.id === id);
      if (!still) return;
      decodedPhoto = id;
      playbackImage = image;
      setPlaybackPhoto(still);
      blit();
    };
    firmware.onZoom = (dx, dy, steps) => {
      if (steps) magnifier.turn(steps);
      else magnifier.move(dx, dy);
      blit();
    };
    firmware.onDial = applyDial;
    firmware.onStartupSound = (pcm, level) => viewfinder.playStartupSound(pcm, level);
    firmware.onFocus = (event) => handleFocusEvent(event);
    firmware.onRating = (id, rating) => {
      if (disposed) return;
      setPhotos((prev) => prev.map((item) => (item.id === id ? { ...item, rating } : item)));
    };
    firmware.onFormatted = (ids) => {
      if (disposed) return;
      if (!recoverable().length && loadedMedia.every((photo) => ids.has(photo.id))) nextNumber = 1;
      setPhotos((prev) => prev.filter((photo) => !ids.has(photo.id)));
      decodedPhoto = null;
      playbackImage = null;
      setPlaybackPhoto(null);
      setConfirmDelete(false);
    };
    firmware.onProtection = (id, locked) => {
      setPhotos((prev) => prev.map((item) => (item.id === id ? { ...item, protected: locked } : item)));
    };
    firmware.onRemoved = (id) => {
      if (disposed) return;
      setPhotos((prev) => prev.filter((photo) => photo.id !== id));
      if (displayedPhoto?.id === id) {
        decodedPhoto = null;
        playbackImage = null;
      }
    };
    firmware.onSettings = (next) => {
      settings = next;
      syncSettings(next);
      viewfinder.setSensorSettings(next, bodyControls.drive !== 0 || recording());
    };

    viewfinder.onMeter = setMeterGain;
    void Promise.all([loadPhotos(), loadPending()])
      .then(([saved, pending]) => {
        if (disposed) return;
        setRecoverable(pending);
        nextNumber =
          1 +
          [...saved, ...pending].reduce(
            (n, p) => Math.max(n, Number(/^DSC(\d+)\./i.exec(p.filename)?.[1] || 0)),
            0,
          );
        loadedMedia = saved;
        setPhotos(saved);
        setGalleryReady(true);
      })
      .catch(() => {
        if (!disposed)
          inform(tr('虚拟卡读取失败，已暂停写入', 'The virtual card could not be read. Writing is paused'));
      });

    const compositeAndBlit = () => {
      const pb = displayedPhoto;
      const pbImg = playbackImage;
      if (
        firmware.nativeIndex ||
        firmware.unavailableStill ||
        (menuPlayback() && !firmware.canIndex && !firmware.enlarged)
      ) {
        compCtx.drawImage(firmware.canvas, 0, 0);
      } else if (
        pb &&
        pbImg &&
        (pbImg instanceof HTMLVideoElement ? pbImg.readyState >= 2 : pbImg.complete && pbImg.naturalWidth)
      ) {
        compCtx.fillStyle = '#000000';
        compCtx.fillRect(0, 0, 640, 480);
        const w = pbImg instanceof HTMLVideoElement ? pbImg.videoWidth : pbImg.naturalWidth;
        const h = pbImg instanceof HTMLVideoElement ? pbImg.videoHeight : pbImg.naturalHeight;
        const native = firmware.stillOverlay && decodedPhoto === pb.id;
        if (native && firmware.enlarged && pbImg instanceof HTMLImageElement) {
          compCtx.drawImage(firmware.canvas, 0, 0);
          magnifier.draw(compCtx, pbImg);
        } else if (
          native &&
          (firmware.activeScreen === 0x28 || firmware.activeScreen === 0x3c) &&
          pbImg instanceof HTMLImageElement
        ) {
          // Firmware paints opaque black placeholders behind the plots.
          compCtx.drawImage(firmware.canvas, 0, 0);
          compCtx.drawImage(histogramPlane(pbImg, pb), 0, 0);
        } else {
          const scale = Math.min(640 / w, (native ? 480 : 420) / h);
          compCtx.drawImage(pbImg, (640 - w * scale) / 2, (480 - h * scale) / 2, w * scale, h * scale);
          if (native) compCtx.drawImage(firmware.canvas, 0, 0);
        }
        if (!native) {
          compCtx.fillStyle = 'rgba(0, 0, 0, 0.72)';
          compCtx.fillRect(0, 0, 640, 28);
          compCtx.fillRect(0, 450, 640, 30);
          compCtx.fillStyle = '#ffffff';
          compCtx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, monospace';
          const movie = pbImg instanceof HTMLVideoElement ? pbImg : null;
          compCtx.fillText(`${movie?.paused ? 'Ⅱ' : '▶'} ${pb.filename}   ${pb.timestamp}`, 12, 19);
          if (movie) compCtx.fillText(movie.currentTime.toFixed(1) + ' s', 552, 19);
          compCtx.fillStyle = '#fb923c';
          compCtx.fillText(`${pb.lens}  ·  ${pb.shutter}  ${pb.aperture}  ${pb.iso}  ·  ${w}×${h}`, 12, 469);
        }
      } else if (firmware.hasTransparentPixels) {
        compCtx.drawImage(viewfinder.canvas, 0, 0, 640, 480);
        compCtx.drawImage(firmware.canvas, 0, 0, 640, 480);
        if (recorder) {
          compCtx.fillStyle = '#d62424';
          compCtx.font = 'bold 22px monospace';
          compCtx.fillText('● REC ' + Math.floor((Date.now() - recorder.start) / 1000) + 's', 240, 60);
        }
      } else {
        compCtx.drawImage(firmware.canvas, 0, 0, 640, 480);
      }
      if (confirmDelete() && pb) {
        compCtx.fillStyle = 'rgba(0,0,0,.92)';
        compCtx.fillRect(62, 130, 516, 210);
        compCtx.fillStyle = 'white';
        compCtx.font = 'bold 26px system-ui';
        compCtx.fillText(tr('从虚拟卡删除此文件？', 'Delete this file from the card?'), 145, 200);
        compCtx.fillText(tr('MENU 取消', 'MENU Cancel'), 104, 290);
        compCtx.fillText(tr('确认 删除', 'Enter Delete'), 366, 290);
      }
      refreshLcd?.();
    };
    blit = compositeAndBlit;

    viewfinder.setOnTick(compositeAndBlit);
    firmware.onFrame(() => {
      if (!galleryPreview() && displayedPhoto && (firmware.live || firmware.emptyPlayback)) {
        setPlaybackPhoto(null);
      }
      if (firmware.multiple || firmware.editingStill || firmware.nativeIndex || firmware.unavailableStill)
        setMenuPlayback(true);
      if (menuPlayback() && firmware.canIndex && firmware.currentStill) {
        const still = loadedMedia.find((photo) => photo.id === firmware.currentStill?.id);
        if (still) setPlaybackPhoto(still);
        if (!firmware.multiple && !firmware.editingStill) setMenuPlayback(false);
      }
      if (menuPlayback() && (firmware.live || firmware.emptyPlayback)) {
        setMenuPlayback(false);
        setPlaybackPhoto(null);
      }
      viewfinder.setPaused(!firmware.hasTransparentPixels);
      compositeAndBlit();
    });
    compositeAndBlit();

    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('.camera-popover:popover-open')) return;
      if (
        e.target instanceof Element &&
        e.target.closest('input, textarea, select, summary, [role="slider"]')
      )
        return;
      if (e.target instanceof HTMLButtonElement && (e.code === 'Space' || e.key === 'Enter')) return;
      if (e.key === 'Escape' && confirmDelete()) {
        e.preventDefault();
        setConfirmDelete(false);
        return;
      }
      if (displayedPhoto && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === 'Escape' && !nativeDialog() && !firmware.enlarged && !menuPlayback()) {
          e.preventDefault();
          if (!firmware.deleting) setPlaybackPhoto(null);
          return;
        }
        if (['+', '=', '-'].includes(e.key)) {
          e.preventDefault();
          if (firmware.enlarged) turnDial('wheel', e.key === '-' ? -1 : 1);
          else if (e.key !== '-' && !e.repeat) handleBodySendKey(SONY_KEY.AF_ON, 'AF-ON');
          return;
        }
      }
      if (e.key === 'Escape' && cardOpen() && fwStatus.phase !== 'ready') {
        e.preventDefault();
        closeCard();
        return;
      }
      if (fwStatus.phase !== 'ready') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) handleBodySendKey(SONY_KEY.SHUTTER, 'Space');
        return;
      }
      const hit = KEYBOARD_TO_SONY[e.key];
      if (hit && !e.metaKey && !e.altKey && !e.ctrlKey) {
        e.preventDefault();
        if (e.repeat && (hit[0] === SONY_KEY.C2 || (hit[0] === SONY_KEY.LEFT && firmware.live))) return;
        handleBodySendKey(...hit);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    onCleanup(() => {
      window.removeEventListener('keydown', onKeyDown);
      disposed = true;
      cancelShooting();
      unsub();
      clearTimeout(noticeTimer);
      recorder?.stop();
      viewfinder.destroy();
      void firmware.destroy();
    });
  });

  const handleSelectPart = (id: string, preserveView = false) => {
    setSelectedPart(id);
    // Operating a control keeps the stage clear. Naming a part opens its card.
    if (!preserveView) {
      setCardOpen(true);
      const spec = CAMERA_PARTS.find((p) => p.id === id);
      if (spec) {
        setView(spec.defaultView);
        setFocus({ part: id });
      }
    }
  };

  const closeCard = () => {
    setCardOpen(false);
    if (selectedPart() !== 'lcd') setSelectedPart('');
    if (['glass', 'rear-mount', 'iris', 'click-switch'].includes(focus().part ?? '')) setFocus({});
  };

  const toggleShoeCap = () => {
    viewfinder.playDialClick();
    setShoeCapRemoved((removed) => !removed);
  };

  const handleToggleCap = () => {
    viewfinder.playDialClick();
    setMount(capped() ? 'empty' : 'cap');
  };

  const handleToggleLensMount = () => {
    viewfinder.playDialClick();
    if (focus().part === 'rear-mount') setFocus({ part: 'fe40g' });
    setMount(lensAttached() ? 'empty' : 'lens');
  };

  const handleBodyPress = (code: number, label: string) => {
    if (confirmDelete() || playbackPhoto() || !powered()) return;
    if (code === SONY_KEY.SHUTTER) {
      if (settings.drive !== 1 || bodyControls.drive || !firmware.live) return;
      burst = true;
      void handleShutter();
      return () => {
        burst = false;
      };
    }
    const af = code === SONY_KEY.AF_ON;
    if (af && lensHold()) return;
    const release = firmware.pressKey(code, label);
    if (!release) return;

    return () => {
      release();
      if (af) viewfinder.focusInputs.update(UI_EVENT.AF_OFF);
    };
  };

  const controlsUnavailable = () => {
    if (galleryPreview()) return false;
    if (powerRequested) inform(tr('正在关机', 'Powering off'));
    else if (!battery()) inform(tr('请先装入电池', 'Insert the battery first'));
    else if (!charge()) inform(tr('电量已耗尽，请连接 USB-C', 'The battery is empty. Connect USB-C'));
    else if (booting()) inform(tr('相机正在启动', 'The camera is starting'));
    else if (fwStatus.phase === 'error')
      inform(tr('固件启动失败，请重新开机', 'The firmware failed to start. Power on again'));
    else if (!ready()) inform(tr('请先拨动电源开关开机', 'Turn the camera on first'));
    else return false;
    return true;
  };

  const handleBodySendKey = (code: number, label: string): void | false => {
    setLastKeyPulse((p) => ({ code, seq: p.seq + 1 }));
    // The drive button stops the timer. Consume the entire wheel hold
    // so repeats cannot open the drive menu after cancellation.
    if (counting() && (code === SONY_KEY.MENU || code === SONY_KEY.LEFT)) {
      cancelShooting();
      inform(tr('已取消自拍', 'Self-timer cancelled'));
      return false;
    }
    if (code === SONY_KEY.SHUTTER_HALF && label === 'SHUTTER_RELEASE') {
      setHalfDown(false);
      viewfinder.focusInputs.update(UI_EVENT.RELEASE);
      firmware.releaseShutter();
      return;
    }
    if (counting() && code === SONY_KEY.SHUTTER_HALF) return;
    if (controlsUnavailable()) return;
    if (playbackPhoto() && firmware.deleting) return inform(tr('正在删除照片', 'Deleting the photo'));
    if (code === SONY_KEY.SHUTTER_HALF && galleryPreview() && !confirmDelete()) {
      setPlaybackPhoto(null);
      if (powered() && firmware.live) firmware.holdShutter();
      return;
    }
    if (
      !firmware.live &&
      !galleryPreview() &&
      !confirmDelete() &&
      !nativeDialog() &&
      !firmware.editingStill &&
      !firmware.multiple &&
      !firmware.deleting &&
      fwStatus.phase === 'ready'
    ) {
      if (code === SONY_KEY.SHUTTER_HALF) return firmware.holdShutter();
      if (code === SONY_KEY.SHUTTER) {
        if (label === 'S2') firmware.releaseShutter();
        else firmware.returnWithShutter();
        return;
      }
      if (code === SONY_KEY.REC && !recorder) return void firmware.sendKey(code, label);
    }
    if (confirmDelete()) {
      if (code === SONY_KEY.ENTER && playbackPhoto()) handleDeletePhoto(playbackPhoto()!.id);
      setConfirmDelete(false);
      return;
    }
    if (playbackPhoto()?.video && code === SONY_KEY.ENTER) {
      const movie = playbackImage;
      if (movie instanceof HTMLVideoElement) {
        if (movie.paused)
          void movie.play().catch(() => inform(tr('视频无法播放', 'The video could not be played')));
        else movie.pause();
      }
      return;
    }
    if (playbackPhoto() && nativeDialog()) {
      if (code === SONY_KEY.ENTER || code === SONY_KEY.MENU) setNativeDialog(false);
      else if (code !== SONY_KEY.UP && code !== SONY_KEY.DOWN) return;
      void firmware.sendKey(code, label);
      return;
    }
    if (
      menuPlayback() ||
      firmware.nativeIndex ||
      (playbackPhoto() && firmware.canIndex && (code === SONY_KEY.DOWN || code === SONY_KEY.MENU))
    ) {
      setMenuPlayback(true);
      void firmware.sendKey(code, label);
      return;
    }
    if (playbackPhoto() && firmware.enlarged && code !== SONY_KEY.PLAY) {
      if (code === SONY_KEY.AF_ON) return firmware.turn('wheel', 1);
      const dx = Number(code === SONY_KEY.RIGHT) - Number(code === SONY_KEY.LEFT);
      const dy = Number(code === SONY_KEY.DOWN) - Number(code === SONY_KEY.UP);
      if (!dx && !dy && code !== SONY_KEY.MENU && code !== SONY_KEY.ENTER) return;
      void firmware.sendKey(code, label);
      return;
    }
    if (
      playbackPhoto() &&
      firmware.stillOverlay &&
      decodedPhoto === playbackPhoto()!.id &&
      (code === SONY_KEY.C2 || code === SONY_KEY.AF_ON)
    ) {
      if (code === SONY_KEY.C2) {
        setNativeDialog(true);
        return firmware.requestDelete(playbackPhoto()!.id);
      }
      magnifier = new PlaybackZoom(playbackPhoto()!.focusPoint);
      void firmware.sendKey(code, label);
      return;
    }
    if (playbackPhoto() && code === SONY_KEY.AF_ON)
      return inform(tr('请等待固件载入照片', 'Wait for the firmware to load the photo'));
    if (code === SONY_KEY.REC) return void toggleRecording();
    if (playbackPhoto() && code === SONY_KEY.DISP) {
      void firmware.sendKey(code, label);
      return;
    }
    if (playbackPhoto() && (code === SONY_KEY.LEFT || code === SONY_KEY.RIGHT)) {
      browsePhotos(code === SONY_KEY.RIGHT ? 1 : -1);
      return;
    }
    if (code === SONY_KEY.PLAY) {
      if (recording()) return inform(tr('请先停止录像', 'Stop recording first'));
      if (playbackPhoto()) return void setPlaybackPhoto(null);
      if (firmware.inPlayback) return exitNativePlayback();
      if (!firmware.live) {
        if (fwStatus.phase === 'ready') void firmware.sendKey(code, label);
        return;
      }
      if (
        inserted() &&
        photos().length &&
        (photos()[0].video ||
          (photos()[0].rawOnly && !photos()[0].negativeFormat) ||
          !photos().some((p) => /^DSC[0-9]{5}\.(JPG|HIF|ARW)$/i.test(p.filename)))
      ) {
        setGalleryPreview(true);
        setPlaybackPhoto(photos()[0]);
      } else void firmware.sendKey(code, label);
      return;
    }
    if (code === SONY_KEY.C2 && playbackPhoto()) {
      if (!galleryPreview() && firmware.inPlayback)
        return inform(tr('请等待固件载入照片', 'Wait for the firmware to load the photo'));
      setConfirmDelete(true);
      return;
    }
    if (fwStatus.phase !== 'ready') return;
    if (lensHold() && code === SONY_KEY.AF_ON)
      return inform(tr('请先松开镜头对焦保持键', 'Release the focus hold button first'));
    if (code === SONY_KEY.SHUTTER_HALF) return firmware.holdShutter();
    if (code === SONY_KEY.SHUTTER) {
      void handleShutter();
    } else {
      setPlaybackPhoto(null);
      void firmware.sendKey(code, label);
    }
  };

  const turnDial = (encoder: Encoder, delta: number) => {
    // Physical detents also sound in menus. Do not replay on guest acknowledgement.
    viewfinder.playDialClick(delta);
    if (controlsUnavailable()) return;
    if (confirmDelete()) return;
    if (firmware.nativeIndex || menuPlayback()) return firmware.turn(encoder, delta);
    if (playbackPhoto() && firmware.enlarged && encoder === 'wheel') {
      firmware.turn(encoder, delta);
      return;
    }
    if (playbackPhoto() && nativeDialog()) {
      return handleBodySendKey(delta > 0 ? SONY_KEY.DOWN : SONY_KEY.UP, 'Delete selection');
    }
    if (playbackPhoto()) {
      const movie = playbackImage;
      if (encoder === 'wheel' && movie instanceof HTMLVideoElement) {
        const end = Number.isFinite(movie.duration)
          ? movie.duration
          : movie.seekable.length
            ? movie.seekable.end(movie.seekable.length - 1)
            : 0;
        if (end) movie.currentTime = Math.max(0, Math.min(end, movie.currentTime + delta));
        return;
      }
      if (!galleryPreview() && firmware.stillOverlay && !firmware.enlarged)
        return firmware.turn(encoder, delta);
      return browsePhotos(delta);
    }
    if (fwStatus.phase === 'ready') {
      firmware.turn(encoder, delta);
      return;
    }
  };

  // The guest owns these transient screen flags. Publish only changes
  // in the controls that depend on them, not every LCD frame.
  const playbackMode = createMemo(
    on([frameCount, playbackPhoto, nativeDialog], () => {
      return firmware.calendar
        ? 'calendar'
        : firmware.nativeIndex
          ? 'index'
          : firmware.multiple
            ? 'multiple'
            : playbackPhoto() && nativeDialog()
              ? 'delete'
              : playbackPhoto() && firmware.enlarged
                ? 'zoom'
                : undefined;
    }),
  );
  const deleting = createMemo(on(frameCount, () => firmware.deleting));
  const ready = createMemo(() => fwStatus.phase === 'ready');
  const canCancelBoot = createMemo(
    () => fwStatus.phase === 'booting' && fwStatus.elapsedSec >= 15 && firmware.canCancelBoot,
  );
  const booting = createMemo(() => fwStatus.phase === 'loading' || fwStatus.phase === 'booting');
  const screenSelected = createMemo(() =>
    ['lcd', 'playback', 'menu-btn', 'control-wheel', 'rear-fn', 'c1', 'c2', 'af-on'].includes(selectedPart()),
  );
  const lens = createMemo(() => LENS_SPECS[optics().lensId]);
  const inspectingRear = createMemo(() => focus().part === 'rear-mount' && !explode());
  const inspectingGlass = createMemo(() => focus().part === 'glass' && !explode() && lensAttached());
  const inspectLens = (part: 'iris' | 'glass' | 'click-switch' | 'rear-mount' | 'fe40g') => {
    setExplode(false);
    setView(part === 'fe40g' ? 'side' : 'front');
    setFocus({ part });
    setZoom(1);
  };

  const scene = createMemo<SceneState>(() => {
    const part = cardOpen() ? selectedPart() : '';
    const focused = focus().part;
    const detail = part === 'fe40g' && isLensDetail(focused) ? focused : undefined;
    const home = CAMERA_PARTS.find((spec) => spec.id === part)?.defaultView ?? 'front';
    return {
      part,
      detail,
      view: detail || view() === home ? undefined : view(),
      lens: lensAttached() ? optics().lensId : capped() ? 'cap' : 'none',
      look: threeStyle() === 'lineart' ? 'lineart' : colorway(),
      explode: explode(),
    };
  });
  const openScene = (next: SceneState) =>
    batch(() => {
      if (next.lens === 'cap' || next.lens === 'none') setMount(next.lens === 'cap' ? 'cap' : 'empty');
      else if (next.lens !== scene().lens) handleSelectLens(next.lens);
      setThreeStyle(next.look === 'lineart' ? 'lineart' : 'studio');
      if (next.look !== 'lineart') setColorway(next.look);
      if (next.part) handleSelectPart(next.part);
      else {
        closeCard();
        showView('front');
      }
      if (next.detail) inspectLens(next.detail);
      else if (next.view) showView(next.view);
      setExplode(next.explode);
    });
  untrack(() => {
    if (writeScene(readScene(location.search), '')) openScene(readScene(location.search));
  });
  const onPopState = () => openScene(readScene(location.search));
  window.addEventListener('popstate', onPopState);
  onCleanup(() => window.removeEventListener('popstate', onPopState));
  // One action can set several signals, so write the address after it settles.
  // Opening another part adds a history step. Other changes update the current one.
  let linkQueued = false;
  createEffect(
    on(scene, () => {
      if (linkQueued) return;
      linkQueued = true;
      queueMicrotask(() => {
        linkQueued = false;
        const next = untrack(scene);
        const search = writeScene(next, location.search);
        if (search === writeScene(readScene(location.search), location.search)) return;
        const url = location.pathname + search + location.hash;
        if (next.part === readScene(location.search).part) history.replaceState(null, '', url);
        else history.pushState(null, '', url);
      });
    }),
  );

  return (
    <main
      class="showcase"
      onClick={(event) => {
        if (
          event.detail &&
          event.target instanceof HTMLButtonElement &&
          event.target.closest('.manual-controls')
        ) {
          event.target.blur();
        }
      }}
    >
      <div class="canvas-wrap" style={{ '--inset-right': `${insets().right}px` }}>
        {statusText() && (
          <div role="status" class="camera-notice">
            {statusText()}
          </div>
        )}
        {screenSelected() && !explode() && (playbackPhoto() || ready()) && (
          <div
            class="model-actions"
            role="group"
            aria-label={tr(tr('机背操作', 'Rear controls'), 'Rear controls')}
            onClick={(e) => {
              // Keep Enter and Space available to the firmware after a pointer click.
              if (e.detail && e.target instanceof HTMLButtonElement) e.target.blur();
            }}
          >
            <Show
              when={playbackPhoto()}
              keyed
              fallback={
                <>
                  <button
                    onClick={() => {
                      void firmware.openShootingHUD();
                    }}
                  >
                    {tr('取景', 'Live view')}
                  </button>
                  <button
                    onClick={() => {
                      void firmware.openMainMenu();
                    }}
                  >
                    {tr('主菜单', 'Main menu')}
                  </button>
                  <button
                    disabled={shutterBusy() && !counting()}
                    onClick={() => handleBodySendKey(SONY_KEY.SHUTTER, 'SHUTTER')}
                  >
                    {tr('快门', 'Shutter')}
                  </button>
                  <button onClick={() => handleBodySendKey(SONY_KEY.PLAY, 'PLAY')}>
                    {tr('回放', 'Playback')}
                  </button>
                </>
              }
            >
              {(photo) =>
                menuPlayback() || nativeDialog() || deleting() ? null : confirmDelete() ? (
                  <>
                    <button onClick={() => setConfirmDelete(false)}>{tr('取消', 'Cancel')}</button>
                    <button onClick={() => handleDeletePhoto(photo.id)}>{tr('确认删除', 'Delete')}</button>
                  </>
                ) : (
                  <>
                    <button
                      onClick={() => browsePhotos(-1)}
                      aria-label={tr(tr('上一张', 'Previous photo'), 'Previous photo')}
                    >
                      ‹
                    </button>
                    <span>
                      {galleryPreview() ? `${playbackIndex() + 1} / ${photos().length}` : photo.filename}
                    </span>
                    <button
                      onClick={() => browsePhotos(1)}
                      aria-label={tr(tr('下一张', 'Next photo'), 'Next photo')}
                    >
                      ›
                    </button>
                    <MediaDownload photo={photo} />
                    <button onClick={() => setPlaybackPhoto(null)}>{tr('退出回放', 'Exit playback')}</button>
                  </>
                )
              }
            </Show>
          </div>
        )}
        {selectedPart() === 'fe40g' && (lensAttached() || inspectingRear()) && (
          <div class="model-actions" role="group" aria-label={tr(tr('镜头视角', 'Lens views'), 'Lens views')}>
            <button onClick={() => inspectLens('fe40g')}>{tr('镜身', 'Barrel')}</button>
            <button
              aria-pressed={inspectingRear()}
              onClick={() => inspectLens(inspectingRear() ? 'fe40g' : 'rear-mount')}
            >
              {inspectingRear() ? tr('返回机身', 'Back to body') : tr('镜头后卡口', 'Rear mount')}
            </button>
            {lensAttached() && (
              <>
                <button
                  aria-pressed={inspectingGlass()}
                  onClick={() => inspectLens(inspectingGlass() ? 'fe40g' : 'glass')}
                >
                  {tr('镜组分解', 'Glass section')}
                </button>
                <button
                  aria-pressed={focus().part === 'iris' && !explode()}
                  onClick={() => inspectLens('iris')}
                >
                  {tr(`正视光圈 · ${lens().blades} 片`, `Iris · ${lens().blades} blades`)}
                </button>
              </>
            )}
          </div>
        )}
        {selectedPart() === 'sensor' && !lensAttached() && !capped() && (
          <div
            class="model-actions"
            role="group"
            aria-label={tr(tr('传感器演示', 'Sensor demos'), 'Sensor demos')}
          >
            <button onClick={() => setSensorPulse({ kind: 'curtain' })}>
              {tr('后帘慢放', 'Slow rear curtain')}
            </button>
            <button onClick={() => setSensorPulse({ kind: 'stabilize' })}>
              {tr('防抖演示', 'Stabilization')}
            </button>
          </div>
        )}
        {selectedPart() === 'battery-base' &&
          bays()['battery-base']?.open &&
          !!bays()['battery-base']?.items.length && (
            <div
              class="model-actions"
              role="group"
              aria-label={tr(tr('电池操作', 'Battery actions'), 'Battery actions')}
            >
              {bays()['battery-base']?.items.includes('removed') ? (
                <button onClick={() => operateBay('battery-base', 'battery')}>
                  {tr('放回电池', 'Insert battery')}
                </button>
              ) : (
                <button onClick={() => operateBay('battery-base', 'removed')}>
                  {tr('取出电池', 'Remove battery')}
                </button>
              )}
            </div>
          )}
        <A7C2ThreeViewport
          insets={insets()}
          cardBusy={cardBusy()}
          sensorPulse={sensorPulse()}
          focus={focus()}
          view={view()}
          zoom={zoom()}
          selectedPart={selectedPart()}
          capped={capped()}
          onToggleCap={handleToggleCap}
          lensAttached={lensAttached()}
          lensId={optics().lensId}
          shoeCapRemoved={shoeCapRemoved()}
          onToggleShoeCap={toggleShoeCap}
          explode={explode()}
          showCallouts={showCallouts()}
          renderStyle={threeStyle()}
          colorway={colorway()}
          lcdPose={lcdPose()}
          powerOn={ready() || booting()}
          boot={booting() ? fwStatus.boot : undefined}
          exposureMode={optics().mode}
          evComp={optics().evComp}
          lastKeyPulse={lastKeyPulse()}
          firmwareCanvas={comp}
          onLcdReady={(refresh) => {
            refreshLcd = refresh;
          }}
          onSelectPart={handleSelectPart}
          onTogglePower={() => {
            viewfinder.playDialClick(1, 'switch');
            handlePower();
          }}
          onToggleLens={capped() ? handleToggleCap : handleToggleLensMount}
          onCycleLcdPose={handleCycleLcdPose}
          onLcdPose={setLcdPose}
          bays={bays()}
          lensControls={lensControls}
          bodyControls={{
            ...bodyControls,
            proximity: ready() ? !!(routes() & 128) : bodyControls.proximity,
          }}
          onBay={operateBay}
          optics={optics()}
          onAperture={(delta) => turnDial('front', delta)}
          onShutterSpeed={(delta) => turnDial('rear', delta)}
          playbackIndex={playbackIndex()}
          playbackMode={playbackMode()}
          photoCount={photos().length}
          onControlWheel={(delta) => turnDial('wheel', delta)}
          onCycleMode={handleCycleMode}
          onStepEv={(delta) => turnDial('top', delta)}
          onPanelDown={handlePanelDown}
          onLcdTouchUv={handleLcdTouchUv}
          onButtonClick={() => viewfinder.playDialClick(1, 'button')}
          onPressKey={handleBodyPress}
          onSendKey={handleBodySendKey}
        />
      </div>

      <header class="stage-header">
        <div class="stage-brand">
          <h1>α7C II</h1>
          <span>{tr('非官方项目', 'Unofficial project')}</span>
        </div>
        <nav aria-label={tr(tr('项目信息', 'Project information'), 'Project information')}>
          <button lang={tr('en', 'zh-CN')} onClick={toggleLocale}>
            {tr('English', '中文')}
          </button>
          <button popovertarget="about">{tr('关于', 'About')}</button>
          <a href="https://github.com/hyoban/a7c2-in-browser" target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
        </nav>
        <section
          popover="auto"
          id="about"
          class="camera-popover"
          aria-label={tr(tr('关于', 'About'), 'About')}
        >
          <header>
            <strong>{tr('关于这台相机', 'About this camera')}</strong>
            <button
              popovertarget="about"
              popovertargetaction="hide"
              aria-label={tr(tr('关闭关于', 'Close about'), 'Close about')}
            >
              <CloseIcon />
            </button>
          </header>
          <p>
            {tr(
              '可以拆解和操作的 α7C II 3D 模型。开机后，浏览器会运行 ILCE-7CM2 2.01 固件。',
              'A 3D α7C II that you can operate and take apart. When you turn it on, your browser runs the ILCE-7CM2 2.01 firmware.',
            )}
          </p>
          <p>
            {tr(
              '设置和照片只保存在此浏览器中。本项目与 Sony 无关，未获其授权或认可。',
              'Settings and photos stay in this browser. This project is not affiliated with, authorized by or endorsed by Sony.',
            )}
          </p>
          <dl class="credits">
            <dt>{tr('交互与建模参考', 'Interaction and modeling')}</dt>
            <dd>
              <a
                href="https://camera.pengzhe.ng/a7r2/parts/shoe-cap"
                target="_blank"
                rel="noopener noreferrer"
              >
                pengzhe.ng
              </a>
            </dd>
            <dt>{tr('浏览器中的 Linux', 'Linux in the browser')}</dt>
            <dd>
              <a href="https://github.com/pithings/unkernel" target="_blank" rel="noopener noreferrer">
                unkernel
              </a>
            </dd>
            <dt>{tr('固件运行研究', 'Firmware research')}</dt>
            <dd>
              <a href="https://github.com/chocotan/a7c2-qemu" target="_blank" rel="noopener noreferrer">
                a7c2-qemu
              </a>
            </dd>
          </dl>
        </section>
      </header>

      <div class="toolbar" role="group" aria-label={tr(tr('相机工具栏', 'Camera toolbar'), 'Camera toolbar')}>
        <button popovertarget="view-options">
          {tr('视角', 'View')}
          <ChevronIcon />
        </button>
        <section
          popover="auto"
          id="view-options"
          class="camera-popover"
          aria-label={tr(tr('视角选项', 'View options'), 'View options')}
        >
          <div class="segmented" role="group" aria-label={tr(tr('机位', 'Camera angle'), 'Camera angle')}>
            {VIEW_TABS.map((tab) => (
              <button aria-pressed={view() === tab.id} onClick={() => showView(tab.id)}>
                {say(tab.label)}
              </button>
            ))}
          </div>
          <div class="option-row">
            <span>{tr('缩放', 'Zoom')}</span>
            <div class="segmented" role="group" aria-label={tr(tr('缩放', 'Zoom'), 'Zoom')}>
              {([1, 1.5, 2] as const).map((z) => (
                <button aria-pressed={zoom() === z} onClick={() => setZoom(z)}>
                  {z}×
                </button>
              ))}
            </div>
          </div>
          <div class="option-row">
            <span>{tr('翻折屏', 'Screen')}</span>
            <button onClick={handleCycleLcdPose}>
              {!lcdPose().open
                ? tr('收起', 'Closed')
                : lcdPose().open === 176 && !lcdPose().swivel
                  ? tr('自拍翻转', 'Selfie')
                  : tr(tr('侧翻', 'Side'), 'Side') + ` ${lcdPose().open}°`}
            </button>
          </div>
          <label class="option-row">
            {tr('分解机身', 'Exploded view')}
            <input
              type="checkbox"
              role="switch"
              checked={explode()}
              onChange={(e) => setExplode(e.currentTarget.checked)}
            />
          </label>
        </section>
        <button popovertarget="look-options">
          {tr('外观', 'Look')}
          <ChevronIcon />
        </button>
        <section
          popover="auto"
          id="look-options"
          class="camera-popover"
          aria-label={tr(tr('外观选项', 'Look options'), 'Look options')}
        >
          <div class="option-row">
            <span>{tr('画面', 'Style')}</span>
            <div
              class="segmented"
              role="group"
              aria-label={tr(tr('画面风格', 'Rendering style'), 'Rendering style')}
            >
              <button aria-pressed={threeStyle() === 'lineart'} onClick={() => setThreeStyle('lineart')}>
                {tr('线稿', 'Line art')}
              </button>
              <button aria-pressed={threeStyle() === 'studio'} onClick={() => setThreeStyle('studio')}>
                {tr('金属', 'Metal')}
              </button>
            </div>
          </div>
          <div class="option-row">
            <span>{tr('机身', 'Body')}</span>
            <div class="segmented" role="group" aria-label={tr(tr('机身配色', 'Body color'), 'Body color')}>
              {(['silver', 'black'] as const).map((color) => (
                <button
                  aria-pressed={threeStyle() === 'studio' && colorway() === color}
                  onClick={() => {
                    setColorway(color);
                    setThreeStyle('studio');
                  }}
                >
                  {color === 'silver' ? tr('银黑', 'Silver') : tr('纯黑', 'Black')}
                </button>
              ))}
            </div>
          </div>
          <label class="option-row">
            {tr('部件标注', 'Part labels')}
            <input
              type="checkbox"
              role="switch"
              checked={showCallouts()}
              onChange={(e) => setShowCallouts(e.currentTarget.checked)}
            />
          </label>
        </section>
        <label class="select-trigger">
          {tr('镜头', 'Lens')}
          <span class="wide-only">
            {lensAttached()
              ? lens().shortName
              : capped()
                ? tr('机身盖', 'Body cap')
                : tr('仅机身', 'Body only')}
          </span>
          <ChevronIcon />
          <select
            aria-label={tr(tr('选择镜头', 'Choose a lens'), 'Choose a lens')}
            value={lensAttached() ? lens().id : mount()}
            onChange={(e) => {
              const value = e.target.value;
              if (value === 'filter' || value === 'hood' || value === 'reverse-hood' || value === 'inspect') {
                e.currentTarget.value = lens().id;
                if (value === 'reverse-hood') lensControls.flipHood();
                else if (value !== 'inspect') lensControls.toggleAccessory(value);
                setSelectedPart('fe40g');
                setCardOpen(true);
                if (value === 'inspect' || inspectingRear() || inspectingGlass()) inspectLens('fe40g');
              } else if (value === 'cap' || value === 'empty') {
                setMount(value);
                const part = value === 'cap' ? 'body-cap' : 'e-mount';
                setCardOpen(false);
                setSelectedPart(part);
                setFocus({ part });
                setView('front');
              } else {
                handleSelectLens(value as LensId);
                setSelectedPart('fe40g');
                setCardOpen(true);
                inspectLens('fe40g');
              }
            }}
          >
            {Object.values(LENS_SPECS).map((spec) => (
              <option value={spec.id}>{spec.shortName}</option>
            ))}
            <option value="empty">{tr('仅机身', 'Body only')}</option>
            <option value="cap">{tr('机身盖', 'Body cap')}</option>
            {lensAttached() && (
              <optgroup label={tr(tr('当前镜头', 'Current lens'), 'Current lens')}>
                <option value="inspect">{tr('查看镜身', 'View barrel')}</option>
                <option value="filter">
                  {lensControls.accessories.filter ? tr('卸下', 'Remove') : tr('装上', 'Attach')} Ø
                  {lens().filterMm} {tr('滤镜', 'filter')}
                </option>
                <option value="hood">
                  {lensControls.accessories.hood ? tr('卸下', 'Remove') : tr('装上', 'Attach')}{' '}
                  {lens().suppliedHood ? lens().suppliedHood + ' ' : ''}
                  {tr(tr('遮光罩', 'Lens hood'), 'hood')}
                </option>
                {lens().suppliedHood && (
                  <option value="reverse-hood">
                    {lensControls.accessories.reversed
                      ? tr('正装遮光罩', 'Mount hood forward')
                      : tr('反装遮光罩收纳', 'Reverse hood for storage')}
                  </option>
                )}
              </optgroup>
            )}
          </select>
        </label>
        <label class="select-trigger part-picker">
          {tr('零件', 'Parts')}
          <ChevronIcon />
          <select
            aria-label={tr(tr('选择零件', 'Choose a part'), 'Choose a part')}
            value={selectedPart()}
            onChange={(e) => handleSelectPart(e.target.value)}
          >
            <option value="" disabled>
              {tr('选择零件', 'Choose a part')}
            </option>
            {groupedParts.map(({ label, items }) => (
              <optgroup label={say(label)}>
                {items.map((p) => (
                  <option value={p.id}>{p.id === 'fe40g' ? lens().name : p.name}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <span class="toolbar-divider" />
        <CameraTools
          status={fwStatus}
          optics={optics()}
          webcamOn={webcamOn()}
          onToggleWebcam={handleToggleWebcam}
          onLevel={(patch) => updateOptics(patch)}
          onReset={() => {
            cancelShooting();
            recorder?.stop();
            setPlaybackPhoto(null);
            viewfinder.setPaused(true);
            void firmware
              .resetFactoryNvram()
              .catch(() => inform(tr('重置失败，未清除设置', 'Reset failed. Your settings were kept')));
          }}
          onExport={handleExportBackup}
          onTrace={() =>
            download(new Blob([firmware.inputTrace().join('\n')], { type: 'text/plain' }), 'camera-trace.txt')
          }
          onImport={handleImportBackupFile}
          inserted={inserted()}
          charge={battery() ? charge() : null}
          charging={usb()}
          recording={recording()}
          stopRecording={() => void toggleRecording()}
          recoverable={recoverable()}
          retry={(item) => {
            if (!ready() || !powered() || !inserted())
              return inform(tr('请先开机并插入存储卡', 'Turn the camera on and insert the card first'));
            if (pendingWrite || captureLock || recorder)
              return inform(tr('请等待拍摄完成', 'Wait for the current shot to finish'));
            void saveMedia(item);
          }}
          photos={photos()}
          current={playbackPhoto()?.id}
          onPlay={(photo) => void openPhoto(photo)}
          onRate={(ids, rating) => {
            if (firmware.editingStill || nativeDialog() || firmware.deleting || pendingWrite || cardBusy())
              return inform(tr('请等待当前操作结束', 'Wait for the current action to finish'));
            setPhotos((prev) =>
              prev.map((photo) =>
                ids.has(photo.id) && !photo.video && (!photo.rawOnly || photo.negativeFormat)
                  ? { ...photo, rating }
                  : photo,
              ),
            );
            if (playbackPhoto() && ids.has(playbackPhoto()!.id)) setPlaybackPhoto(null);
          }}
          onDelete={handleDeletePhoto}
          onClear={handleClearPhotos}
          onImportPhoto={handleImportJpgFile}
        />
        <button
          class={`power-btn ${ready() ? 'on' : booting() ? 'booting' : ''}`}
          disabled={booting() && !canCancelBoot()}
          title={fwStatus.phase === 'idle' ? undefined : say(fwStatus.message)}
          onClick={(e) => {
            if (e.detail) e.currentTarget.blur();
            handlePower();
          }}
        >
          {ready() ? (
            tr('关机', compact() ? 'Off' : 'Power off')
          ) : canCancelBoot() ? (
            <>
              {tr(tr('取消', 'Cancel'), 'Cancel')}
              <span class="wide-only">{tr('启动', 'start')}</span>
            </>
          ) : booting() ? (
            <>
              <span class="wide-only">{tr('启动中', 'Starting')}</span>
              {fwStatus.elapsedSec}s
            </>
          ) : fwStatus.phase === 'error' ? (
            <>
              <span class="wide-only">{tr('启动失败 ·', 'Start failed ·')}</span>
              {tr('重试', 'Retry')}
            </>
          ) : (
            tr('开机', compact() ? 'On' : 'Power on')
          )}
        </button>
      </div>

      <section
        class="part-card"
        aria-label={tr(tr('零件详情', 'Part details'), 'Part details')}
        hidden={!cardOpen()}
        ref={(el) => {
          const observer = new ResizeObserver(() => setCardHeight(el.offsetHeight));
          observer.observe(el);
          onCleanup(() => observer.disconnect());
        }}
      >
        <PartsPanel
          optics={optics()}
          lensControls={lensControls}
          onStepAperture={lensControls.turnRing}
          lcdPose={lcdPose()}
          onLcdPose={setLcdPose}
          inspectingRear={inspectingRear()}
          inspectingGlass={inspectingGlass()}
          onInspectLens={inspectLens}
          bays={bays()}
          bodyControls={bodyControls}
          onBay={operateBay}
          capped={capped()}
          onToggleCap={handleToggleCap}
          lens={lens()}
          selectedPart={selectedPart()}
          shoeCapRemoved={shoeCapRemoved()}
          lensAttached={lensAttached()}
          onClose={closeCard}
          onToggleShoeCap={toggleShoeCap}
          onToggleLens={handleToggleLensMount}
        >
          <ExternalDevices
            routes={routes()}
            bays={bays()}
            selected={selectedPart()}
            enabled={ready() && powered()}
            recording={recording()}
            lcd={comp}
            mic={microphone}
          />
        </PartsPanel>
      </section>
    </main>
  );
}
