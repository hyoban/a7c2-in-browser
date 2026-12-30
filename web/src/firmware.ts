import { arwPreview, negativeName } from './sensorRaw';
import { touchFocusVisible } from './focus';
import { checkedOnScreen, thumbnailPixels, indexFocus, indexTouch } from './photoIndex';
import { fatTimestamp, cardName, stillPath, formattedIds } from './sdImage';
import {
  panelContact,
  hardwareLine,
  type Hardware,
  dispatchedInput,
  UI_EVENT,
  dialEvent,
  encoderEvents,
  inputLine,
  type Encoder,
} from './cameraInput';
import { cameraSettings, type CameraSettings } from './cameraSettings';
import type { CapturedPhoto } from './viewfinder';
import {
  audioLevelKey,
  blankFnSelection,
  creativeAdjustKey,
  creativeLookKey,
  fnDetailKey,
  fnTouchKey,
  guideKey,
  languageSelection,
  touchKey,
  whiteBalanceKey,
  whiteBalanceShiftKey,
} from './lcdTouch';
import type { KernelInstance, MemoryFs } from 'unkernel/web';
import type { CameraHostFs } from './guestRuntime';
import { SONY_KEY } from './constants/sonyKeys';
import { BACKUP_BYTES, clearNvram, loadNvram, saveNvram } from './nvram';
import { BOOT_STEPS, bootPercent, type BootProgress, type ReportProgress } from './bootProgress';
import { say, tr, type Copy } from './i18n';

const LANGUAGE = 0x12d;
const LIVE_VIEW = 0x343;
const NO_CARD = 0x44d;
const EMPTY_PLAYBACK = 0x8f;
const PLAYBACK = 0x345;
const STILL_SCREENS = new Set([0x23, 0x26, 0x28]);
const FN_GRID = 0xc2;
// 2.01 uses the same left selection strip for regular values, white
// balance, zebra level and Creative Look. Audio level has separate +/- keys.
const FN_VALUES = 0xd4;
const WHITE_BALANCE = 0xd6;
const CREATIVE_LOOK = 0xd9;
const GUIDE = 0x253;
const fnPages = new Map<
  number,
  (data: Uint8ClampedArray, x: number, y: number) => number | { once: number } | undefined
>([
  [FN_GRID, fnTouchKey],
  [FN_VALUES, fnDetailKey],
  [WHITE_BALANCE, whiteBalanceKey],
  [0xd8, fnDetailKey],
  [CREATIVE_LOOK, creativeLookKey],
  [0xf4, audioLevelKey],
  [0x102, whiteBalanceShiftKey],
  [0xda, creativeAdjustKey],
  [GUIDE, guideKey],
]);

type FirmwarePhase = 'idle' | 'loading' | 'booting' | 'ready' | 'error';
type NvramState = 'factory' | 'restored' | 'saved';

export interface FirmwareStatus {
  phase: FirmwarePhase;
  message: Copy;
  /** Meaningful only while loading or booting. */
  boot: BootProgress;
  nonzeroPixels: number;
  frameCount: number;
  elapsedSec: number;
  nvramState: NvramState;
  nvramWrites: number;
  logs: string[];
}

export class SonyA7C2Firmware {
  private vm: KernelInstance | null = null;
  private hostFs: CameraHostFs | null = null;
  private keyQueueLines: string[] = [];
  private card?: MemoryFs;
  private screenId = 0;
  private nextScreen = 0;
  public onLeaveLive?: () => void;
  private screenSince = 0;
  // A restored camera can wait for its mode switch in empty playback
  // before the display worker produces a single visible pixel.
  public get waitingForModeDial() {
    return (
      this.status.phase === 'booting' &&
      this.setupComplete &&
      (this.emptyPlayback || (this.screenId === NO_CARD && !this.cardInserted)) &&
      performance.now() - this.screenSince > 1500
    );
  }
  public get canCancelBoot() {
    return this.status.phase === 'booting' && this.rafId != null && this.status.elapsedSec >= 15;
  }
  private guideParent = 0;
  private cardInserted = true;
  private readonly files = new Map<string, string>();
  private readonly mirrored = new Map<string, string>();
  private pendingFile?: { seq: number; path: string; id?: string };
  private stillJob?: {
    seq: number;
    request: Uint8Array;
    image?: Uint8Array;
    finish: (result: number[]) => void;
  };
  private sdSeq = 0;
  private awaitingIndex = 0;
  private readonly cardTimes = new Map<string, string>();
  private sdCommand = '0 in';
  private readonly failedFiles = new Set<string>();
  private deletionTargets = new Set<string>();
  public readonly checked = new Set<string>();
  public currentStill?: { id: string; image: HTMLImageElement };
  public get emptyPlayback() {
    return this.screenId === EMPTY_PLAYBACK;
  }
  public get calendar() {
    return this.screenId === 0x22;
  }
  public get nativeIndex() {
    return this.calendar || this.screenId === 0x19 || this.screenId === 0x1b;
  }
  public get editingStill() {
    return [0x4c, 0x36, 0x3c, 0x40].includes(this.screenId);
  }
  public get multiple() {
    return this.screenId === 0x54;
  }
  public get canIndex() {
    return STILL_SCREENS.has(this.screenId) || this.editingStill || this.multiple || this.screenId === 0x177;
  }
  private readonly heifPreviews = new Map<string, string>();
  private readonly protectedIds = new Set<string>();
  private readonly ratings = new Map<string, number>();
  private cardRevision = 0;
  public onFormatted?: (ids: ReadonlySet<string>) => void;
  public onRating?: (id: string, stars: number) => void;
  public onProtection?: (id: string, locked: boolean) => void;
  public onRemoved?: (id: string) => void;
  public get enlarged() {
    return this.screenId === 0x7c;
  }
  public get deleting() {
    return this.screenId === 0x294 || this.screenId === 0x26f;
  }
  public onPlayback?: (id: string, image: HTMLImageElement) => void;
  public get stillOverlay() {
    return this.canIndex || this.enlarged || this.deleting;
  }
  public onUnconfirmed?: (kind: 'format' | 'rating') => void;
  public get unavailableStill() {
    return this.screenId === 0x2a;
  }
  public onCardBusy?: (busy: boolean) => void;
  private heldHalf?: Promise<boolean>;
  private playbackExit?: { held: boolean };
  private navigationRelease?: number;
  private menuHalf?: { seq: number; accepted: boolean };
  private completingHalf?: Promise<boolean>;
  private releaseAfterFull = false;
  public onWriteFailure?: (path: string) => void;
  public onZoom?: (dx: number, dy: number, steps: number) => void;
  public onDial?: (name: Encoder, steps: number) => void;
  public onStartupSound?: (samples: DataView, volume: number) => void;
  public onFocus?: (event: number) => void;
  private readonly receipts = new Map<number, { expected: number; finish: (ok: boolean) => void }>();
  private readonly trace: string[] = [];
  private traceEvent(message: string) {
    this.trace.push(Math.round(performance.now()) + ' ' + message);
    if (this.trace.length > 256) this.trace.shift();
  }
  private lastSettings?: CameraSettings;
  private readSettings(bytes: Uint8Array) {
    const next = cameraSettings(bytes);
    const keys = Object.keys(next) as (keyof CameraSettings)[];
    const changes = keys.filter((k) => this.lastSettings?.[k] !== next[k]);
    if (changes.length) this.traceEvent('BK4 ' + changes.map((k) => k + '=' + next[k]).join(' '));
    if (this.lastSettings?.apsC !== next.apsC) this.telemetry('FRAME', Number(next.apsC));
    this.lastSettings = next;
    this.onSettings?.(next);
  }
  private services = '';
  public inputTrace() {
    return this.services
      ? ['Guest service counts (1 s sample)', this.services, ...this.trace]
      : this.trace.slice();
  }

  public onSettings?: (settings: CameraSettings) => void;
  public get activeScreen() {
    return this.screenId;
  }
  public get inPlayback() {
    return (
      this.nativeIndex ||
      this.screenId === EMPTY_PLAYBACK ||
      this.unavailableStill ||
      this.screenId === PLAYBACK ||
      this.stillOverlay ||
      this.screenId === NO_CARD
    );
  }

  // Wait until the native index is available before leaving startup playback.
  public get readyForModeDial() {
    return (
      this.live ||
      (this.setupComplete && this.inPlayback && (this.screenId !== NO_CARD || !this.cardInserted))
    );
  }
  public get live() {
    return this.status.phase === 'ready' && this.hasTransparentPixels && this.screenId === LIVE_VIEW;
  }

  // The guest polls these lines in sequence order. A burst of dial updates
  // must never evict a pending lens or imager notification.
  private telemetryLines = new Map<string, string>();
  private telemetry(kind: 'EXP' | 'LENS' | 'FRAME', ...fields: (string | number)[]) {
    this.telemetryLines.delete(kind);
    this.telemetryLines.set(kind, [++this.telSeq, kind, ...fields].join(' '));
  }
  private telSeq = 0;
  private rafId: number | null = null;
  private keySeq = 0;
  private startTime = 0;
  private frameCount = 0;
  private lastChecksum = -1;
  private status: FirmwareStatus = {
    phase: 'idle',
    message: [
      '准备就绪 — 点击启动 Sony α7C II 真机固件',
      'Ready — click to start the real Sony α7C II firmware',
    ],
    boot: { step: 0 },
    nonzeroPixels: 0,
    frameCount: 0,
    elapsedSec: 0,
    nvramState: 'factory',
    nvramWrites: 0,
    logs: [],
  };
  private listeners = new Set<(s: FirmwareStatus) => void>();
  private onFrameCallback: (() => void) | null = null;
  private setupComplete = false;
  private guideSeen = false;
  private backupFailed = false;
  private pendingSave = Promise.resolve();
  private lastSavedNvramSeq = 0;
  private lastNvramCheckMs = 0;
  private currentBackupBytes: Uint8Array | null = null;

  public readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly imgData: ImageData;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.syncCard(true, []);
    this.canvas.width = 640;
    this.canvas.height = 480;
    this.ctx = this.canvas.getContext('2d')!;
    this.imgData = this.ctx.createImageData(640, 480);
    this.drawBootSplash('SONY α7C II', 'ILCE-7CM2 Ver. 2.01 · unkernel.wasm', [
      '点击屏幕或下方按钮开机',
      'Tap the screen or the button below to power on',
    ]);
  }

  private splash?: [title: string, sub: string, hint: Copy, boot?: BootProgress];
  /** Redraw the last splash after a language change, unless the firmware owns the screen. */
  public refreshSplash() {
    if (this.splash && this.status.phase !== 'ready' && !this.status.frameCount)
      this.drawBootSplash(...this.splash);
  }

  public drawBootSplash(title: string, sub: string, hint: Copy, boot?: BootProgress) {
    this.splash = [title, sub, hint, boot];
    const ctx = this.ctx;
    ctx.fillStyle = '#090a0d';
    ctx.fillRect(0, 0, 640, 480);

    // Subtle viewfinder grid
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(213, 0);
    ctx.lineTo(213, 480);
    ctx.moveTo(426, 0);
    ctx.lineTo(426, 480);
    ctx.moveTo(0, 160);
    ctx.lineTo(640, 160);
    ctx.moveTo(0, 320);
    ctx.lineTo(640, 320);
    ctx.stroke();

    // Sony Alpha orange accent line
    ctx.fillStyle = '#e56a1f';
    if (boot) {
      // One segment for each startup step. The current one fills as far as it is measured.
      BOOT_STEPS.forEach((_, index) => {
        const x = 212 + index * 74;
        const share = index < boot.step ? 1 : index === boot.step ? (boot.percent ?? 0) / 100 : 0;
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(x, 177, 68, 4);
        ctx.fillStyle = '#e56a1f';
        ctx.fillRect(x, 177, 68 * share, 4);
      });
    } else ctx.fillRect(260, 178, 120, 3);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f3f4f6';
    ctx.font = '700 42px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(title, 320, 224);

    ctx.fillStyle = '#9ca3af';
    ctx.font = '500 18px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(sub, 320, 266);

    ctx.fillStyle = '#e56a1f';
    ctx.font = '500 16px -apple-system, sans-serif';
    ctx.fillText(say(hint), 320, 314);
    this.onFrameCallback?.();
  }

  public onFrame(cb: () => void) {
    this.onFrameCallback = cb;
  }

  public subscribe(fn: (s: FirmwareStatus) => void): () => void {
    this.listeners.add(fn);
    fn(this.status);
    return () => this.listeners.delete(fn);
  }

  private emit(patch: Partial<FirmwareStatus>) {
    this.status = { ...this.status, ...patch };
    for (const fn of this.listeners) fn(this.status);
  }

  private log(line: string) {
    const next = [...this.status.logs.slice(-60), line];
    this.emit({ logs: next });
  }

  private bootClock?: number;
  private setBoot(boot: BootProgress) {
    this.emit({ boot });
    this.drawBoot();
  }
  private drawBoot() {
    const { boot, elapsedSec } = this.status;
    const [zh, en] = [0, 1].map((language) => {
      const name = BOOT_STEPS[boot.step];
      return (typeof name === 'string' ? name : name[language]) + bootPercent(boot);
    });
    this.drawBootSplash('SONY α7C II', `ILCE-7CM2 Ver. 2.01 · ${elapsedSec} s`, [zh, en], boot);
  }
  // The camera system loads in the background from the first step on.
  private systemPercent?: number;
  private bootReporter(step: number): ReportProgress {
    const started = this.startTime;
    return (done, total) => {
      const percent = Math.min(100, Math.floor((100 * done) / total));
      // A cancelled start can still finish its downloads.
      if (started !== this.startTime || this.bootClock === undefined) return;
      if (step === 2) this.systemPercent = percent;
      const { boot } = this.status;
      if (boot.step === step && boot.percent !== percent) this.setBoot({ step, percent });
    };
  }
  private stopBootClock() {
    clearInterval(this.bootClock);
    this.bootClock = undefined;
  }

  public async boot(): Promise<void> {
    if (this.vm || this.status.phase === 'loading' || this.status.phase === 'booting') return;
    this.startTime = performance.now();
    this.traceEvent('boot requested');
    this.emit({
      phase: 'loading',
      elapsedSec: 0,
      message: [
        '正在加载固件分区与用户态桥接层…',
        'Loading the firmware partitions and the userspace bridge…',
      ],
      logs: [],
    });
    this.systemPercent = undefined;
    this.stopBootClock();
    this.bootClock = window.setInterval(() => {
      this.emit({ elapsedSec: Math.floor((performance.now() - this.startTime) / 1000) });
      this.drawBoot();
    }, 1000);
    this.setBoot({ step: 0, percent: 0 });

    try {
      this.log('[host] Opening lazy HTTP Range disks (nflasha7 + nflasha15)...');
      const [runtime, savedNvram] = await Promise.all([import('./guestRuntime'), loadNvram()]);
      const { createKernel, MemoryFs } = runtime;
      const card = (this.card = new MemoryFs());
      this.files.clear();
      this.syncCard(this.cardInserted, this.gallery);
      this.traceEvent('boot runtime loaded');
      this.log('[host] Fetching shim libraries...');
      const { hostFs, kernel, disks, backupBytes } = await runtime.prepareGuest(
        savedNvram?.backup,
        this.bootReporter(0),
        this.bootReporter(2),
      );
      this.currentBackupBytes = backupBytes;
      this.setupComplete = savedNvram?.setupComplete === true;
      this.guideSeen = this.setupComplete && savedNvram?.guideSeen === true;
      if (this.guideSeen) hostFs.writeFile('/guide_seen', '1');
      if (this.setupComplete) hostFs.writeFile('/setup_complete', '1');
      if (savedNvram) {
        this.log(`[host] Restored persistent NVRAM from IndexedDB (writes=${savedNvram.writeCount})`);
        this.emit({ nvramState: 'restored', nvramWrites: savedNvram.writeCount });
      } else {
        this.emit({ nvramState: 'factory', nvramWrites: 0 });
      }
      this.lastSavedNvramSeq = 0;
      this.lastNvramCheckMs = 0;
      this.attachGuestBridge(hostFs, card);
      this.failedFiles.clear();
      this.clearPlayback();
      this.mirrored.clear();
      this.awaitingIndex = 0;
      this.pendingFile = undefined;
      this.hostFs = hostFs;
      this.publishCard();
      this.keyQueueLines = [];
      this.telemetryLines.clear();
      this.telSeq = 0;
      this.lastSettings = undefined;
      this.readSettings(backupBytes);

      this.emit({
        phase: 'booting',
        message: [
          '正在启动 Linux 7.x WASM 内核与 Sony im.elf…',
          'Starting the Linux 7.x WASM kernel and Sony im.elf…',
        ],
      });
      this.setBoot({ step: 1 });
      this.log('[host] Starting unkernel.wasm (640x480 /dev/fb0)...');

      const vm = await createKernel({
        kernel,
        disks,
        display: { width: 640, height: 480 },
        mounts: {
          '/host': hostFs,
          '/card': card,
        },
      });
      this.vm = vm;
      this.traceEvent('boot kernel ready');

      await vm.exec('/bin/sh', ['-c', runtime.setupScript]);
      this.traceEvent('boot im.elf launched');
      this.log('[host] im.elf launched! Waiting for first real /dev/fb0 OSD frame...');
      this.setBoot({ step: 2, percent: this.systemPercent });

      this.startFrameLoop();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.destroy();
      this.log(`[error] ${msg}`);
      this.emit({ phase: 'error', message: [`启动失败: ${msg}`, `Start failed: ${msg}`] });
      this.drawBootSplash('BOOT ERROR', 'Check Chrome JSPI / COOP', msg.slice(0, 48));
    }
  }

  public hasTransparentPixels = false;

  // Each boot owns its receipts and decoder tokens. Ignore writes from an
  // old VM, including asynchronous replies that arrive after a restart.
  private attachGuestBridge(hostFs: CameraHostFs, card: MemoryFs) {
    // Computed files bypass the guest's one-second file cache. Keep the
    // recent commands so consecutive presses survive a single polling gap.
    this.services = '';
    hostFs.writeFile('/hardware', () => this.hardware);
    hostFs.writeFile('/clock', () =>
      String(Math.floor(Date.now() / 1000) - new Date().getTimezoneOffset() * 60),
    );
    hostFs.writeFile('/live_key_cmd', () => this.keyQueueLines.join('\n') + '\n');
    hostFs.writeFile('/telemetry_cmd', () => [...this.telemetryLines.values()].join('\n') + '\n');
    this.screenId = this.nextScreen = 0;
    const readyRevision = () =>
      !this.staged &&
      this.cardInserted &&
      !this.pendingFile &&
      !this.failedFiles.size &&
      formattedIds(this.files, this.mirrored)
        ? this.cardRevision
        : 0;
    // Match the guest write-back to a successful native confirmation in
    // this boot. Never apply a stale receipt to a replacement card.
    let edit: { kind: 'format' | 'rating'; revision: number; id?: string } | undefined;
    hostFs.writeFile('/sd_ready', () => String(readyRevision()));
    // Keep a dynamic guest file. Replacing a static file leaves cached
    // reads pointing at the first shot's descriptors.
    hostFs.writeFile('/still_image', () => this.stillJob?.image ?? new Uint8Array(0));
    hostFs.writeFile('/arw_request', () => this.stillJob?.request ?? new Uint8Array(0));
    hostFs.writeFile('/sd_cmd', () => (this.stillJob ? this.stillJob.seq + ' arw' : this.sdCommand));

    const handlers: Record<string, (text: string) => void> = {
      ...this.playbackHandlers(hostFs, card, readyRevision),
      // Coalesce guest screen writes for rendering, but never miss a
      // brief departure from live view between two animation frames.
      '/screen': (text) => {
        const id = Number(text);
        if (!id || id === this.nextScreen) return;
        const leftLive = this.nextScreen === LIVE_VIEW;
        this.nextScreen = id;
        if (leftLive) this.onLeaveLive?.();
      },
      '/service_counts': (text) => {
        this.services = text;
      },
      '/received': (text) => {
        if (text) this.traceEvent('queue #' + text);
      },
      '/service_stub': (text) => {
        if (text) this.traceEvent('stub ' + text);
      },
      '/device_state': (data) => {
        const [revision, routes] = data.split(' ').map(Number);
        if (revision === this.revision && Number.isInteger(routes)) {
          this.deviceReceipt = { revision, routes };
          this.traceEvent('devices ' + data);
          this.onDevices?.(routes);
        }
      },
      '/ui_event': (text) => {
        const action = dispatchedInput(text);
        if (!action) return;
        const { seq, event, before, after, result, inhibit = 0 } = action;
        this.traceEvent(
          `dispatch #${seq} 0x${event.toString(16)} ${before.toString(16)}→${after.toString(16)} rc=${result} cp=${inhibit.toString(16)}`,
        );
        if (event === UI_EVENT.ENTER && result === 0) {
          const format = (before === 0x15d && after === 0x29d) || (before === 0x15e && after === 0x26e);
          const rating = before === 0x40 && (after === 0x36 || after === 0x3c);
          if (format || rating) {
            const pending = (edit = {
              kind: format ? 'format' : 'rating',
              revision: readyRevision(),
              id: this.currentStill?.id,
            });
            setTimeout(
              () => {
                if (this.hostFs !== hostFs || edit !== pending) return;
                edit = undefined;
                this.onUnconfirmed?.(pending.kind);
              },
              format ? 30000 : 5000,
            );
          }
        }
        if (event === UI_EVENT.FULL || event === UI_EVENT.REC) {
          this.traceEvent('capture request #' + seq + ' dispatch=' + result + ' cp=' + inhibit.toString(16));
        }
        const live = before === LIVE_VIEW && after === LIVE_VIEW && result === 0;
        for (const [key, state] of this.switches) {
          if (state.seq !== seq || state.event !== event) continue;
          state.confirmed = result === 0;
          this.traceEvent(
            'switch ' +
              key.toString(16) +
              ' value=' +
              state.value +
              (state.confirmed ? ' dispatched' : ' rejected'),
          );
        }
        if (event === UI_EVENT.HALF && this.menuHalf?.seq === seq) {
          this.menuHalf.accepted = result === 0;
          this.resumeMenuHalf();
          return;
        }
        const wait = this.receipts.get(seq);
        if (wait && wait.expected === event) wait.finish(live);
        if (!result && before === 0x7c && after === before) {
          const dial = dialEvent(event);
          const dx = Number(event === 0x2010009) - Number(event === 0x2010006);
          const dy = Number(event === 0x2010003) - Number(event === 0x2010000);
          if (dx || dy || dial?.encoder === 'wheel') this.onZoom?.(dx, dy, dial?.steps ?? 0);
        }
        if (live) {
          const dial = dialEvent(event);
          if (dial) this.onDial?.(dial.encoder, dial.steps);
          if (
            event === UI_EVENT.HALF ||
            event === UI_EVENT.RELEASE ||
            event === UI_EVENT.AF_ON ||
            event === UI_EVENT.AF_OFF
          )
            this.onFocus?.(event);
        }
      },
      '/sd_rating': (text) => {
        const match = /^(\d+) (\d{1,6}) ([0-5])$/.exec(text);
        if (!match) return;
        const path = stillPath(Number(match[2]));
        const id = this.files.get(path);
        if (edit?.kind !== 'rating') return;
        const pending = edit;
        edit = undefined;
        if (
          !id ||
          pending.id !== id ||
          !pending.revision ||
          pending.revision !== Number(match[1]) ||
          pending.revision !== readyRevision() ||
          this.mirrored.get(path) !== id
        ) {
          this.onUnconfirmed?.('rating');
          return;
        }
        const stars = Number(match[3]);
        this.ratings.set(id, stars);
        this.traceEvent('SIDB rating ' + path + ' ' + stars);
        this.onRating?.(id, stars);
      },
      '/sd_format': (text) => {
        const [revision, result] = text.split(' ');
        if (!result || edit?.kind !== 'format') return;
        const pending = edit;
        edit = undefined;
        this.traceEvent('Fsys format ' + revision + ' ' + result);
        const ids = formattedIds(this.files, this.mirrored);
        if (
          !ids ||
          !pending.revision ||
          pending.revision !== Number(revision) ||
          pending.revision !== readyRevision() ||
          result !== 'ok'
        ) {
          this.onUnconfirmed?.('format');
          return;
        }
        this.clearPlayback();
        this.mirrored.clear();
        this.syncCard(true, []);
        this.onFormatted?.(ids);
      },
      '/sd_attr': (text) => {
        const match = /^(\d{1,6}) ([01])$/.exec(text);
        if (!match || !this.cardInserted) return;
        const path = stillPath(Number(match[1]));
        const id = this.mirrored.get(path);
        if (!id || this.files.get(path) !== id) return;
        this.traceEvent('Fsys protect ' + path + ' ' + match[2]);
        this.onProtection?.(id, match[2] === '1');
      },
      '/sd_removed': (number) => {
        if (!/^\d{1,6}$/.test(number)) return;
        const path = stillPath(Number(number));
        const id = this.mirrored.get(path);
        if (!id || this.files.get(path) !== id || !this.deletionTargets.delete(id)) return;
        this.checked.delete(id);
        this.mirrored.delete(path);
        this.traceEvent('Fsys remove ' + path);
        this.onRemoved?.(id);
      },
      '/sd_indexed': (ack) => {
        this.traceEvent('SIDB scan ' + ack);
        if (ack === this.awaitingIndex + ' ok') this.awaitingIndex = 0;
      },
      '/arw_ack': (ack) => {
        const [seq, ...result] = ack.split(' ').map(Number);
        if (this.stillJob?.seq === seq) this.stillJob.finish(result);
      },
      '/sd_ack': (ack) => {
        const op = this.pendingFile;
        if (!op || !ack.startsWith(op.seq + ' ')) return;
        this.pendingFile = undefined;
        this.traceEvent('Fsys ' + op.path + ' ' + ack);
        if (ack === op.seq + ' ok') {
          this.awaitingIndex = op.seq;
          if (op.id) this.mirrored.set(op.path, op.id);
          else this.mirrored.delete(op.path);
        } else {
          this.failedFiles.add(op.path);
          this.onWriteFailure?.(op.path);
          this.log('[sd] Firmware file sync failed: ' + op.path);
        }
        this.publishCard();
      },
    };
    let startupPlayed = false;
    hostFs.onChange((change) => {
      if (this.hostFs !== hostFs || change.type !== 'write') return;
      if (change.path === '/startup_pcm') {
        if (startupPlayed || this.stopping) return;
        const packet = hostFs.readFile(change.path);
        if (packet.length !== 8065 || !packet[0] || packet[0] > 7) return;
        startupPlayed = true;
        this.traceEvent('CP startup sound volume=' + packet[0]);
        this.onStartupSound?.(
          new DataView(packet.buffer, packet.byteOffset + 1, packet.length - 1),
          packet[0],
        );
        return;
      }
      const handler = handlers[change.path];
      if (handler) handler(hostFs.readText(change.path).trim());
    });
  }

  private playbackHandlers(hostFs: CameraHostFs, card: MemoryFs, readyRevision: () => number) {
    let latestStill = '';
    let decoded = '';
    hostFs.writeFile('/sd_decoded', () => decoded);
    let thumbnailToken = 0;
    // A computed file bypasses the guest's one-second page cache.
    // Publish the token and complete bitmap together for each request.
    let thumbnailReply = new Uint8Array();
    hostFs.writeFile('/thumb_reply', () => thumbnailReply);

    // HIF records have a browser preview. Only allocate a temporary JPEG
    // URL when the original data needs decoding.
    const decode = async (id: string, read: () => Uint8Array) => {
      const preview = this.heifPreviews.get(id);
      const image = new Image();
      const url = preview ?? URL.createObjectURL(new Blob([read().slice()], { type: 'image/jpeg' }));
      try {
        image.src = url;
        await image.decode();
        return image;
      } finally {
        if (preview == null) URL.revokeObjectURL(url);
      }
    };

    return {
      '/thumb_request': (text: string) => {
        const [token, number, size] = text.split(' ').map(Number);
        thumbnailToken = token;
        const path = stillPath(number);
        const id = this.files.get(path);
        const reply = (pixels?: Uint8Array) => {
          if (this.hostFs !== hostFs || thumbnailToken !== token) return;
          const bytes = new Uint8Array(4 + (pixels?.length ?? 0));
          new DataView(bytes.buffer).setUint32(0, token, true);
          if (pixels) bytes.set(pixels, 4);
          thumbnailReply = bytes;
        };
        if (!id || !this.cardInserted || this.mirrored.get(path) !== id) return reply();
        const raw = path.endsWith('.ARW');
        const bytes = raw ? this.gallery.find((photo) => photo.id === id)?.negative : card.readFile(path);
        if (!bytes || (!raw && bytes.length !== size)) return reply();
        // The selected still has already been decoded for full-screen playback.
        if (this.currentStill?.id === id) return reply(thumbnailPixels(this.currentStill.image));
        // For RAW the native decoder requests only the embedded JPEG.
        const preview = raw ? arwPreview(bytes) : bytes;
        if (!preview || (raw && size !== preview.length && size !== bytes.length)) return reply();
        void decode(id, () => preview)
          .then((image) => {
            reply(this.files.get(path) === id ? thumbnailPixels(image) : undefined);
          })
          .catch(() => reply());
      },
      '/sd_frame_id': (text: string) => {
        const [token, number] = text.split(' ');
        if (!number) return;
        latestStill = token;
        const path = stillPath(Number(number));
        const id = this.files.get(path);
        if (!id || this.mirrored.get(path) !== id || !this.cardInserted) {
          decoded = token + ' 0';
          return;
        }
        this.traceEvent('Fsys read ' + path);
        void decode(id, () => hostFs.readFile('/sd_frame.jpg'))
          .then((image) => {
            if (latestStill !== token || this.hostFs !== hostFs) return;
            if (!this.cardInserted || this.mirrored.get(path) !== id || this.files.get(path) !== id) {
              decoded = token + ' 0';
              return;
            }
            this.currentStill = { id, image };
            this.onPlayback?.(id, image);
            const stars = this.ratings.get(id);
            decoded = token + ' 1 ' + (stars ?? 0) + ' ' + (stars == null ? 0 : readyRevision());
          })
          .catch(() => {
            if (latestStill === token) decoded = token + ' 0';
          });
      },
    };
  }

  private startFrameLoop() {
    let lastPoll = 0;
    // Reuse the readback buffer. The display canvas has a separate buffer
    // because the compositor replaces chroma-key pixels with transparency.
    const pixels = new Uint8ClampedArray(this.imgData.data.length);
    let firstFrameAt: number | undefined;
    let candidateChecksum: number | undefined;
    let candidateSince = 0;
    const dst32 = new Uint32Array(this.imgData.data.buffer);
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      // During Linux startup there is no interactive OSD to poll at 60 Hz.
      const interval = this.screenId || this.frameCount ? 16 : 80;
      if (!this.vm || now - lastPoll < interval) return;
      lastPoll = now;

      const elapsedSec = Math.floor((now - this.startTime) / 1000);
      const id = this.nextScreen;
      if (id && id !== this.screenId) {
        if (id === GUIDE) this.guideParent = this.screenId;
        if (id === LIVE_VIEW || id === EMPTY_PLAYBACK) this.clearPlayback();
        if (id === 0x11e) this.checked.clear();
        this.traceEvent('screen 0x' + id.toString(16));
        this.screenId = id;
        if (id === LIVE_VIEW) {
          if (this.navigationRelease !== undefined) this.releaseShutter();
          else this.resumeMenuHalf();
        }
        this.screenSince = now;
      }
      const fb = this.vm.frame(pixels);
      if (!fb || !fb.data) return;

      const src = fb.data;
      const src32 = new Uint32Array(src.buffer, src.byteOffset, src.byteLength >>> 2);
      const len = src32.length;
      let nonzero = 0;
      let checksum = 0;
      /* Fast strided checksum (every 8th pixel) + 32-bit opaque check */
      for (let i = 0; i < len; i += 8) {
        const px = src32[i] & 0x00ffffff;
        if (px !== 0 && px !== 0x00020001) nonzero++;
        checksum = (Math.imul(checksum, 31) + px) | 0;
      }

      if (nonzero > 0 && checksum !== this.lastChecksum) {
        // A changed startup frame can still be an intermediate menu pass.
        // Only debounce startup, with a hard limit for animated boot screens.
        if (this.frameCount === 0) {
          firstFrameAt ??= now;
          if (candidateChecksum !== checksum) {
            candidateChecksum = checksum;
            candidateSince = now;
          }
          if (this.screenId === LANGUAGE) {
            // Let the first usable language frame through immediately. Bound
            // the wait in case a different language theme changes the colours.
            if (now - firstFrameAt < 1500 && languageSelection(src) === undefined) return;
          } else if (now - firstFrameAt < 400 && now - candidateSince < 120) return;
        }
        this.lastChecksum = checksum;
        this.frameCount++;
        let transparentCount = 0;
        for (let i = 0; i < len; i++) {
          const rgb = src32[i] & 0x00ffffff;
          if (rgb === 0x00020001) {
            dst32[i] = 0;
            transparentCount++;
          } else {
            dst32[i] = rgb | 0xff000000;
          }
        }
        this.hasTransparentPixels = transparentCount > 1024;
        this.resumeMenuHalf();
        if (this.multiple && this.currentStill) {
          const id = this.currentStill.id;
          if (checkedOnScreen(this.imgData.data)) this.checked.add(id);
          else this.checked.delete(id);
        }
        this.stopBootClock();
        this.ctx.putImageData(this.imgData, 0, 0);
        this.onFrameCallback?.();
        if (this.status.phase !== 'ready') {
          this.traceEvent('boot first frame');
          this.log(`[host] First real Sony A7C II UI frame rendered in ${elapsedSec}s (${nonzero * 8} px)!`);
          this.emit({
            phase: 'ready',
            message: ['固件已启动 · 请在机背屏幕上操作', 'Firmware running · Use the rear screen'],
          });
        }
        this.emit({ nonzeroPixels: nonzero * 8, frameCount: this.frameCount, elapsedSec });
      } else if (elapsedSec !== this.status.elapsedSec) {
        this.emit({ elapsedSec });
      }

      /* Poll tiny /nvram_seq.txt every 800ms to persist live Backup.bin writes to IndexedDB */
      if (this.hostFs && now - this.lastNvramCheckMs >= 800) {
        this.lastNvramCheckMs = now;
        this.syncNvramFromHostFs();
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private syncNvramFromHostFs() {
    const fs = this.hostFs;
    if (!fs) return;
    try {
      const hasMarker = (path: string) => fs.exists(path) && fs.readText(path) === '1';
      const completed = this.setupComplete || hasMarker('/setup_complete');
      const guideSeen = this.guideSeen || (completed && hasMarker('/guide_seen'));
      const progressChanged = completed !== this.setupComplete || guideSeen !== this.guideSeen;
      const seqBytes = fs.readFile('/nvram_seq.txt');
      const seq = parseInt(new TextDecoder().decode(seqBytes).trim(), 10);
      if (Number.isFinite(seq) && (seq > this.lastSavedNvramSeq || progressChanged)) {
        const blob = fs.readFile('/Backup_nvram.bin');
        if (blob && blob.byteLength === BACKUP_BYTES) {
          this.lastSavedNvramSeq = seq;
          const copy = blob.slice();
          this.currentBackupBytes = copy;
          this.readSettings(copy);
          this.setupComplete = completed;
          this.guideSeen = guideSeen;
          this.pendingSave = this.pendingSave
            .then(() =>
              saveNvram({
                setupComplete: completed,
                guideSeen,
                backup: copy,
                updatedAt: Date.now(),
                writeCount: seq,
              }),
            )
            .then(() => {
              this.backupFailed = false;
              this.emit({ nvramState: 'saved', nvramWrites: seq });
              this.log(`[nvram] Persisted live Backup.bin (seq=${seq}) to IndexedDB`);
            })
            .catch(() => {
              this.backupFailed = true;
              this.traceEvent('BK4 persistence failed ' + seq);
              this.emit({
                message: ['设置保存失败，请导出备份', 'Settings could not be saved. Export a backup'],
              });
            });
        }
      }
    } catch {
      // /nvram_seq.txt not written yet
    }
  }

  public pushExposureTelemetry(
    apertureX100: number,
    shutterNum: number,
    shutterDen: number,
    isoCpByte: number,
    isoAuto: boolean,
  ): void {
    if (!this.hostFs) return;
    this.telemetry('EXP', apertureX100, shutterNum, shutterDen, isoCpByte, Number(isoAuto));
  }

  public pushLensTelemetry(
    mounted: boolean,
    focalMinMm: number,
    focalMaxMm: number,
    apertureMinX100: number,
    apertureMaxX100: number,
    apertureX100: number,
    name: string,
  ): void {
    if (!this.hostFs) return;
    this.telemetry(
      'LENS',
      Number(mounted),
      focalMinMm * 10,
      focalMaxMm * 10,
      apertureMinX100,
      apertureMaxX100,
      apertureX100,
      name,
    );
  }

  private staged?: CapturedPhoto;
  private gallery: CapturedPhoto[] = [];

  public async writeCapture(item: CapturedPhoto) {
    if (this.staged || !this.hostFs || !this.cardInserted || this.stopping) return false;
    this.staged = item;
    let written = false;
    try {
      // The native writer already committed these exact bytes. Register
      // them before publishing the gallery to avoid a second FAT write.
      if (this.hasCardReceipt(item)) {
        const path = '/DCIM/100MSDCF/' + item.filename;
        this.mirrored.set(path, item.id);
        if (item.negative) this.mirrored.set(negativeName(path, item.negativeFormat), item.id);
        this.cardReceipt = undefined;
      }
      this.syncCard(true, this.gallery);
      written = await this.waitForMedia(item.id);
      return written;
    } finally {
      this.staged = undefined;
      if (!written) this.syncCard(this.cardInserted, this.gallery);
    }
  }

  public syncCard(inserted: boolean, photos: CapturedPhoto[]) {
    this.gallery = photos;
    this.cardInserted = inserted;
    if (!this.card) return;
    if (inserted && this.staged) photos = [this.staged, ...photos];
    this.cardRevision++;
    this.failedFiles.clear();
    if (!inserted) this.clearPlayback();
    if (this.currentStill && !photos.some((item) => item.id === this.currentStill?.id))
      this.currentStill = undefined;
    this.heifPreviews.clear();
    this.protectedIds.clear();
    this.ratings.clear();
    this.cardTimes.clear();
    const paths = new Set<string>();
    if (inserted) {
      this.card.mkdirp('/DCIM/100MSDCF');
      this.card.mkdirp('/PRIVATE/M4ROOT/CLIP');
      for (const photo of photos) {
        if (photo.heif) this.heifPreviews.set(photo.id, photo.dataUrl);
        if (photo.rating != null) this.ratings.set(photo.id, photo.rating);
        if (photo.protected) this.protectedIds.add(photo.id);
        const directory = photo.video ? '/PRIVATE/M4ROOT/CLIP/' : '/DCIM/100MSDCF/';
        let path = directory + cardName(photo.filename, photo.id);
        for (let i = 1; paths.has(path); i++) path = directory + cardName(photo.filename, photo.id, i);
        paths.add(path);
        const stamp = fatTimestamp(photo.timestamp);
        this.cardTimes.set(path, stamp);
        if (photo.negative) {
          const negative = photo.negative;
          const rawPath = negativeName(path, photo.negativeFormat);
          paths.add(rawPath);
          this.cardTimes.set(rawPath, stamp);
          if (this.files.get(rawPath) !== photo.id) {
            this.card.writeFile(rawPath, () => negative);
            this.files.set(rawPath, photo.id);
          }
          if (photo.rawOnly) continue;
        }
        if (this.files.get(path) === photo.id) continue;
        this.card.writeFile(path, () => {
          if (photo.heif) return photo.heif;
          const data = atob(photo.dataUrl.slice(photo.dataUrl.indexOf(',') + 1));
          return Uint8Array.from(data, (c) => c.charCodeAt(0));
        });
        this.files.set(path, photo.id);
      }
    }
    for (const path of this.files.keys()) {
      if (!paths.has(path)) {
        this.card.rm(path, { force: true });
        this.files.delete(path);
      }
    }
    if (!inserted) {
      for (const dir of ['/DCIM', '/PRIVATE']) this.card.rm(dir, { recursive: true, force: true });
    }
    this.publishCard();
  }

  // One outstanding operation per guest. Deletion only applies to files
  // previously written by this bridge, never to firmware-owned metadata.
  private publishCard() {
    if (!this.hostFs) return;
    if (!this.cardInserted) {
      this.pendingFile = undefined;
      this.onCardBusy?.(false);
      this.awaitingIndex = 0;
      this.sdCommand = '0 out';
      return;
    }
    if (!this.pendingFile) {
      const removed = [...this.mirrored.keys()].find(
        (path) => !this.files.has(path) && !this.failedFiles.has(path),
      );
      const path =
        removed ??
        [...this.files.keys()].find(
          (path) => !this.failedFiles.has(path) && this.files.get(path) !== this.mirrored.get(path),
        );
      if (path) this.pendingFile = { seq: ++this.sdSeq, path, id: this.files.get(path) };
    }
    const op = this.pendingFile;
    this.onCardBusy?.(!!op || !!this.stillJob);
    const action = !op?.id ? 'del' : this.protectedIds.has(op.id) ? 'putro' : 'put';
    this.sdCommand = op ? `${op.seq} ${action} ${op.path} ${this.cardTimes.get(op.path) ?? ''}` : '0 in';
  }

  private hardware = '';
  private revision = 0;
  private deviceReceipt?: { revision: number; routes: number };

  // The bridge acknowledges a hardware revision independently of appFw
  // dispatch. Neither is a substitute for the card worker's write receipt.
  public async sensorReady(requireLens: boolean) {
    const session = this.hostFs;
    const end = performance.now() + 700;
    while (session && this.hostFs === session && this.live && !this.stopping && performance.now() < end) {
      if (
        this.deviceReceipt?.revision === this.revision &&
        this.switches.get(SONY_KEY.MODE)?.confirmed &&
        this.switches.get(SONY_KEY.DRIVE)?.confirmed
      ) {
        const { routes } = this.deviceReceipt;
        const reason = !(routes & 1)
          ? tr('电量不足', 'Battery low')
          : !(routes & 4) || !this.cardInserted
            ? tr('请插入 SD 卡', 'Insert an SD card')
            : requireLens && !(routes & 8)
              ? tr('已禁止无镜头释放快门', 'Shooting without a lens is disabled')
              : '';
        this.sensorEvent('devices #' + this.revision + ' ' + (reason || 'ready'));
        return reason;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    this.sensorEvent('device receipt missing');
    return tr('未确认机身状态，请重试', 'The camera state was not confirmed. Try again');
  }
  private hardwareValue = '';
  public onDevices?: (routes: number) => void;
  public setHardware(state: Hardware) {
    const value = hardwareLine(state);
    if (this.hardwareValue === value) return;
    this.hardwareValue = value;
    this.hardware = ++this.revision + ' ' + value;
  }

  public canFit(...lengths: number[]) {
    return this.cardInserted && !!this.hostFs && this.hostFs.image.canFit(...lengths);
  }

  public async waitForMedia(id: string) {
    const session = this.hostFs,
      until = performance.now() + 10000;
    this.traceEvent('sensor generated ' + id);
    while (session && this.hostFs === session && this.cardInserted && performance.now() < until) {
      const entries = [...this.files].filter(([, item]) => item === id);
      if (entries.some(([path]) => this.failedFiles.has(path))) return false;
      if (entries.length && entries.every(([path]) => this.mirrored.get(path) === id)) return true;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    this.traceEvent('Fsys incomplete ' + id);
    return false;
  }

  public async exportBackupBlob(): Promise<Uint8Array | null> {
    this.syncNvramFromHostFs();
    if (this.currentBackupBytes) return this.currentBackupBytes.slice();
    const saved = await loadNvram();
    return saved?.backup ?? null;
  }

  public async importBackupBlob(bytes: Uint8Array): Promise<boolean> {
    if (bytes.byteLength !== BACKUP_BYTES) return false;
    await saveNvram({
      backup: bytes.slice(),
      updatedAt: Date.now(),
      writeCount: 1,
    });
    this.currentBackupBytes = bytes.slice();
    this.emit({
      nvramState: 'saved',
      message: [
        '已导入外部 Backup.bin — 重启相机即可生效',
        'Backup.bin imported — restart the camera to apply it',
      ],
    });
    return true;
  }

  private clearPlayback() {
    this.currentStill = undefined;
    this.deletionTargets.clear();
    this.checked.clear();
  }

  public requestDelete(id: string) {
    this.deletionTargets = new Set([id]);
    void this.sendKey(SONY_KEY.C2, 'C2');
  }

  public turn(encoder: Encoder, steps: number) {
    for (const { code, value } of encoderEvents(encoder, steps)) this.enqueue(code, encoder, value);
  }

  // Pair a physical release with the kernel that received its press.
  public pressKey(code: number, label: string) {
    const session = this.hostFs;
    if (!session || this.status.phase !== 'ready') return;
    this.setInput(code, 1, label + ' down');
    return () => {
      if (this.hostFs === session) this.setInput(code, 0, label + ' up');
    };
  }

  private switches = new Map<number, { seq: number; event: number; value: number; confirmed: boolean }>();
  public setInput(code: number, value: number, label: string) {
    if (!this.hostFs || this.stopping) return;
    if (code === SONY_KEY.MODE || code === SONY_KEY.DRIVE) {
      this.switches.set(code, {
        seq: this.keySeq + 1,
        value,
        confirmed: false,
        event: code === SONY_KEY.MODE ? UI_EVENT.MODE : UI_EVENT.DRIVE,
      });
    }
    this.enqueue(code, label, value);
  }

  public async sendKey(keyCode: number, label = ''): Promise<void> {
    // Fsys closes the file before MPR updates SIDB. A PLAY in that gap
    // opens an empty database. Cancel deferred input on another key or removal.
    if (
      keyCode === SONY_KEY.PLAY &&
      this.live &&
      this.cardInserted &&
      (this.pendingFile || this.awaitingIndex)
    ) {
      const session = this.hostFs,
        seq = this.keySeq;
      const deadline = performance.now() + 5000;
      this.traceEvent('PLAY waiting for SIDB');
      while ((this.pendingFile || this.awaitingIndex) && performance.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 30));
        if (
          session !== this.hostFs ||
          seq !== this.keySeq ||
          !this.cardInserted ||
          !this.live ||
          this.stopping
        )
          return;
      }
      if (this.pendingFile || this.awaitingIndex) this.traceEvent('SIDB timeout, requesting current index');
    }
    if (
      (this.screenId === 0x1b && keyCode === SONY_KEY.MENU) ||
      (this.screenId === 0x19 && keyCode === SONY_KEY.C2)
    ) {
      // The index owns the selection. Only accept successful removals for
      // the same files mirrored when this confirmation was requested.
      this.deletionTargets = new Set(this.mirrored.values());
    } else if (this.multiple && keyCode === SONY_KEY.MENU) {
      this.deletionTargets = new Set(this.checked);
    }
    this.enqueue(keyCode, label);
    // Unavailable Fn items accept focus but ignore Enter. Give the guest
    // first refusal, then ask its own guide for the restriction. Cancel on
    // any intervening input, page change or power cycle. The firmware can
    // redraw a disabled icon slot while processing Enter.
    const screen = this.screenId;
    if (keyCode !== SONY_KEY.ENTER) return;
    const session = this.hostFs,
      seq = this.keySeq;
    if (screen === 0x15d || screen === 0x15e || screen === 0x36 || screen === 0x3c) {
      const frame = this.frameCount;
      setTimeout(() => {
        if (
          this.hostFs !== session ||
          this.keySeq !== seq ||
          this.screenId !== screen ||
          this.frameCount !== frame
        )
          return;
        const kind = screen === 0x15d || screen === 0x15e ? 'format' : 'rating';
        this.traceEvent('unconfirmed ' + kind);
        this.onUnconfirmed?.(kind);
      }, 1500);
      return;
    }
    if (screen !== FN_GRID && screen !== FN_VALUES) return;
    setTimeout(() => {
      if (
        this.status.phase === 'ready' &&
        this.hostFs === session &&
        this.keySeq === seq &&
        this.screenId === screen &&
        blankFnSelection(this.imgData.data, screen === FN_GRID)
      ) {
        this.enqueue(SONY_KEY.C2, 'Fn guide');
      }
    }, 450);
  }

  private enqueue(keyCode: number, label: string, value?: number) {
    if (!this.hostFs || this.stopping) return;
    this.keySeq++;
    const cmd = inputLine(this.keySeq, keyCode, value);
    this.traceEvent('input #' + cmd + ' ' + label);
    this.keyQueueLines.push(cmd);
    if (this.keyQueueLines.length > 128) {
      this.keyQueueLines = this.keyQueueLines.slice(-128);
    }
    this.log(`[key #${this.keySeq}] ${label || '0x' + keyCode.toString(16)}`);
  }

  // Only one contact per panel. Keep down/move/up on the same kernel,
  // even if a finger moves to another page while the panel is captured.
  public contact(nx: number, ny: number) {
    const session = this.hostFs;
    const down = panelContact(nx, ny, 1);
    if (!session || this.status.phase !== 'ready' || down === undefined) return;
    this.setInput(SONY_KEY.TOUCH, down, 'LCD down');
    let last = down - 1,
      ended = false;
    return (x: number, y: number, end: boolean) => {
      if (this.hostFs !== session || ended) return;
      const position = panelContact(x, y, 0) ?? last;
      if (end) {
        ended = true;
        this.setInput(SONY_KEY.TOUCH, position, 'LCD up');
      } else if (last !== position) {
        last = position;
        this.setInput(SONY_KEY.TOUCH, position + 2, 'LCD move');
      }
    };
  }

  public async touchFocusResult() {
    const session = this.hostFs,
      seq = this.keySeq;
    const until = performance.now() + 500;
    const wasVisible = touchFocusVisible(this.imgData.data);
    while (session && this.hostFs === session && this.keySeq === seq && this.live && !this.stopping) {
      await new Promise((resolve) => setTimeout(resolve, 35));
      if (this.hostFs !== session || seq !== this.keySeq || !this.live) return;
      const visible = touchFocusVisible(this.imgData.data);
      if (visible !== wasVisible || performance.now() >= until) return visible;
    }
  }

  public get panelEnabled() {
    // Keep the first-boot wizard and destructive confirmations on their
    // verified key paths. They depend on explicit confirmation receipts.
    return (
      this.setupComplete &&
      !this.deleting &&
      !this.editingStill &&
      !this.multiple &&
      ![0x15d, 0x15e, 0x26e, 0x29d, 0x1b, 0x1e6].includes(this.screenId)
    );
  }

  public async tapIndex(nx: number, ny: number) {
    if (this.panelEnabled) return this.contact(nx, ny)?.(nx, ny, true);
    const screen = this.screenId;
    const seen = new Set<number>();
    for (let i = 0; i < 13 && this.nativeIndex && screen === this.screenId; i++) {
      const focus = indexFocus(this.imgData.data, this.calendar);
      const key = indexTouch(this.imgData.data, nx, ny, this.calendar, focus);
      if (!key || (i && key === 'ENTER')) return;
      const position = focus && focus.top * 640 + focus.left;
      if (position !== undefined) {
        if (seen.has(position)) return;
        seen.add(position);
      }
      const seq = this.keySeq + 1;
      await this.sendKey(SONY_KEY[key], 'Index touch');
      if (!focus || key === 'ENTER' || key === 'MENU' || (!focus.width && key !== 'RIGHT')) return;
      // A redraw can publish intermediate frames or new thumbnails without
      // moving the cursor. Wait for the actual selection before stepping.
      const deadline = performance.now() + 1500;
      let frame = this.frameCount;
      while (performance.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (this.keySeq !== seq || this.screenId !== screen) return;
        if (this.frameCount === frame) continue;
        frame = this.frameCount;
        const next = indexFocus(this.imgData.data, this.calendar);
        if (next && (next.left !== focus.left || next.top !== focus.top)) break;
      }
    }
  }

  public async tapMenu(nx: number, ny: number) {
    if (this.panelEnabled) return this.contact(nx, ny)?.(nx, ny, true);
    const seen = new Set<number>();
    const screen = this.screenId;
    const hit = fnPages.get(screen) ?? touchKey;
    for (
      let step = 0;
      step < 10 && this.status.phase === 'ready' && !this.live && this.screenId === screen;
      step++
    ) {
      const key = hit(this.imgData.data, Math.floor(nx * 640), Math.floor(ny * 480));
      if (!key || seen.has(this.lastChecksum)) return;
      seen.add(this.lastChecksum);
      if (typeof key === 'object') return this.sendKey(key.once, 'LCD');
      const frame = this.frameCount;
      const seq = this.keySeq + 1;
      await this.sendKey(key, 'LCD');
      if (key === SONY_KEY.ENTER || key === SONY_KEY.MENU || key === SONY_KEY.C2) return;
      const deadline = performance.now() + 850;
      while (frame === this.frameCount && performance.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (frame === this.frameCount || seq !== this.keySeq) return;
    }
  }

  // The missing imaging processor does not service dial requests on 0x7c.
  // Step through the native still selector, preserving the browser crop.
  public hasNativeStill(id: string) {
    for (const [path, stored] of this.mirrored) {
      if (id === stored && this.files.get(path) === id && /\/DSC[0-9]{5}\.(JPG|HIF|ARW)$/.test(path))
        return true;
    }
    return false;
  }

  // SIDB ordering can differ from the gallery. Walk real PLAY/LEFT events,
  // checking the decoded file identity after every step. User input wins.
  public async selectStill(id: string) {
    if ((!this.live && !STILL_SCREENS.has(this.screenId)) || !this.hasNativeStill(id)) return 'preview';
    const session = this.hostFs,
      revision = this.cardRevision;
    const seen = new Set<string>();
    const limit = performance.now() + 6000;
    while (performance.now() < limit) {
      const current = this.currentStill?.id;
      if (current === id && STILL_SCREENS.has(this.screenId)) return 'selected';
      if (current && seen.has(current)) break;
      if (current) seen.add(current);
      const seq = this.keySeq + 1;
      await this.sendKey(this.live ? SONY_KEY.PLAY : SONY_KEY.LEFT, 'Gallery selection');
      const until = Math.min(limit, performance.now() + 2200);
      while (performance.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 40));
        if (session !== this.hostFs || seq !== this.keySeq || revision !== this.cardRevision || this.stopping)
          return 'cancelled';
        if (this.currentStill?.id && this.currentStill.id !== current && STILL_SCREENS.has(this.screenId))
          break;
      }
      if (!STILL_SCREENS.has(this.screenId)) break;
    }
    return 'preview';
  }

  public async switchEnlarged(delta: number) {
    const session = this.hostFs;
    for (const key of [SONY_KEY.MENU, delta < 0 ? SONY_KEY.LEFT : SONY_KEY.RIGHT]) {
      const seq = this.keySeq + 1;
      const frame = this.frameCount;
      await this.sendKey(key, 'Playback');
      const deadline = performance.now() + 2500;
      while (this.hostFs === session && this.keySeq === seq && performance.now() < deadline) {
        if (frame !== this.frameCount && STILL_SCREENS.has(this.screenId)) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      if (
        this.hostFs !== session ||
        this.keySeq !== seq ||
        frame === this.frameCount ||
        !STILL_SCREENS.has(this.screenId)
      )
        return;
    }
    await this.sendKey(SONY_KEY.AF_ON, 'AF-ON');
  }

  private async backTo(expected: number) {
    const session = this.hostFs;
    const seq = this.keySeq + 1;
    const start = this.screenId;
    await this.sendKey(SONY_KEY.MENU, 'BACK');
    const deadline = performance.now() + 1200;
    while (session === this.hostFs && seq === this.keySeq && performance.now() < deadline) {
      if (this.screenId !== start) return this.screenId === expected;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return false;
  }

  private async leaveFnDetails() {
    if (this.screenId === GUIDE && !(await this.backTo(this.guideParent))) return false;
    if (this.screenId === 0x102 && !(await this.backTo(WHITE_BALANCE))) return false;
    if (this.screenId === 0xda && !(await this.backTo(CREATIVE_LOOK))) return false;
    return this.screenId === FN_GRID || !fnPages.has(this.screenId) || this.backTo(FN_GRID);
  }

  public async openShootingHUD(): Promise<void> {
    // The bridge's 0x344 command opens native playback.
    // Keep a live view intact and close the menu via its normal exit key.
    if (!this.vm || this.live || !this.setupComplete) return;
    if (!(await this.leaveFnDetails())) return;
    await this.sendKey(SONY_KEY.MENU, 'RETURN_TO_VIEWFINDER');
  }

  // Require the converted 2.01 application event from this exact key.
  // Dispatch is separate from sensor exposure and subsequent Fsys completion.
  private requestAction(key: number, expected: number, label: string, value?: number) {
    if (!this.hostFs || !this.live || this.stopping) return Promise.resolve(false);
    const seq = this.keySeq + 1;
    return new Promise<boolean>((resolve) => {
      const finish = (ok: boolean) => {
        clearTimeout(timer);
        this.receipts.delete(seq);
        if (ok) this.syncNvramFromHostFs();
        else this.traceEvent('unconfirmed #' + seq + ' ' + label);
        resolve(ok);
      };
      const timer = window.setTimeout(() => finish(false), 1800);
      this.receipts.set(seq, { expected, finish });
      this.enqueue(key, label, value);
    });
  }

  private cardReceipt?: { id: string; fs: CameraHostFs };

  public hasCardReceipt(photo: CapturedPhoto) {
    return this.cardReceipt?.id === photo.id && this.cardReceipt.fs === this.hostFs;
  }

  public async recordStill(request: Uint8Array, number = 0, image?: Uint8Array, id?: string) {
    const fs = this.hostFs;
    if (!fs || !this.cardInserted || this.stillJob) throw new Error('Still writer unavailable');
    const seq = ++this.sdSeq;
    const native = number > 0 && !!id;
    const heif = !!request[134];
    const meta = new DataView(request.buffer, request.byteOffset, request.byteLength);
    const single = native && !meta.getUint32(12, true);
    const extension = heif ? 'HIF' : 'JPG';
    // Leave room for the native header and FAT cluster rounding. If the
    // compact JPEG may still fit, let the staged SD path check its exact size.
    if (single && !this.canFit((image?.length ?? 0) + 512 * 1024)) return {};
    meta.setUint32(140, fs.image.freeBytes() || 0, true);
    meta.setUint32(144, number, true);
    meta.setUint32(148, image?.length ?? 0, true);
    meta.setUint32(152, single ? 2 : Number(native), true);
    try {
      const [rc, length, companion, callbacks, finished, shares, releases, refs] = await new Promise<
        number[]
      >((resolve) => {
        const timer = setTimeout(() => resolve([-12, 0, 0]), 60000);
        this.stillJob = {
          seq,
          request,
          image,
          finish: (result) => {
            clearTimeout(timer);
            resolve(result);
          },
        };
        this.onCardBusy?.(true);
      });
      if (single && rc === -25 && fs === this.hostFs) return {};
      if (!single && (rc === 0 || rc <= -100))
        this.sensorEvent('RecordStill _check_error #' + seq + ' rc=' + (rc === 0 ? 0 : rc + 100));
      this.sensorEvent(
        (single ? (heif ? 'guest HEIF #' : 'guest JPEG #') : 'guest ARW #') +
          seq +
          ' rc=' +
          rc +
          ' bytes=' +
          length,
      );
      if (rc !== 0 || fs !== this.hostFs || length + companion !== fs.rawOutput.getattr().size)
        throw new Error('Still recording failed');
      const file = fs.rawOutput.read(0, length);
      const encoded = single ? file : companion ? fs.rawOutput.read(length, companion) : undefined;
      if (single && !callbacks) throw new Error('Missing still receipt');
      if (
        encoded &&
        (heif
          ? String.fromCharCode(...encoded.subarray(4, 8)) !== 'ftyp'
          : encoded[0] !== 255 || encoded[1] !== 216)
      )
        throw new Error('Incomplete ' + extension);
      if (!single && !arwPreview(file)) throw new Error('Incomplete ARW');
      if (native && !callbacks) this.sensorEvent('RecordStill #' + seq + ' staged for SD worker');
      if (callbacks) {
        if (
          !id ||
          !native ||
          refs !== 0 ||
          callbacks !== finished ||
          callbacks !== (companion ? 2 : 1) ||
          (!single && !!image !== !!companion)
        )
          throw new Error('Native file count mismatch');
        this.cardReceipt = { id, fs };
        this.sensorEvent(
          'RecordStill #' +
            seq +
            ' callbacks=' +
            callbacks +
            ' finished=' +
            finished +
            ' DMM shares=' +
            shares +
            ' releases=' +
            releases +
            ' refs=' +
            refs,
        );
        const path = '/DCIM/100MSDCF/DSC' + String(number).padStart(5, '0');
        if (!single) this.traceEvent('Fsys ' + path + '.ARW ' + seq + ' ok');
        if (encoded) this.traceEvent('Fsys ' + path + '.' + extension + ' ' + seq + ' ok');
      }
      return { negative: single ? undefined : file, image: encoded };
    } finally {
      this.stillJob = undefined;
      fs.resetRaw();
      if (this.hostFs === fs) this.onCardBusy?.(this.cardInserted && !!this.pendingFile);
    }
  }

  public sensorEvent(event: string) {
    this.traceEvent('sensor ' + event);
  }

  public triggerRecord() {
    return this.requestAction(SONY_KEY.REC, UI_EVENT.REC, 'REC');
  }

  // On 2.01, S1 directly from playback leaves subsequent PLAY presses
  // stuck in live view. PLAY exits the index and calendar without picking
  // a date. Only magnification needs a separate return to the still.
  private async leavePlayback(held: boolean) {
    if (this.playbackExit) return;
    const exit = (this.playbackExit = { held });
    const session = this.hostFs;
    const advance = async (key: number, ready: () => boolean) => {
      this.enqueue(key, 'PLAY shutter exit');
      const seq = this.keySeq;
      const deadline = performance.now() + 1500;
      while (
        session === this.hostFs &&
        this.keySeq === seq &&
        !this.stopping &&
        performance.now() < deadline
      ) {
        if (ready()) return true;
        await new Promise((resolve) => setTimeout(resolve, 16));
      }
      return false;
    };
    try {
      if (this.enlarged && !(await advance(SONY_KEY.MENU, () => STILL_SCREENS.has(this.screenId)))) return;
      if ((await advance(SONY_KEY.PLAY, () => this.live)) && exit.held) this.holdShutter();
    } finally {
      if (this.playbackExit === exit) this.playbackExit = undefined;
    }
  }

  private get playbackShutter() {
    return STILL_SCREENS.has(this.screenId) || this.enlarged || this.screenId === 0x19 || this.calendar;
  }

  // A queued click can deliver S1 up before appFw switches from the main
  // menu to live view. Hold only the navigation press until the guest exits.
  public returnWithShutter() {
    if (this.live || this.heldHalf || !this.hostFs || this.stopping) return;
    if (this.playbackShutter) return void this.leavePlayback(false);
    this.holdShutter();
    this.navigationRelease = window.setTimeout(() => this.releaseShutter(), 1200);
  }

  // The S1 receipt and live frame can arrive in either order. Only a
  // physical hold can carry focus into live view and continue to S2.
  private resumeMenuHalf() {
    const half = this.menuHalf;
    if (!half?.accepted || !this.live || this.stopping) return;
    this.menuHalf = undefined;
    if (this.navigationRelease !== undefined || this.keySeq !== half.seq) return;
    this.heldHalf = Promise.resolve(true);
    this.syncNvramFromHostFs();
    this.onFocus?.(UI_EVENT.HALF);
  }

  public holdShutter() {
    if (this.heldHalf || !this.hostFs || this.stopping) return;
    if (this.playbackShutter) return void this.leavePlayback(true);
    if (!this.live) {
      this.menuHalf = { seq: this.keySeq + 1, accepted: false };
      this.heldHalf = Promise.resolve(false);
      this.setInput(SONY_KEY.SHUTTER_HALF, 1, 'S1 navigation');
    } else this.heldHalf = this.requestAction(SONY_KEY.SHUTTER_HALF, UI_EVENT.HALF, 'S1 down', 1);
  }

  public releaseShutter() {
    if (this.playbackExit) this.playbackExit.held = false;
    if (!this.heldHalf) return;
    if (this.completingHalf === this.heldHalf) {
      this.releaseAfterFull = true;
      return;
    }
    const label = this.navigationRelease !== undefined ? 'S1 navigation up' : 'S1 up';
    this.menuHalf = undefined;
    clearTimeout(this.navigationRelease);
    this.navigationRelease = undefined;
    this.heldHalf = undefined;
    this.setInput(SONY_KEY.SHUTTER_HALF, 0, label);
  }

  public async triggerShutter(): Promise<boolean> {
    const fs = this.hostFs;
    if (!fs || !this.live) return false;
    const alreadyHeld = !!this.heldHalf;
    this.holdShutter();
    const half = this.heldHalf;
    this.completingHalf = half;
    try {
      if (!(await half)) return false;
      if (!alreadyHeld) await new Promise((resolve) => setTimeout(resolve, 100));
      if (fs !== this.hostFs || this.heldHalf !== half) return false;
      return await this.requestAction(SONY_KEY.SHUTTER, UI_EVENT.FULL, 'S2');
    } finally {
      if (fs === this.hostFs && this.heldHalf === half) {
        this.completingHalf = undefined;
        if (!alreadyHeld || this.releaseAfterFull) this.releaseShutter();
        this.releaseAfterFull = false;
      }
    }
  }

  public async openMainMenu(): Promise<void> {
    if (!(await this.leaveFnDetails())) return;
    if (this.screenId === FN_GRID && !(await this.backTo(LIVE_VIEW))) return;
    if (this.live) await this.sendKey(SONY_KEY.MENU, 'OPEN_MAIN_MENU');
  }

  private stopping?: Promise<void>;
  public powerOff(): Promise<void> {
    return (this.stopping ??= this.shutdown().finally(() => {
      this.stopping = undefined;
    }));
  }

  private async shutdown() {
    const fs = this.hostFs;
    let flushed = false;
    this.releaseShutter();
    this.syncNvramFromHostFs();
    if (fs && this.vm && this.status.phase === 'ready') {
      // Allow an in-flight card write to finish before stopping the guest.
      const drain = performance.now() + 1200;
      while (this.pendingFile && this.cardInserted && this.hostFs === fs && performance.now() < drain)
        await new Promise((resolve) => setTimeout(resolve, 25));
      if (fs !== this.hostFs || !this.vm) return;
      fs.writeFile('/power_off', '1');
      const until = performance.now() + 1400;
      while (this.hostFs === fs && performance.now() < until && !fs.exists('/power_snapshot'))
        await new Promise((resolve) => setTimeout(resolve, 25));
      if (fs !== this.hostFs || !this.vm) return;
      flushed = fs.exists('/power_snapshot');
      this.traceEvent(
        'UPM off ' +
          (flushed ? 'shutdown screen, backup flushed' : 'timeout') +
          (fs.exists('/power_ack') ? ' ack' : ''),
      );
      this.syncNvramFromHostFs();
    }
    await this.destroy();
    await this.pendingSave;
    this.frameCount = 0;
    this.lastChecksum = -1;
    this.hasTransparentPixels = false;
    this.hostFs = null;
    this.emit({
      phase: 'idle',
      message:
        flushed && !this.backupFailed
          ? ['已关机（NVRAM 设置已保留）', 'Powered off (NVRAM settings kept)']
          : ['已关机，最后一次设置保存未确认', 'Powered off. The last settings save was not confirmed'],
      nonzeroPixels: 0,
      frameCount: 0,
      elapsedSec: 0,
    });
    this.drawBootSplash(
      'SONY α7C II',
      flushed && !this.backupFailed ? 'POWER OFF · NVRAM SAVED' : 'POWER OFF · SAVE UNCONFIRMED',
      ['点击屏幕或下方按钮重新开机', 'Tap the screen or the button below to power on again'],
    );
  }

  public async resetFactoryNvram(): Promise<void> {
    await this.destroy();
    await this.pendingSave;
    try {
      await clearNvram();
    } catch (error) {
      this.hostFs = null;
      this.emit({
        phase: 'idle',
        message: ['重置失败，未清除设置', 'Reset failed. Your settings were kept'],
      });
      this.drawBootSplash('SONY α7C II', 'RESET FAILED', ['点击 Power 重新开机', 'Power on to start again']);
      throw error;
    }
    this.lastSavedNvramSeq = 0;
    this.frameCount = 0;
    this.lastChecksum = -1;
    this.hasTransparentPixels = false;
    this.currentBackupBytes = null;
    this.hostFs = null;
    this.emit({
      phase: 'idle',
      message: ['已重置出厂 NVRAM', 'NVRAM reset to factory settings'],
      nonzeroPixels: 0,
      frameCount: 0,
      elapsedSec: 0,
      nvramState: 'factory',
      nvramWrites: 0,
    });
    this.drawBootSplash('SONY α7C II', 'FACTORY NVRAM RESET', [
      '点击 Power 重新开机',
      'Power on to start again',
    ]);
  }

  public async destroy() {
    this.stopBootClock();
    this.menuHalf = undefined;
    clearTimeout(this.navigationRelease);
    this.navigationRelease = undefined;
    this.playbackExit = undefined;
    this.heldHalf = this.completingHalf = undefined;
    this.releaseAfterFull = false;
    this.switches.clear();
    this.deviceReceipt = undefined;
    this.onCardBusy?.(false);
    for (const receipt of this.receipts.values()) receipt.finish(false);
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    // The ext4 mounts are read-only. Power-off saves NVRAM via hostFs first.
    // Stop the kernel so old keybus pollers cannot survive a power cycle.
    const vm = this.vm;
    this.vm = null;
    this.screenId = this.nextScreen = 0;
    await vm?.stop();
  }
}
