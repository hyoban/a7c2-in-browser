import { test } from 'vite-plus/test';
import assert from 'node:assert/strict';
import {
  FocusInputs,
  UI_EVENT,
  MODE_VALUES,
  encoderEvents,
  inputLine,
  dispatchedInput,
  dialEvent,
  hardwareLine,
} from '../src/cameraInput.ts';
import {
  exposureBias,
  cameraSettings,
  defaultSettings,
  jpegOptions,
  capturePlan,
  videoTiming,
} from '../src/cameraSettings.ts';
import { focusFrame, studioDepth } from '../src/focus.ts';

test('a click, a held key and a switch value of two have distinct wire formats', () => {
  assert.equal(inputLine(1, 0x7095), '1 7095 2');
  assert.equal(inputLine(2, 0x1f1, 1), '2 1f1 3 1');
  assert.equal(inputLine(3, 0x1f1, 0), '3 1f1 3 0');
  assert.equal(inputLine(4, 0x71c9, 2), '4 71c9 3 2');
  assert.throws(() => inputLine(5, -1));
  assert.throws(() => inputLine(6, 0x71c9, 1.5));
});

test('encoder detents retain direction, magnitude and identity', () => {
  for (const [name, code, value] of /** @type {const} */ ([
    ['front', 0x1000001c, 22],
    ['rear', 0x10000016, 30],
    ['wheel', 0x1000001d, 24],
    ['top', 0x10000013, 1024],
  ])) {
    assert.deepEqual(encoderEvents(name, -2), [
      { code, value: -value },
      { code, value: -value },
    ]);
    assert.deepEqual(encoderEvents(name, 1), [{ code, value }]);
    assert.deepEqual(encoderEvents(name, 0), []);
  }
  assert.deepEqual(
    ['AUTO', 'P', 'A', 'S', 'M', '1', '2', '3'].map((mode) => MODE_VALUES[mode]),
    [1, 3, 5, 4, 6, 7, 19, 20],
  );
});

test('read the selected BK4 camera settings without writing the input buffer', () => {
  const bytes = new Uint8Array(36000);
  const v = new DataView(bytes.buffer);
  const count = 0x2d0,
    table = 256 + count * 6;
  v.setUint32(12, 0x424b3400);
  v.setUint32(16, count, true);
  v.setUint32(20, 4096, true);
  v.setUint32(24, 31000, true);
  v.setUint32(28, 4096, true);
  v.setUint16(table - 6, 4096, true);
  for (const [index, value] of [
    [0x1da, 0],
    [0x33e, 19],
    [0x284, 0],
    [0x365, 3],
    [0x36f, 8],
    [0x34e, 2],
    [0x2d1, 0],
    [0x48b, 3],
    [0x2df, 1],
    [0x2b3, 7],
    [0x4c2, 5],
    [0xe66, 3],
    [0xe5a, 0],
    [0x3ad, 0],
    [0x1d6, 1],
    [0x1fc, 2],
    [0x1dc, 3],
    [0x379, 6],
    [0x1e0, 1],
    [0x332, 5],
    [0x1d8, 1],
  ]) {
    v.setUint32(table + index * 6 + 2, 0x1000000 + 31000 + index, true);
    bytes[31000 + index] = value;
  }
  const saved = bytes.slice();
  assert.deepEqual(cameraSettings(bytes), {
    ...defaultSettings,
    rawType: 0,
    evComp: -1 / 3,
    apsC: true,
    whiteBalance: 3,
    look: 8,
    metering: 2,
    silent: true,
    requireLens: true,
    drive: 7,
    timerBurst: 5,
    heif: 1,
    aspect: 2,
    size: 1,
    quality: 3,
    focus: 6,
    focusArea: 3,
    spotSize: 0,
    focusMap: true,
    iso: 5,
    format: 1,
  });
  assert.deepEqual(bytes, saved);
  assert.equal(cameraSettings(bytes).shootingAudio, false);
  const audio = bytes.slice();
  audio[31000 + 0x48b] = 0;
  assert.equal(cameraSettings(audio).shootingAudio, true);
  audio[31000 + 0x48b] = 3;
  assert.equal(cameraSettings(audio).shootingAudio, false);
  const large = bytes.slice();
  large[31000 + 0x1d8] = 4;
  large[31000 + 0x1e0] = 0;
  large[31000 + 0x1fc] = 0;
  assert.equal(jpegOptions(cameraSettings(large)).width, 4608);
  large[31000 + 0x284] = 1;
  assert.equal(jpegOptions(cameraSettings(large)).width, 7008);
  for (const mode of [1, 2]) {
    bytes[31000 + 0x284] = mode;
    assert.equal(cameraSettings(bytes).apsC, false);
  }
  bytes[31000 + 0x3ad] = 1;
  assert.equal(cameraSettings(bytes).focusMap, false);
  assert.equal(defaultSettings.focusMap, false);
  assert.deepEqual(cameraSettings(bytes.slice(0, 1000)), defaultSettings);
  const image = jpegOptions(cameraSettings(bytes));
  assert.equal(image.width * 9, image.height * 16);
  assert.ok(image.quality < jpegOptions(defaultSettings).quality);
});

test('program shift moves both controls by equal stops and respects the lens and shutter limits', async () => {
  const { shiftProgram, DEFAULT_SHUTTER, SHUTTER_STOPS } = await import('../src/cameraTelemetry.ts');
  const start = { lensId: 'fe2070g', apertureX100: 400, shutterIdx: DEFAULT_SHUTTER };
  assert.equal(SHUTTER_STOPS[start.shutterIdx].label, '1/125');
  assert.deepEqual(shiftProgram(start, -1), { apertureX100: 400, shutterIdx: DEFAULT_SHUTTER });
  const next = shiftProgram(start, 3);
  assert.equal(next.apertureX100, 560);
  assert.equal(SHUTTER_STOPS[next.shutterIdx].label, '1/60');
  const last = SHUTTER_STOPS.length - 1;
  assert.deepEqual(shiftProgram({ ...start, shutterIdx: last }, 4), { apertureX100: 400, shutterIdx: last });
});

test('all size and aspect combinations stay inside their sensor bounds', () => {
  for (const [size, max] of [7008, 4608, 3504].entries()) {
    for (const [aspect, [x, y]] of [
      [3, 2],
      [4, 3],
      [16, 9],
      [1, 1],
    ].entries()) {
      const { width, height } = jpegOptions({ ...defaultSettings, size, aspect });
      assert.ok(Math.abs(width - (height * x) / y) < 8);
      assert.ok(width <= max && height <= (max * 2) / 3);
      assert.ok(width % 2 === 0 && height % 2 === 0);
    }
  }
});

test('focus area follows the AF point except for Center Fix and scales spot sizes', () => {
  const frame = (area, size = 1) => focusFrame(area, size, 0.25, 0.75);
  assert.equal(frame(2).x, 0.5);
  assert.equal(frame(2).y, 0.5);
  assert.equal(frame(1).x, 0.25);
  assert.equal(frame(1).y, 0.75);
  assert.ok(frame(1).width > frame(3).width);
  assert.ok(frame(3, 0).width < frame(3).width);
  assert.ok(frame(3).width < frame(3, 2).width);
  assert.ok(frame(4).width > frame(3, 2).width);
});

test('studio focus map separates near table, calibration target, mountains and sky', () => {
  assert.equal(studioDepth(0.5, 0.52), 50);
  assert.ok(studioDepth(0.5, 0.8) < 50);
  assert.ok(studioDepth(0.5, 0.95) < studioDepth(0.5, 0.8));
  assert.ok(studioDepth(0.2, 0.68) > 50);
  assert.ok(studioDepth(0.2, 0.68) < studioDepth(0.2, 0.2));
});

test('only complete tagged UI dispatches have a receipt', () => {
  assert.deepEqual(dispatchedInput('13 0x2070000 835 835 0\n'), {
    seq: 13,
    event: 0x2070000,
    before: 835,
    after: 835,
    result: 0,
  });
  for (const line of ['', '0 23 835 835 0', '1 2 3 4', '1 NaN 2 3 4'])
    assert.equal(dispatchedInput(line), undefined);
  assert.equal(dialEvent(0x2070000), undefined);
  for (const [i, encoder] of ['front', 'rear', 'wheel', 'top'].entries()) {
    assert.deepEqual(dialEvent(0x2050000 + i * 2), { encoder, steps: 1 });
    assert.deepEqual(dialEvent(0x2050001 + i * 2), { encoder, steps: -1 });
  }
});

test('timer and movie modes keep capture separate from playback', () => {
  assert.deepEqual(capturePlan(defaultSettings), { delay: 0, count: 1 });
  assert.deepEqual(capturePlan({ ...defaultSettings, drive: 5, timer: 2 }), { delay: 2, count: 1 });
  assert.deepEqual(capturePlan({ ...defaultSettings, drive: 7, timerBurst: 4 }), { delay: 5, count: 5 });
  const movie = { ...defaultSettings, movieFormat: 8, hdRate: 1, sqRate: 3, sqCapture: 13 };
  assert.deepEqual(videoTiming(movie, false), { playback: 50, capture: 50 });
  assert.deepEqual(videoTiming(movie, true), { playback: 25, capture: 3 });
});

test('device bus carries current focal length, lens switches and LCD pose', () => {
  assert.equal(
    hardwareLine({
      battery: true,
      card: true,
      mounted: true,
      manualFocus: true,
      evf: true,
      hdmi: true,
      charge: 72,
      drive: 2,
      focalMm: 51.5,
      focusPosition: 48,
      afX: 0.3196,
      afY: 0.7,
      open: 176,
      swivel: -90,
      lens: 'fe2070g',
    }),
    '685 72 2 515 48 320 700 176 -90 fe2070g',
  );
});

test('FAT free space excludes reserved clusters and tracks guest allocations', async () => {
  const { SdImage } = await import('../src/sdImage.ts');
  const sd = new SdImage(),
    available = sd.freeBytes();
  assert.equal(available, Math.floor((1048576 - 545) / 16) * 8192);
  sd.write(516, Uint8Array.of(3, 0, 255, 255));
  assert.equal(sd.freeBytes(), available - 16384);
  sd.write(516, new Uint8Array(4));
  assert.equal(sd.freeBytes(), available);
});

test('virtual metering is neutral for flat light and distinguishes center and highlight', async () => {
  const { meteringGain } = await import('../src/cameraSettings.ts');
  const pixels = new Uint8ClampedArray(16 * 12 * 4).fill(90);
  for (let mode = 0; mode <= 4; mode++) assert.ok(Math.abs(meteringGain(pixels, mode) - 1) < 0.001);
  pixels.fill(255, 87 * 4, 89 * 4);
  assert.ok(meteringGain(pixels, 2) < meteringGain(pixels, 1));
  assert.ok(meteringGain(pixels, 4) < meteringGain(pixels, 3));
  assert.equal(meteringGain(pixels, 0), 1);
});

test('DOS aliases are stable, and JPEG and HIF use distinct playback keys', async () => {
  const { cardName, stillPath } = await import('../src/sdImage.ts');
  assert.equal(cardName('DSC00001.JPG', 'id'), 'DSC00001.JPG');
  assert.equal(cardName('C123.WEBM', 'one'), 'C123.WBM');
  const alias = cardName('C1798024801234.WEBM', 'one');
  assert.match(alias, /^V[A-Z0-9]{7}\.WBM$/);
  assert.notEqual(alias, cardName('C1798024801234.WEBM', 'one', 1));
  assert.equal(stillPath(7), '/DCIM/100MSDCF/DSC00007.JPG');
  assert.equal(stillPath(100007), '/DCIM/100MSDCF/DSC00007.HIF');
  assert.equal(stillPath(200007), '/DCIM/100MSDCF/DSC00007.ARW');
  for (const key of [0, -1, NaN, 100000, 200000, 300001]) assert.equal(stillPath(key), '');
});

test('panel input keeps both axes and phases, including the bottom right pixel', async () => {
  const { panelContact } = await import('../src/cameraInput.ts');
  assert.equal(panelContact(0, 0, 1), 1);
  assert.equal(panelContact(0.5, 0.5, 2), (320 * 65536 + 240) * 4 + 2);
  assert.equal(panelContact(1, 1, 0), (639 * 65536 + 479) * 4);
  for (const v of [-0.01, NaN, Infinity, 1.01]) assert.equal(panelContact(0.5, v, 0), undefined);
  assert.equal(dispatchedInput('2 123 835 835 0 32768').inhibit, 0x8000);
  assert.equal(dispatchedInput('2 123 835 835 0 4294967296'), undefined);
});

test('metering preserves the priority control, lens limits and manual exposure', async () => {
  const { meteredExposure, ISO_STOPS, SHUTTER_STOPS, DEFAULT_SHUTTER } =
    await import('../src/cameraTelemetry.ts');
  const state = {
    lensId: 'fe2070g',
    focalMm: 20,
    apertureX100: 400,
    shutterIdx: DEFAULT_SHUTTER,
    isoIdx: ISO_STOPS.findIndex((s) => !s.auto && s.value === 400),
    mode: 'M',
    evComp: 0,
  };
  const manual = meteredExposure(state);
  assert.equal(manual.brightness, 1);
  assert.deepEqual(meteredExposure({ ...state, evComp: 2 }, 2), manual);
  assert.equal(meteredExposure({ ...state, isoIdx: 0, evComp: 1 }).iso, 800);
  const a = meteredExposure({ ...state, mode: 'A', apertureX100: 800 });
  assert.equal(a.apertureX100, 800);
  assert.equal(SHUTTER_STOPS[a.shutterIdx].label, '1/30');
  const s = meteredExposure({ ...state, mode: 'S', evComp: 2 });
  assert.equal(s.apertureX100, 400);
  assert.equal(s.shutterIdx, DEFAULT_SHUTTER);
});

test('JPEG rating adds XMP without replacing EXIF or touching entropy-coded bytes', async () => {
  const { ratedJpeg } = await import('../src/jpegRating.ts');
  const exif = [255, 216, 255, 225, 0, 8, 69, 120, 105, 102, 0, 0];
  const scan = [255, 218, 0, 2, 44, 255, 0, 13, 255, 217];
  const jpeg = Uint8Array.of(...exif, ...scan);
  const rated = ratedJpeg(jpeg, 4);
  assert.deepEqual(Array.from(rated.subarray(0, exif.length)), exif);
  assert.deepEqual(Array.from(rated.subarray(-scan.length)), scan);
  assert.match(new TextDecoder().decode(rated), /xmp:Rating="4"/);
  assert.equal(ratedJpeg(jpeg, 6), undefined);
  assert.equal(ratedJpeg(jpeg.slice(0, 9), 1), undefined);
});

test('shutter integration uses the selected duration while bounding frame samples', async () => {
  const { exposureTiming, SHUTTER_STOPS, DEFAULT_SHUTTER } = await import('../src/cameraTelemetry.ts');
  assert.deepEqual(exposureTiming(DEFAULT_SHUTTER), { duration: 8, samples: 1 });
  assert.deepEqual(exposureTiming(SHUTTER_STOPS.length - 1), { duration: 30000, samples: 12 });
  assert.ok(exposureTiming(SHUTTER_STOPS.findIndex((s) => s.den === 4)).samples > 1);
});

test('touch AF requires the native cancel icon, focus feedback requires contrast', async () => {
  const { touchFocusVisible, focusContrast } = await import('../src/focus.ts');
  const frame = new Uint8ClampedArray(640 * 480 * 4);
  assert.equal(focusContrast(frame.subarray(0, 256)), false);
  frame.set([200, 200, 200, 255]);
  assert.equal(focusContrast(frame.subarray(0, 256)), true);
  const line = (y) => frame.fill(255, 4 * (640 * y + 452), 4 * (640 * y + 508));
  line(40);
  assert.equal(touchFocusVisible(frame), false);
  line(75);
  assert.equal(touchFocusVisible(frame), true);
});

test('signed BK4 shifts and creative adjustments follow their selected preset', () => {
  const bytes = new Uint8Array(37500);
  const v = new DataView(bytes.buffer);
  const sections = 0x2d0,
    table = 256 + sections * 6,
    start = 31700;
  v.setUint32(12, 0x424b3400);
  v.setUint32(16, sections, true);
  v.setUint32(20, 4096, true);
  v.setUint32(24, start, true);
  v.setUint32(28, 4096, true);
  v.setUint16(table - 6, 4096, true);
  for (const index of [0x365, 0x36f]) {
    v.setUint32(table + index * 6 + 2, 0x1000000 + start + index, true);
    bytes[start + index] = 1;
  }
  let ptr = start;
  for (const [index, value] of [
    [0xc4b, 500],
    [0xc4d, -1500],
    [0xc6b, 250],
    [0xcde, -2],
    [0xcfe, 3],
    [0xd1e, -4],
    [0xd3e, 2],
    [0xd5e, 4],
    [0xd7e, 6],
    [0xd9e, 1],
    [0xdbe, 5],
  ]) {
    v.setUint32(table + index * 6 + 2, 0x4000000 + ptr, true);
    v.setInt32(ptr, value, true);
    ptr += 4;
  }
  const s = cameraSettings(bytes);
  assert.deepEqual(
    [
      s.amber,
      s.green,
      s.contrast,
      s.highlights,
      s.shadows,
      s.fade,
      s.saturation,
      s.sharpness,
      s.sharpnessRange,
      s.clarity,
    ],
    [-1.5, 0.25, -2, 3, -4, 2, 4, 6, 1, 5],
  );
  bytes[start + 0x365] = 0;
  assert.equal(cameraSettings(bytes).amber, 0.5);
  v.setUint32(table + 0xc4b * 6 + 2, 0x4000000 + start + 4095, true);
  assert.equal(cameraSettings(bytes).amber, 0);
});

test('BK4 exposure compensation supports signed third and half stops on the same dial', () => {
  assert.deepEqual([0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 26, 40, 255, undefined].map(exposureBias), [
    -5,
    -1,
    -2 / 3,
    -1 / 2,
    -1 / 3,
    0,
    1 / 3,
    1 / 2,
    2 / 3,
    1,
    1.5,
    5,
    0,
    0,
  ]);
});

test('capture EXIF retains the JPEG scan, focal length and extended ISO through XMP rating', async () => {
  const { captureExif } = await import('../src/captureExif.ts');
  const { ratedJpeg } = await import('../src/jpegRating.ts');
  const prefix = 'data:image/jpeg;base64,';
  const scan = [255, 218, 0, 2, 1, 2, 255, 0, 255, 217];
  const shot = {
    timestamp: '2026-12-29 12:34:56',
    width: 4608,
    height: 3072,
    shutter: { num: 1, den: 125 },
    iso: 102400,
    evComp: -2 / 3,
    apsC: true,
    lens: { name: 'FE 20-70mm F4 G', focalMm: 53, apertureX100: 560 },
  };
  for (const head of [
    [255, 216],
    [255, 216, 255, 224, 0, 7, 74, 70, 73, 70, 0],
  ]) {
    const uri = captureExif(prefix + btoa(String.fromCharCode(...head, ...scan)), shot);
    const encoded = Uint8Array.from(atob(uri.slice(prefix.length)), (c) => c.charCodeAt(0));
    const jpeg = ratedJpeg(encoded, 3);
    assert.deepEqual(Array.from(jpeg.subarray(0, head.length)), head);
    assert.deepEqual(Array.from(jpeg.subarray(-scan.length)), scan);
    const view = new DataView(jpeg.buffer, head.length + 10);
    const field = (offset, tag) => {
      for (let i = 0; i < view.getUint16(offset, true); i++) {
        const entry = offset + 2 + i * 12;
        if (view.getUint16(entry, true) === tag) return view.getUint32(entry + 8, true);
      }
      assert.fail('Missing EXIF tag ' + tag.toString(16));
    };
    const dir = field(8, 0x8769);
    assert.equal(field(dir, 0x8833), shot.iso);
    assert.equal(view.getUint32(field(dir, 0x920a), true), 53);
    assert.equal(field(dir, 0xa405), 80);
    assert.equal(view.getInt32(field(dir, 0x9204), true), -4);
    assert.equal(view.getUint32(field(dir, 0x9204) + 4, true), 6);
    assert.equal(view.getUint32(field(dir, 0x829a) + 4, true), 125);
    assert.match(new TextDecoder().decode(jpeg), /2026:12:29 12:34:56/);
  }
});

test('the A detent follows the last numeric stop on each lens', async () => {
  const { LENS_SPECS } = await import('@hyoban/a7c2-model');
  const { turnApertureRing } = await import('../src/cameraTelemetry.ts');
  for (const lens of Object.values(LENS_SPECS)) {
    const turn = (value, delta) => turnApertureRing(lens, value, delta, false);
    assert.equal(turn(null, -1), lens.apertureMaxX100);
    assert.equal(turn(lens.apertureMaxX100, 1), null);
    assert.equal(turn(null, 1), null);
    assert.equal(turn(null, -100), lens.apertureMinX100);
    assert.equal(turn(lens.apertureMinX100, 100), null);
  }
});

test('S1 and AF-ON overlap without duplicate acquisition or early release', () => {
  const { HALF, RELEASE, AF_ON, AF_OFF } = UI_EVENT;
  for (const [down, up, other, end] of [
    [HALF, RELEASE, AF_ON, AF_OFF],
    [AF_ON, AF_OFF, HALF, RELEASE],
  ]) {
    const focus = new FocusInputs();
    assert.equal(focus.update(down), true);
    for (const event of [down, other, up, up]) {
      assert.equal(focus.update(event), false);
      assert.equal(focus.tracking, true);
    }
    assert.equal(focus.update(end), false);
    assert.equal(focus.tracking, false);
    assert.equal(focus.update(other), true);
  }
});

test('lens hold freezes continuous AF and never initiates acquisition', () => {
  const focus = new FocusInputs();
  focus.setLocked(true);
  assert.equal(focus.tracking, false);
  assert.equal(focus.update(UI_EVENT.HALF), false);
  assert.equal(focus.tracking, false);
  focus.setLocked(false);
  assert.equal(focus.tracking, true);
  focus.setLocked(true);
  assert.equal(focus.tracking, false);
  focus.update(UI_EVENT.RELEASE);
  assert.equal(focus.showBox, true);
  focus.setLocked(false);
  assert.equal(focus.tracking, false);
  focus.update(UI_EVENT.AF_ON);
  focus.reset();
  assert.equal(focus.update(UI_EVENT.AF_ON), true);
});
