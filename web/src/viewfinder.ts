import { DEFAULT_LENS, LENS_SPECS } from '@hyoban/a7c2-model';
import { FocusInputs } from './cameraInput';
import { imagePoint, lcdFrame, sensorCrop, sourceRect } from './sensorFraming';
import { captureExif } from './captureExif';
import { focusContrast, focusFrame, focusMapLayer, ridge, studioDepth } from './focus';
import { encodeHeif } from './heif';
import { imageExposure, rawExposure, rawDimensions } from './sensorRaw';
import { defaultSettings, jpegOptions, meteringGain, type CameraSettings } from './cameraSettings';
import {
  exposureTiming,
  meteredExposure,
  formatAperture,
  DEFAULT_SHUTTER,
  SHUTTER_STOPS,
  type OpticalState,
} from './cameraTelemetry';

export interface CapturedPhoto {
  id: string;
  filename: string;
  dataUrl: string;
  video?: boolean;
  protected?: boolean;
  rating?: number;
  heif?: Uint8Array<ArrayBuffer>;
  negative?: Uint8Array<ArrayBuffer>;
  rawOnly?: boolean;
  negativeFormat?: 'ARW';
  focusPoint?: { x: number; y: number };
  timestamp: string;
  lens: string;
  shutter: string;
  aperture: string;
  iso: string;
  source: 'webcam' | 'virtual-cmos';
}

export class ViewfinderEngine {
  public readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private mode: 'virtual-cmos' | 'webcam' = 'virtual-cmos';
  private rafId: number | null = null;
  private startMs = performance.now();
  private shutterFlashUntil = 0;
  private afBoxUntil = 0;
  private acquired = false;
  private nextCheck = 0;
  readonly focusInputs = new FocusInputs();
  private frame = lcdFrame(3, 2);
  private movie = false;
  private readonly preview = document.createElement('canvas').getContext('2d')!;
  private mapEnabled = false;
  private mapCache?: { key: string; layer: HTMLCanvasElement };

  private onTick: (() => void) | null = null;

  private audioCtx: AudioContext | null = null;
  private paused = true;
  private optics: OpticalState = {
    lensId: DEFAULT_LENS.id,
    lensMounted: true,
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
  };

  private capped = false;
  private settings = defaultSettings;
  private meter?: CanvasRenderingContext2D;
  private lastMeter = 0;
  public onMeter?: (gain: number) => void;
  private exposure = meteredExposure(this.optics);

  public setSensorSettings(settings: CameraSettings, movie: boolean) {
    if (this.settings.metering !== settings.metering) {
      this.lastMeter = 0;
      if (!settings.metering) this.onMeter?.(1);
    }
    const cropChanged = this.settings.apsC !== settings.apsC;
    this.settings = settings;
    this.movie = movie;
    const { width, height } = jpegOptions(settings);
    const next = movie ? lcdFrame(16, 9) : lcdFrame(width, height);
    if (cropChanged || this.frame.w !== next.w || this.frame.h !== next.h) {
      this.acquired = false;
      this.lastMeter = 0;
    }
    this.frame = next;
    this.mapEnabled = movie && settings.focusMap;
    if (!this.mapEnabled) this.mapCache = undefined;
  }

  public setOptics(next: OpticalState, capped: boolean, exposure = meteredExposure(next)) {
    this.exposure = exposure;
    if (capped || next.manualFocus || !next.lensMounted) {
      this.focusInputs.reset();
      this.afBoxUntil = 0;
      this.acquired = false;
    }
    this.capped = capped;
    this.optics = next;
    if (!this.paused) {
      this.drawPreview(performance.now());
      this.onTick?.();
    }
  }

  public setPaused(p: boolean) {
    if (p === this.paused) return;
    this.paused = p;
    if (!p) this.startLoop();
    else if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private readonly clicks = new Map<string, AudioBuffer>();
  private nextClick = 0;

  public playDialClick(steps = 1, kind: 'dial' | 'ring' | 'switch' | 'button' = 'dial') {
    if (!steps) return;
    try {
      const ctx = this.getAudio();
      let buffer = this.clicks.get(kind);
      if (!buffer) {
        // A short impact with a damped resonance, reused for every detent.
        const [hz, decay, level] =
          kind === 'ring'
            ? [2600, 0.002, 0.026]
            : kind === 'button'
              ? [1250, 0.0025, 0.022]
              : kind === 'switch'
                ? [950, 0.005, 0.06]
                : [1600, 0.003, 0.04];
        buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * decay * 6), ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) {
          const t = i / ctx.sampleRate;
          const noise = (Math.random() * 2 - 1) * Math.exp(-t / 0.001);
          data[i] = level * (noise + Math.sin(t * hz * 2 * Math.PI) * Math.exp(-t / decay));
        }
        this.clicks.set(kind, buffer);
      }
      // Bound the queue so a fast drag never leaves a long audible tail.
      const now = ctx.currentTime;
      this.nextClick = Math.max(now, this.nextClick);
      for (let i = 0; i < Math.abs(steps) && this.nextClick < now + 0.06; i++) {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start(this.nextClick);
        this.nextClick += 0.012;
      }
    } catch {
      /* audio blocked */
    }
  }

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 640;
    this.canvas.height = 480;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.ctx = ctx;
  }

  public getMode(): 'virtual-cmos' | 'webcam' {
    return this.mode;
  }

  public setOnTick(cb: () => void) {
    this.onTick = cb;
  }

  public async enableWebcam(): Promise<boolean> {
    if (!navigator.mediaDevices?.getUserMedia) return false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 960 }, facingMode: 'user' },
        audio: false,
      });
      this.stopWebcam();
      this.stream = stream;
      const v = document.createElement('video');
      v.srcObject = stream;
      v.muted = true;
      v.playsInline = true;
      await v.play();
      this.video = v;
      this.mode = 'webcam';
      return true;
    } catch {
      return false;
    }
  }

  public stopWebcam() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video = null;
    this.mode = 'virtual-cmos';
  }

  public playStartupSound(pcm: DataView, level: number) {
    try {
      const ctx = this.getAudio();
      // The firmware index omits the sample rate. Use the 48 kHz reference
      // from a7c2-qemu and leave headroom for other output on this device.
      const buffer = ctx.createBuffer(1, pcm.byteLength / 2, 48000);
      const samples = buffer.getChannelData(0);
      const gain = (0.12 * level) / 7 / 32768;
      for (let i = 0; i < samples.length; i++) samples[i] = pcm.getInt16(i * 2, true) * gain;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start();
    } catch {
      /* Audio permissions must not block boot. */
    }
  }

  public playAfBeep() {
    try {
      const ctx = this.getAudio();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2640, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.06, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.07);
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(2640, now + 0.075);
      gain2.gain.setValueAtTime(0.0001, now + 0.075);
      gain2.gain.exponentialRampToValueAtTime(0.06, now + 0.083);
      gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      osc2.connect(gain2).connect(ctx.destination);
      osc2.start(now + 0.075);
      osc2.stop(now + 0.145);
    } catch {
      /* audio blocked */
    }
  }

  public playMechanicalShutter() {
    try {
      const ctx = this.getAudio();
      const now = ctx.currentTime;
      /* Two-curtain mechanical shutter click-clack */
      const burst = (offset: number, dur: number, freq: number, vol: number) => {
        const bufSize = Math.floor(ctx.sampleRate * dur);
        const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < bufSize; i++) {
          const env = Math.exp((-i / bufSize) * 7.5);
          data[i] = (Math.random() * 2 - 1) * env;
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = freq;
        filter.Q.value = 1.4;
        const gain = ctx.createGain();
        gain.gain.value = vol;
        src.connect(filter).connect(gain).connect(ctx.destination);
        src.start(now + offset);
      };
      burst(0.0, 0.032, 1650, 0.45);
      burst(0.042, 0.045, 980, 0.38);
    } catch {
      /* audio blocked */
    }
  }

  public get lensMounted() {
    return this.optics.lensMounted;
  }

  public imagePoint(nx: number, ny: number) {
    return imagePoint(this.frame, nx, ny);
  }

  private focusRegion(settings: CameraSettings, optics: OpticalState) {
    const { w, h } = this.frame;
    const area = focusFrame(settings.focusArea, settings.spotSize, optics.afX, optics.afY);
    const size = 2 * Math.round((w * area.width) / 2);
    const x = Math.max(2, Math.min(w - size - 2, Math.round(area.x * w - size / 2)));
    const y = Math.max(2, Math.min(h - size - 2, Math.round(area.y * h - size / 2)));
    return { x, y, size, center: { x: (x + size / 2) / w, y: (y + size / 2) / h } };
  }

  private sampleFocus() {
    if (!this.optics.lensMounted || this.optics.manualFocus || this.capped) return false;
    if (this.preview.canvas.width !== this.frame.w || this.preview.canvas.height !== this.frame.h)
      return false;
    const { x, y, size } = this.focusRegion(this.settings, this.optics);
    return focusContrast(this.preview.getImageData(x, y, size, size).data);
  }

  public triggerAfBox(durationMs = 380) {
    this.afBoxUntil = performance.now() + durationMs;
    this.nextCheck = performance.now() + 150;
    this.acquired = this.sampleFocus();
    return this.acquired;
  }

  public renderVideo(ctx: CanvasRenderingContext2D) {
    this.drawSensorFrame(ctx, performance.now());
  }

  public async capturePhoto(
    settings: CameraSettings,
    number: number,
    active = () => true,
    recordStill?: (
      request: Uint8Array,
      number: number,
      image: Uint8Array | undefined,
      id: string,
    ) => Promise<{ negative?: Uint8Array<ArrayBuffer>; image?: Uint8Array<ArrayBuffer> }>,
  ) {
    // A long exposure samples the moving scene with the same settings as its EXIF.
    const optics = this.optics;
    const exposure = this.exposure;
    const { duration, samples } = exposureTiming(optics.shutterIdx);
    const started = performance.now();
    this.shutterFlashUntil = started + Math.max(115, duration);
    if (!settings.silent) this.playMechanicalShutter();
    const rawOnly = settings.format === 0;
    const raw =
      rawOnly || settings.format === 1 || settings.format === 2
        ? rawDimensions(settings.apsC, settings.rawType)
        : undefined;
    const { width, height, quality } = jpegOptions(settings);
    // Expose once. A companion JPEG can use a different aspect and size.
    const sensorWidth = raw ? Math.max(raw.width, width, height * 1.5) : width;
    const sensorHeight = raw ? Math.round(sensorWidth / 1.5) : height;
    const crop = sensorCrop(sensorWidth, sensorHeight, optics.focalMm, settings.apsC);
    const out = document.createElement('canvas');
    out.width = sensorWidth;
    out.height = sensorHeight;
    const ctx = out.getContext('2d', { willReadFrequently: !!raw })!;
    const info = this.metadata(Date.now());
    const { manualFocus, lensMounted, focalMm, apertureX100, lensId, shutterIdx } = optics;
    const shot = {
      timestamp: info.timestamp,
      width,
      height,
      shutter: SHUTTER_STOPS[shutterIdx],
      evComp: optics.mode === 'M' && optics.isoIdx !== 0 ? 0 : optics.evComp,
      apsC: settings.apsC,
      iso: exposure.iso,
      lens: lensMounted ? { name: LENS_SPECS[lensId].name, focalMm, apertureX100 } : undefined,
    };
    const { x, y } = this.focusRegion(settings, optics).center;
    const focusPoint = manualFocus || !lensMounted || this.capped || !this.acquired ? undefined : { x, y };
    const frameState = { optics, exposure, settings, crop, negative: !!raw };
    // Bound the cost of a long exposure. Average actual webcam/studio
    // frames over the selected time, without accumulating display overlays.
    const frame = samples > 1 ? document.createElement('canvas') : out;
    if (frame !== out) {
      frame.width = sensorWidth;
      frame.height = sensorHeight;
    }
    const sample = frame.getContext('2d')!;
    for (let i = 1; i <= samples; i++) {
      const target = started + (duration * i) / samples;
      while (target - performance.now() > 1) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(100, target - performance.now())));
        if (!active()) {
          this.shutterFlashUntil = 0;
          return;
        }
      }
      if (!active()) {
        this.shutterFlashUntil = 0;
        return;
      }
      this.drawSensorFrame(sample, performance.now(), frameState);
      if (samples > 1) {
        ctx.globalAlpha = 1 / i;
        ctx.drawImage(frame, 0, 0);
      }
    }
    ctx.globalAlpha = 1;
    if (frame !== out) frame.width = frame.height = 0;
    let negative: Uint8Array<ArrayBuffer> | undefined;
    let request: Uint8Array | undefined;
    let processed = out;
    if (raw) {
      const preview = document.createElement('canvas');
      preview.width = 960;
      preview.height = 640;
      preview.getContext('2d')!.drawImage(out, 0, 0, 960, 640);
      const jpeg = () =>
        Uint8Array.from(atob(preview.toDataURL('image/jpeg', 0.86).split(',')[1]), (c) => c.charCodeAt(0));
      const embedded = jpeg();
      preview.width = 160;
      preview.height = 106;
      preview.getContext('2d')!.drawImage(out, 0, 0, 160, 106);
      const thumbnail = jpeg();
      let mosaic = ctx;
      if (raw.width !== sensorWidth || raw.height !== sensorHeight) {
        const reduced = document.createElement('canvas');
        reduced.width = raw.width;
        reduced.height = raw.height;
        mosaic = reduced.getContext('2d', { willReadFrequently: true })!;
        mosaic.drawImage(out, 0, 0, raw.width, raw.height);
      }
      if (!recordStill) throw new Error('Missing firmware RAW writer');
      request = rawExposure(
        { ...shot, ...raw },
        embedded,
        settings.rawType,
        (top, rows) => mosaic.getImageData(0, top, raw.width, rows).data,
        thumbnail,
      );
      if (mosaic !== ctx) mosaic.canvas.width = 0;
      const filter = this.lookFilter(settings);
      if (width !== sensorWidth || height !== sensorHeight || filter) {
        processed = document.createElement('canvas');
        processed.width = width;
        processed.height = height;
        const dest = processed.getContext('2d')!;
        dest.save();
        if (filter) dest.filter = filter;
        const src = sourceRect(sensorWidth, sensorHeight, sensorCrop(width, height, 20));
        dest.drawImage(out, src.x, src.y, src.w, src.h, 0, 0, width, height);
        dest.restore();
        out.width = 0;
      }
      this.whiteBalance(processed.getContext('2d')!, width, height, settings);
    }
    const stream =
      settings.heif && !rawOnly && recordStill
        ? await encodeHeif(processed, settings.heif, settings.quality).catch((error) => {
            console.warn('HEIF encoding failed', error);
            return undefined;
          })
        : undefined;
    let heif: Uint8Array<ArrayBuffer> | undefined;
    const previewUrl = processed.toDataURL('image/jpeg', quality);
    let dataUrl: string | undefined;
    if (!request && recordStill) {
      const thumb = document.createElement('canvas');
      thumb.width = 160;
      thumb.height = 106;
      thumb.getContext('2d')!.drawImage(processed, 0, 0, 160, 106);
      request = imageExposure(
        shot,
        Uint8Array.from(atob(thumb.toDataURL('image/jpeg', 0.86).split(',')[1]), (c) => c.charCodeAt(0)),
      );
    }
    processed.width = processed.height = 0;
    if (request && recordStill) {
      if (!active()) return;
      const dimensions = new DataView(request.buffer);
      dimensions.setUint16(136, width, true);
      dimensions.setUint16(138, height, true);
      request[132] = settings.apsC && settings.size === 0 ? 1 : settings.size;
      request[133] = settings.quality;
      request[134] = stream ? settings.heif : 0;
      const companion = rawOnly
        ? undefined
        : (stream ?? Uint8Array.from(atob(previewUrl.split(',')[1]), (c) => c.charCodeAt(0)));
      const result = await recordStill(request, number, companion, info.id);
      negative = result.negative;
      if (stream) heif = result.image;
      else if (result.image) {
        const chunks = [];
        for (let i = 0; i < result.image.length; i += 32768)
          chunks.push(String.fromCharCode(...result.image.subarray(i, i + 32768)));
        dataUrl = 'data:image/jpeg;base64,' + btoa(chunks.join(''));
      }
    }
    dataUrl ??= captureExif(previewUrl, shot);
    const extension = rawOnly ? '.ARW' : heif ? '.HIF' : '.JPG';
    const filename = 'DSC' + String(number).padStart(5, '0') + extension;
    return {
      ...info,
      filename,
      dataUrl,
      rawOnly,
      negative,
      negativeFormat: negative ? ('ARW' as const) : undefined,
      heif,
      focusPoint,
    };
  }

  public metadata(time: number): Omit<CapturedPhoto, 'filename' | 'dataUrl'> {
    const now = new Date(time);
    const ts = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    const lens = LENS_SPECS[this.optics.lensId];
    const shutter = SHUTTER_STOPS[this.optics.shutterIdx] ?? SHUTTER_STOPS[DEFAULT_SHUTTER];

    return {
      id: crypto.randomUUID(),
      timestamp: ts,
      lens: this.optics.lensMounted ? `${lens.name} (${this.optics.focalMm}mm)` : 'Body Only',
      shutter: shutter.label.replace('"', '') + 's',
      aperture: this.optics.lensMounted ? formatAperture(this.optics.apertureX100) : 'F--',
      iso: `ISO ${this.exposure.iso}`,
      source: this.mode,
    };
  }

  private getAudio(): AudioContext {
    if (!this.audioCtx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new AC();
    }
    if (this.audioCtx.state === 'suspended') void this.audioCtx.resume();
    return this.audioCtx;
  }

  private startLoop() {
    let lastDraw = 0;
    const loop = (now: number) => {
      this.rafId = requestAnimationFrame(loop);
      if (this.paused) return;
      const interval = this.mode === 'webcam' ? 33 : 50; // 30fps webcam, 20fps virtual CMOS -> saves CPU for WASM
      if (now - lastDraw < interval) return;
      lastDraw = now;
      this.drawPreview(now);
      this.onTick?.();
    };
    this.rafId = requestAnimationFrame(loop);
  }

  private lookFilter(settings: CameraSettings) {
    const preset = [
      '',
      'saturate(0.92) brightness(1.05)',
      'contrast(0.92) saturate(0.85)',
      'saturate(1.35) contrast(1.1)',
      'saturate(1.45) brightness(1.04)',
      'saturate(0.8) contrast(1.12)',
      'contrast(0.86) brightness(1.09)',
      'brightness(1.14) saturate(0.84)',
      'grayscale(1)',
      'sepia(1)',
    ][settings.look];
    const filters = preset ? [preset] : [];
    // Approximate tonal adjustments on the virtual image plane. Use
    // contrast as a proxy for edge controls without full-frame readback.
    const { contrast, shadows, highlights, fade, sharpness, clarity, sharpnessRange, saturation } = settings;
    const edge = ((sharpness - 4) * (sharpnessRange + 1)) / 4 + (clarity - 1) * 0.7;
    const slope = 1 + contrast * 0.035 + (highlights - shadows) * 0.012 - fade * 0.035 + edge * 0.012;
    const offset = (highlights + shadows) * 0.006 + fade * 0.016;
    if (slope !== 1) filters.push(`contrast(${Math.max(0.25, slope).toFixed(3)})`);
    if (offset) filters.push(`brightness(${(1 + offset * 2).toFixed(3)})`);
    if (saturation && settings.look < 8) filters.push(`saturate(${(1 + saturation / 10).toFixed(2)})`);
    return filters.join(' ');
  }

  private whiteBalance(ctx: CanvasRenderingContext2D, w: number, h: number, settings: CameraSettings) {
    const cast = [
      '',
      '#ffbe68',
      '#ff9c40',
      '#ffb651',
      '#508fff',
      '#81acff',
      '#d6d0ff',
      '#ffc284',
      '#ffaf44',
      '#ffad60',
      '#ff6840',
    ][settings.whiteBalance];
    if (settings.look === 8 || settings.look === 9) return;
    const tint = (color: string, strength: number) => {
      if (!color || !strength) return;
      ctx.save();
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = strength;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    };
    tint(cast, settings.whiteBalance === 1 ? 0.12 : 0.32);
    tint(settings.amber > 0 ? '#ffab32' : '#248bff', Math.abs(settings.amber) * 0.055);
    tint(settings.green > 0 ? '#38ff72' : '#fa31ce', Math.abs(settings.green) * 0.055);
  }

  private drawSensorFrame(
    ctx: CanvasRenderingContext2D,
    now: number,
    {
      negative = false,
      optics = this.optics,
      exposure = this.exposure,
      settings = this.settings,
      crop = sensorCrop(ctx.canvas.width, ctx.canvas.height, optics.focalMm, settings.apsC),
    } = {},
  ) {
    const { width: w, height: h } = ctx.canvas;
    if (this.capped) {
      ctx.fillStyle = '#050505';
      ctx.fillRect(0, 0, w, h);
      return;
    }
    const brightness = exposure.brightness;
    ctx.save();
    const filters: string[] = [];
    // Approximate the measured Fn presets on the virtual sensor. The
    // guest owns the selection. No Sony colour profile is available.
    const look = !negative && this.lookFilter(settings);
    if (look) filters.push(look);
    if (Math.abs(brightness - 1) > 0.03) filters.push(`brightness(${brightness.toFixed(2)})`);
    if (!optics.lensMounted) filters.push(`blur(${Math.min(64, w / 12)}px)`);
    else if (this.mode === 'webcam' && optics.manualFocus) {
      filters.push(`blur(${(Math.abs(optics.focusPosition - 50) * w) / 4000}px)`);
    }
    if (filters.length) ctx.filter = filters.join(' ');
    if (this.mode === 'webcam' && this.video && this.video.readyState >= 2) {
      const vw = this.video.videoWidth || 640;
      const vh = this.video.videoHeight || 480;
      const src = sourceRect(vw, vh, crop);
      ctx.drawImage(this.video, src.x, src.y, src.w, src.h, 0, 0, w, h);
    } else {
      const fullWidth = w / crop.width,
        fullHeight = h / crop.height;
      ctx.translate((w - fullWidth) / 2, (h - fullHeight) / 2);
      const plane = this.focusPlane(optics, settings, crop);
      this.drawVirtualCmosScene(ctx, fullWidth, fullHeight, (now - this.startMs) / 1000, optics, plane);
    }
    ctx.restore();

    if (!negative) this.whiteBalance(ctx, w, h, settings);

    /* Subtle ISO grain when ISO >= 3200 */
    const isoVal = exposure.iso;
    if (isoVal >= 3200) {
      const grainAlpha = Math.min(0.14, Math.log2(isoVal / 1600) * 0.03);
      ctx.save();
      ctx.fillStyle = `rgba(255,255,255,${grainAlpha.toFixed(3)})`;
      const dots = Math.min(420, Math.round((w * h) / 900));
      for (let i = 0; i < dots; i++) {
        ctx.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5);
      }
      ctx.restore();
    }
  }

  private focusPlane(optics: OpticalState, settings: CameraSettings, crop: ReturnType<typeof sensorCrop>) {
    if (optics.manualFocus) return optics.focusPosition;
    const point = this.focusRegion(settings, optics).center;
    return studioDepth(0.5 + (point.x - 0.5) * crop.width, 0.5 + (point.y - 0.5) * crop.height);
  }

  private drawPreview(now: number) {
    const { x, y, w, h } = this.frame;
    const ctx = this.ctx;
    ctx.fillStyle = '#050505';
    ctx.fillRect(0, 0, 640, 480);
    if (this.capped || now < this.shutterFlashUntil) return;

    // Meter and acquire focus from the clean sensor, never the HUD or letterbox.
    const sensor = this.preview.canvas;
    if (sensor.width !== w) sensor.width = w;
    if (sensor.height !== h) sensor.height = h;
    // Use the encoded aspect, not the rounded LCD rectangle, to match a still.
    const { width, height } = this.movie ? { width: 16, height: 9 } : jpegOptions(this.settings);
    const crop = sensorCrop(width, height, this.optics.focalMm, this.settings.apsC);
    this.drawSensorFrame(this.preview, now, { crop });
    const meter = this.optics.mode === 'M' && this.optics.isoIdx !== 0 ? 0 : this.settings.metering;
    if (meter && now - this.lastMeter > 250) {
      if (!this.meter) {
        const sample = document.createElement('canvas');
        sample.width = 16;
        sample.height = 12;
        this.meter = sample.getContext('2d', { willReadFrequently: true })!;
      }
      this.meter.drawImage(sensor, 0, 0, 16, 12);
      const ratio = meteringGain(this.meter.getImageData(0, 0, 16, 12).data, meter);
      this.lastMeter = now;
      this.onMeter?.(2 ** (Math.round(Math.log2(ratio) * 3) / 3));
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.drawImage(sensor, 0, 0);
    if (this.mapEnabled && this.optics.lensMounted && this.mode === 'virtual-cmos') {
      const plane = this.focusPlane(this.optics, this.settings, crop);
      const aperture = this.optics.apertureX100;
      const key = [w, h, plane, aperture, crop.width, crop.height].join('/');
      if (this.mapCache?.key !== key) {
        this.mapCache = { key, layer: focusMapLayer(w, h, plane, aperture, crop) };
      }
      ctx.drawImage(this.mapCache.layer, 0, 0);
    }
    if (this.optics.showLevel) {
      this.drawDigitalLevel(ctx, w, h, this.optics.rollDeg, this.optics.pitchDeg);
    }

    if (
      this.optics.lensMounted &&
      !this.optics.manualFocus &&
      (this.focusInputs.showBox || now < this.afBoxUntil)
    ) {
      if (this.focusInputs.tracking && this.settings.focus === 2 && now >= this.nextCheck) {
        this.acquired = this.sampleFocus();
        this.nextCheck = now + 150;
      }
      const { x: bx, y: by, size: bw } = this.focusRegion(this.settings, this.optics);
      const bh = bw;
      const arm = Math.min(bw, bh) * 0.26;
      ctx.save();
      ctx.strokeStyle = this.acquired ? '#22c55e' : '#ffae42';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(bx, by + arm);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx + arm, by);
      ctx.moveTo(bx + bw - arm, by);
      ctx.lineTo(bx + bw, by);
      ctx.lineTo(bx + bw, by + arm);
      ctx.moveTo(bx, by + bh - arm);
      ctx.lineTo(bx, by + bh);
      ctx.lineTo(bx + arm, by + bh);
      ctx.moveTo(bx + bw - arm, by + bh);
      ctx.lineTo(bx + bw, by + bh);
      ctx.lineTo(bx + bw, by + bh - arm);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  private drawDigitalLevel(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    rollDeg: number,
    pitchDeg: number,
  ) {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = Math.min(w, h) * 0.22;
    const levelRoll = Math.abs(rollDeg) <= 1.0;
    const levelPitch = Math.abs(pitchDeg) <= 1.0;

    ctx.save();
    /* Outer reference ring ticks */
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx - r - 18, cy);
    ctx.lineTo(cx - r - 4, cy);
    ctx.moveTo(cx + r + 4, cy);
    ctx.lineTo(cx + r + 18, cy);
    ctx.stroke();

    /* Rotating horizon bar (roll) */
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((-rollDeg * Math.PI) / 180);
    ctx.strokeStyle = levelRoll ? '#22c55e' : 'rgba(255,255,255,0.9)';
    ctx.lineWidth = levelRoll ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(-r, 0);
    ctx.lineTo(-r * 0.28, 0);
    ctx.moveTo(r * 0.28, 0);
    ctx.lineTo(r, 0);
    ctx.stroke();
    ctx.restore();

    /* Pitch bar */
    const py = cy + Math.max(-42, Math.min(42, pitchDeg * 3.2));
    ctx.strokeStyle = levelPitch ? '#22c55e' : 'rgba(255,255,255,0.85)';
    ctx.lineWidth = levelPitch ? 2.5 : 1.6;
    ctx.beginPath();
    ctx.moveTo(cx - 22, py);
    ctx.lineTo(cx + 22, py);
    ctx.stroke();

    /* Angle readout */
    ctx.fillStyle = levelRoll && levelPitch ? '#4ade80' : 'rgba(255,255,255,0.85)';
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(
      `ROLL ${rollDeg >= 0 ? '+' : ''}${rollDeg.toFixed(1)}°  PITCH ${pitchDeg >= 0 ? '+' : ''}${pitchDeg.toFixed(1)}°`,
      cx,
      cy + r + 42,
    );
    ctx.restore();
  }

  private drawVirtualCmosScene(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    t: number,
    optics: OpticalState,
    plane: number,
  ) {
    /* Golden-hour architectural studio + bokeh scene for instant testing without webcam */
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#162033');
    sky.addColorStop(0.45, '#2b405f');
    sky.addColorStop(0.72, '#8b5e4b');
    sky.addColorStop(1, '#1c1917');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    /* Warm sun glow */
    const sunX = w * (0.68 + Math.sin(t * 0.18) * 0.04);
    const sunY = h * 0.36;
    const glow = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, w * 0.32);
    glow.addColorStop(0, 'rgba(255, 226, 173, 0.85)');
    glow.addColorStop(0.28, 'rgba(251, 146, 60, 0.35)');
    glow.addColorStop(1, 'rgba(251, 146, 60, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    /* Distant mountain silhouette */
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    for (const [x, y] of ridge) ctx.lineTo(w * x, h * y);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    /* Foreground skyline / studio table */
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, h * 0.74, w, h * 0.26);

    /* Aperture-driven bokeh orb scale (F1.4 huge creamy orbs -> F16 tight sharp points) */
    const bokehScale = Math.max(0.28, Math.min(1.65, 2.5 / (optics.apertureX100 / 100)));
    const orbs = [
      { x: 0.22, y: 0.32, r: 0.045, c: 'rgba(253, 186, 116, 0.22)' },
      { x: 0.31, y: 0.44, r: 0.028, c: 'rgba(147, 197, 253, 0.20)' },
      { x: 0.76, y: 0.28, r: 0.055, c: 'rgba(254, 215, 170, 0.24)' },
      { x: 0.84, y: 0.56, r: 0.036, c: 'rgba(248, 113, 113, 0.16)' },
    ];
    for (let i = 0; i < orbs.length; i++) {
      const o = orbs[i];
      const ox = w * (o.x + Math.cos(t * 0.4 + i) * 0.015);
      const oy = h * (o.y + Math.sin(t * 0.35 + i) * 0.015);
      ctx.fillStyle = o.c;
      ctx.beginPath();
      ctx.arc(ox, oy, w * o.r * bokehScale, 0, Math.PI * 2);
      ctx.fill();
    }

    /* The foreground calibration target is sharp at the mid-point of the MF scale. */
    const cx = w * 0.5;
    const cy = h * 0.52;
    const r = Math.min(w, h) * 0.13;
    ctx.save();
    if (optics.lensMounted && plane !== 50) {
      const blur = (Math.abs(plane - 50) * bokehScale * w) / 6400;
      ctx.filter = (ctx.filter === 'none' ? '' : ctx.filter + ' ') + `blur(${blur.toFixed(2)}px)`;
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.42)';
    ctx.lineWidth = Math.max(1.2, w / 480);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - r * 1.4, cy);
    ctx.lineTo(cx - r * 0.4, cy);
    ctx.moveTo(cx + r * 0.4, cy);
    ctx.lineTo(cx + r * 1.4, cy);
    ctx.moveTo(cx, cy - r * 1.4);
    ctx.lineTo(cx, cy - r * 0.4);
    ctx.moveTo(cx, cy + r * 0.4);
    ctx.lineTo(cx, cy + r * 1.4);
    ctx.stroke();

    ctx.restore();
  }

  public destroy() {
    this.setPaused(true);
    this.stopWebcam();
  }
}
