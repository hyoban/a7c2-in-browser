// Optional integration test. Run with Chrome, playwright-core, a local Vite
// server and a completed v2.01 setup backup. Uses a disposable browser profile.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const backup = await readFile(process.argv[2]);
assert.equal(backup.length, 2390264);
const url = new URL(process.argv[3] ?? 'http://127.0.0.1:5173/');
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--experimental-wasm-jspi'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Observe the same controller the model uses without a production debug API.
  await page.route('**/src/firmware.ts*', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace('this.vm = vm;', 'this.vm = vm; window.camera = this;');
    await route.fulfill({ response, body });
  });
  if (process.env.TEST_STARTUP_SOUND)
    await page.addInitScript(() => {
      window.startupSounds = [];
      const start = Reflect.get(AudioBufferSourceNode.prototype, 'start');
      AudioBufferSourceNode.prototype.start = function (...args) {
        const b = this.buffer;
        if (b?.length === 4032 && b.sampleRate === 48000)
          window.startupSounds.push(Math.max(...b.getChannelData(0)));
        return Reflect.apply(start, this, args);
      };
    });
  await page.goto(url.href);
  const stars = await page.evaluate(async (encoded) => {
    const { saveNvram } = await import('/src/nvram.ts');
    await saveNvram({
      backup: Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)),
      setupComplete: true,
      guideSeen: true,
      writeCount: 1,
      updatedAt: Date.now(),
    });
    const { ratedJpeg, jpegRating } = await import('/src/jpegRating.ts');
    const canvas = document.createElement('canvas');
    let bytes = Uint8Array.from(atob(canvas.toDataURL('image/jpeg').split(',')[1]), (c) => c.charCodeAt(0));
    return [5, 2, 0].map((n) => {
      bytes = ratedJpeg(bytes, n);
      return jpegRating(bytes);
    });
  }, backup.toString('base64'));
  assert.deepEqual(stars, [5, 2, 0]);
  await page.reload();
  // Coordinates are measured with the part card open. Closing it centers
  // the model in the full window.
  const at = async (x, y) => [x + ((await page.locator('.part-card').isVisible()) ? 0 : 173), y];
  let firstBoot = true;
  const power = async (off = false) => {
    if (!process.env.TEST_POWER_DRAG || (!off && !firstBoot)) return page.locator('.power-btn').click();
    const picker = page.locator('.part-picker select');
    await picker.selectOption('power-switch');
    await page.waitForTimeout(1800);
    // The initial preset is 1x, and boot moves the model to 1.5x.
    const [x, y] = await at(...(off ? [517, 458] : [617, 535]));
    const drag = async (dx, dy, cancel = false) => {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 7 });
      if (cancel) await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await page.mouse.up();
    };
    if (!off) {
      firstBoot = false;
      await drag(-17, 23, true);
      await page.waitForTimeout(800);
      await drag(-4, 5);
      await page.waitForTimeout(800);
      assert.equal(await page.evaluate(() => !!window.camera), false);
    }
    await drag(off ? 17 : -17, off ? -23 : 23);
  };
  const boot = async () => {
    await power();
    await page.waitForFunction(() => window.camera?.live, null, { timeout: 90000 });
    await page.waitForFunction(() => camera.inputTrace().some((s) => s.includes('unhandled-sync')));
  };
  await boot();
  if (process.env.TEST_SELF_TIMER) {
    // Default photo profile, single shooting → 10-second self-timer.
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => camera.activeScreen === 0xd4);
    for (const key of ['ArrowDown', 'ArrowDown', 'Enter']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(200);
    }
    await page.waitForFunction(() => camera.live && camera.lastSettings.drive === 5);
    const start = async () => {
      await page.keyboard.press('Space');
      await page.getByText(/自拍倒计时 10 秒/).waitFor({ timeout: 2000 });
    };
    const cancelled = async () => {
      await page.getByText('已取消自拍', { exact: true }).waitFor({ timeout: 1000 });
      assert.ok(await page.evaluate(() => camera.live && camera.lastSettings.drive === 5));
    };
    await start();
    await page.evaluate(() => {
      const start = Reflect.get(AudioBufferSourceNode.prototype, 'start');
      window.buttonClicks = 0;
      AudioBufferSourceNode.prototype.start = function (...args) {
        if (Math.abs(this.buffer.duration - 0.015) < 0.0001) window.buttonClicks++;
        return Reflect.apply(start, this, args);
      };
    });
    await page.mouse.move(...(await at(870, 481)));
    await page.mouse.down();
    await page.waitForTimeout(830);
    await page.mouse.up();
    await cancelled();
    assert.equal(await page.evaluate(() => window.buttonClicks), 1);
    // A brief Fn visit fits entirely between countdown ticks. It must
    // invalidate this exposure even when the next frame is live again.
    await start();
    await page.mouse.click(...(await at(878, 352)));
    await page.waitForFunction(() => camera.activeScreen === 0xc2);
    await page.getByText('已取消自拍', { exact: true }).waitFor({ timeout: 800 });
    await page.mouse.click(...(await at(878, 352)));
    await page.waitForFunction(() => camera.live);
    await cancelled();
    assert.equal(await page.evaluate(() => window.buttonClicks), 3);
    await start();
    await page.keyboard.down('ArrowLeft');
    await page.keyboard.down('ArrowLeft');
    await page.keyboard.up('ArrowLeft');
    await cancelled();
    // A cancelled wait must release the capture lock before the next press.
    await start();
    await page.keyboard.press('Space');
    await cancelled();
    await start();
    await page.keyboard.press('Space');
    await cancelled();
    assert.deepEqual(
      await page.evaluate(async () => {
        const { loadPhotos, loadPending } = await import('/src/nvram.ts');
        return [
          (await loadPhotos()).length,
          (await loadPending()).length,
          camera.inputTrace().filter((s) => /exposure started| S2$/.test(s)).length,
        ];
      }),
      [0, 0, 5],
    );
    assert.deepEqual(errors, []);
    console.log('Passed native self-timer selection, wheel hold, keyboard repeat and immediate restart');
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => camera.activeScreen === 0xd4);
    for (const key of ['ArrowUp', 'ArrowUp', 'Enter']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(200);
    }
    await page.waitForFunction(() => camera.live && camera.lastSettings.drive === 0);
  }
  // Optional 2.01 backup with the Main tab selected and Start/End off.
  if (process.env.TEST_STARTUP_SOUND) {
    // Earlier self-timer trials intentionally generate S2 and focus events.
    const since = await page.evaluate(() => performance.now());
    assert.deepEqual(await page.evaluate(() => window.startupSounds), []);
    await page.keyboard.press('m');
    await page.waitForTimeout(1200);
    // Setup → Sound Option → Audio Signal(Start/End) → On
    for (const key of [
      'LEFT',
      'LEFT',
      'UP',
      'UP',
      'RIGHT',
      ...Array(9).fill('DOWN'),
      'RIGHT',
      'DOWN',
      'DOWN',
      'DOWN',
      'ENTER',
      'UP',
      'ENTER',
    ]) {
      await page.evaluate(async (name) => {
        const { SONY_KEY } = await import('/src/constants/sonyKeys.ts');
        await camera.sendKey(SONY_KEY[name], name);
      }, key);
      await page.waitForTimeout(195);
    }
    await page.waitForTimeout(1400);
    // A short physical press should return from Sound Option without S2.
    const picker = page.locator('.part-picker select');
    await picker.selectOption('shutter');
    await page.waitForTimeout(1800);
    assert.equal(await page.evaluate(() => camera.activeScreen), 0x2e1);
    await page.mouse.click(...(await at(544, 442)));
    await page.waitForFunction(
      () => camera.live && camera.inputTrace().some((s) => s.endsWith(' S1 navigation up')),
      null,
      { timeout: 3500 },
    );
    const actions = await page.evaluate(
      (start) =>
        camera
          .inputTrace()
          .filter((s) => parseInt(s, 10) >= start)
          .flatMap((s) => s.match(/(?:S1 navigation(?: up)?|S2|contrast acquired)$/g) ?? []),
      since,
    );
    assert.deepEqual(actions, ['S1 navigation', 'S1 navigation up']);
    await picker.selectOption('lcd');
    await page.waitForTimeout(1800);
    await power(true);
    await page.waitForFunction(() => camera.status.phase === 'idle');
    await boot();
    const peaks = await page.evaluate(() => window.startupSounds);
    assert.equal(peaks.length, 1);
    assert.ok(peaks[0] > 0 && peaks[0] < 1);
  }
  // Rear view at 1440 × 900. Hit the physical Fn button, then the
  // metering tile on the actual LCD mesh through the raycaster.
  await page.mouse.click(...(await at(878, 352)));
  await page.waitForFunction(() => camera.activeScreen === 0xc2);
  // Check the first opening before another input can repair a partial grid.
  // The default photo layout has a bright glyph in each of its 12 slots.
  // Ignore the borders, orange selection background and live image above.
  await page.waitForFunction(
    () => {
      if (camera.activeScreen !== 0xc2) return false;
      const pixels = camera.imgData.data;
      for (let tile = 0; tile < 12; tile++) {
        const left = Math.floor(((tile % 6) * 640) / 6);
        const top = 306 + Math.floor(tile / 6) * 60;
        let bright = 0;
        for (let y = top + 6; y < top + 54; y += 2) {
          for (let x = left + 10; x < left + 96; x += 2) {
            const i = (y * 640 + x) * 4;
            if (pixels[i + 1] > 130 && pixels[i + 2] > 130) bright++;
          }
        }
        if (bright < 6) return false;
      }
      return true;
    },
    null,
    { timeout: 3000 },
  );
  await page.mouse.click(...(await at(431, 521)));
  await page.waitForFunction(() => camera.activeScreen === 0xd4);
  await page.mouse.click(...(await at(560, 535)));
  await page.waitForFunction(() => camera.live);
  await page.evaluate(() => {
    const busy = camera.onCardBusy;
    window.cardEvents = [];
    camera.onCardBusy = (value) => {
      window.cardEvents.push(value);
      busy?.(value);
    };
  });
  if (process.env.TEST_RAW) {
    // Omit RawInfo area 9 to exercise the Sony input check (-5). The
    // next real capture must still work with a new sequence number.
    assert.equal(
      await page.evaluate(async () => {
        const input = new Uint8Array(160 + 4 + 8);
        new Uint32Array(input.buffer).set([2, 2, 0, 4, 1, 125, 400]);
        input.set([255, 216, 255, 217], 160);
        try {
          await camera.recordStill(input);
        } catch {
          return camera.inputTrace().some((s) => /RecordStill _check_error #\d+ rc=-5$/.test(s));
        }
        return false;
      }),
      true,
    );
    const failed = await page.evaluate(() => window.cardEvents.splice(0));
    assert.ok(failed.includes(true));
    assert.equal(failed.at(-1), false);
  }
  if (process.env.TEST_NO_HEVC) await page.route('**/hevc/encoder.mjs', (route) => route.abort());
  if (process.env.TEST_WRITE_FAILURE) {
    // The actual guest SD worker must reject this nonexistent source.
    await page.evaluate(() => {
      // Exercise the low-space staging path. Fail only its first write.
      const fit = camera.canFit.bind(camera);
      let rejected = false;
      camera.canFit = (...sizes) => {
        if (!rejected && sizes[0] > 512 * 1024) {
          rejected = true;
          return false;
        }
        return fit(...sizes);
      };
      camera.hostFs.writeFile('/sd_cmd', () => camera.sdCommand.replace('/DSC00001.JPG', '/MISSING.JPG'));
    });
    await page.keyboard.press('Space');
    await page.waitForFunction(() =>
      camera.inputTrace().some((s) => s.includes('Fsys /DCIM/') && s.endsWith(' error')),
    );
    await page.waitForFunction(() => !camera.staged);
    assert.deepEqual(
      await page.evaluate(async () => {
        const db = await import('/src/nvram.ts');
        return [(await db.loadPhotos()).length, (await db.loadPending()).length];
      }),
      [0, 1],
    );
    await page.reload();
    await boot();
    await page
      .getByRole('button', { name: /虚拟 SD 卡/ })
      .first()
      .click();
    await page.getByRole('button', { name: '重试写卡' }).click();
    await page.keyboard.press('Escape');
  } else if (process.env.TEST_PHYSICAL) {
    const since = await page.evaluate(() => performance.now());
    const waitAction = (label) =>
      page.waitForFunction(
        ([start, suffix]) =>
          camera.live &&
          camera.inputTrace().some((s) => parseInt(s, 10) >= start && s.endsWith(' ' + suffix)),
        [since, label],
      );
    const fromFn = process.env.TEST_PHYSICAL === 'fn';
    if (fromFn) {
      await page.mouse.click(...(await at(878, 352)));
      await page.waitForFunction(() => camera.activeScreen === 0xc2);
      await page.evaluate(() => {
        window.focusTones = 0;
        const start = Reflect.get(OscillatorNode.prototype, 'start');
        OscillatorNode.prototype.start = function (...args) {
          window.focusTones++;
          return Reflect.apply(start, this, args);
        };
      });
    }
    const picker = page.locator('.part-picker select');
    await picker.selectOption('shutter');
    await page.waitForTimeout(1800); // Camera move to the top plate.
    await page.mouse.move(...(await at(544, 442)));
    await page.mouse.down();
    const down = fromFn ? 'S1 navigation' : 'S1 down';
    await waitAction(down);
    if (fromFn) {
      const focus = await page.evaluate(
        (start) => ({
          acquired: camera
            .inputTrace()
            .filter((s) => parseInt(s, 10) >= start && s.endsWith('sensor contrast acquired')).length,
          tones: window.focusTones,
          audible:
            camera.lastSettings.shootingAudio &&
            !camera.lastSettings.silent &&
            camera.lastSettings.focus !== 2,
        }),
        since,
      );
      assert.equal(focus.acquired, 1);
      assert.equal(focus.tones, focus.audible ? 2 : 0);
    }
    await page.mouse.move(...(await at(544, 474)), { steps: 6 });
    await waitAction('S2');
    await page.mouse.up();
    await waitAction('S1 up');
    assert.deepEqual(
      await page.evaluate(
        (start) =>
          camera
            .inputTrace()
            .filter((s) => parseInt(s, 10) >= start)
            .flatMap((s) => s.match(/(?:S1 navigation|S1 down|S2|S1 up)$/g) ?? []),
        since,
      ),
      [down, 'S2', 'S1 up'],
    );
    await picker.selectOption('lcd');
  } else if (process.env.TEST_SELF_TIMER) {
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => camera.activeScreen === 0xd4);
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'Enter']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(250);
    }
    await page.waitForFunction(
      () => camera.live && camera.lastSettings.drive === 5 && camera.lastSettings.timer === 2,
    );
    await page.keyboard.press('Space');
    await page.getByText(/自拍倒计时 2 秒/).waitFor({ timeout: 3000 });
    await page.waitForFunction(() =>
      camera.inputTrace().some((s) => s.endsWith('sensor exposure started 1')),
    );
    assert.equal(await page.getByText(/自拍倒计时/).count(), 0);
  } else await page.keyboard.press('Space');
  await page.waitForFunction(() =>
    camera.inputTrace().some((s) => s.includes('Fsys /DCIM/') && s.endsWith(' ok')),
  );
  const files = () =>
    page.evaluate(async () => (await (await import('/src/nvram.ts')).loadPhotos()).map((p) => p.id));
  // A paired shot receives two Fsys acknowledgements before gallery commit.
  await page.waitForFunction(() => camera.inputTrace().some((s) => s.endsWith('gallery committed count=1')));
  assert.equal(
    await page.evaluate(async () => (await (await import('/src/nvram.ts')).loadPending()).length),
    0,
  );
  // Optional runs use a 3:2, full-frame L backup with the indicated format.
  const raw = process.env.TEST_RAW;
  const heif = process.env.TEST_HEIF;
  if (raw || heif || process.env.TEST_LARGE) {
    const result = await page.evaluate(async () => {
      const [photo] = await (await import('/src/nvram.ts')).loadPhotos();
      const img = new Image();
      img.src = photo.dataUrl;
      await img.decode();
      const trace = camera.inputTrace();
      const hif = photo.heif && new TextDecoder('latin1').decode(photo.heif.subarray(0, 300000));
      const result = {
        receipt: trace.find((s) => s.includes(' DMM shares=')),
        events: window.cardEvents,
        formats:
          hif &&
          [...hif.matchAll(/hvcC/g)].map(({ index }) => [
            photo.heif[index + 20] & 3,
            8 + (photo.heif[index + 21] & 7),
            8 + (photo.heif[index + 22] & 7),
          ]),
        heif: hif?.slice(4, 8) === 'ftyp' && hif.includes('hvcC') && hif.includes('ILCE-7CM2'),
        width: img.naturalWidth,
        height: img.naturalHeight,
        name: photo.filename,
        writes: trace.filter((s) => s.includes('Fsys /DCIM/')),
      };
      if (!photo.negative) return result;
      const bytes = photo.negative;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
      const field = (dir, tag) => {
        for (let i = 0; i < view.getUint16(dir, true); i++) {
          const pos = dir + 2 + i * 12;
          if (view.getUint16(pos, true) === tag) return view.getUint32(pos + 8, true);
        }
        throw new Error('Missing TIFF tag ' + tag);
      };
      const root = view.getUint32(4, true);
      const sub = field(root, 330);
      const exif = field(root, 0x8769);
      const thumb = view.getUint32(root + 2 + view.getUint16(root, true) * 12, true);
      const startThumb = field(thumb, 513);
      const endThumb = startThumb + field(thumb, 514);
      const image = await createImageBitmap(
        new Blob([bytes.subarray(startThumb, endThumb)], { type: 'image/jpeg' }),
      );
      const thumbnail = [image.width, image.height];
      image.close();
      const start = field(sub, 273);
      const end = start + field(sub, 279);
      const software = field(root, 305);
      const { arwPreview } = await import('/src/sensorRaw.ts');
      return {
        ...result,
        thumbnail,
        checked: trace.some((s) => /RecordStill _check_error #\d+ rc=0$/.test(s)),
        serialized: trace.some((s) => /guest ARW #\d+ rc=0 bytes=\d+$/.test(s)),
        preview: !!arwPreview(bytes),
        complete: end <= bytes.length && bytes.length - end < 4096,
        iso: field(exif, 0x8833),
        lens: field(exif, 0xa434),
        software: new TextDecoder().decode(bytes.subarray(software, software + 15)),
        dimensions: [field(sub, 256), field(sub, 257)],
        codec: [field(sub, 259), field(sub, 0x7000)],
        strip: field(sub, 279),
        first: bytes[start],
        last: bytes[end - 1],
      };
    });
    assert.deepEqual([result.width, result.height], heif === 'small' ? [3504, 2336] : [7008, 4672]);
    assert.equal(result.heif, !!heif);
    assert.ok(result.events.includes(true));
    assert.equal(result.events.at(-1), false);
    if (heif) {
      assert.ok(result.formats.length >= 2);
      for (const format of result.formats)
        assert.deepEqual(format, [Number(process.env.TEST_HEIF_CHROMA ?? 1), 10, 10]);
    }
    const count = raw === 'pair' ? 2 : 1;
    assert.equal(result.writes.length, count);
    assert.ok(result.receipt?.includes('callbacks=' + count + ' finished=' + count));
    assert.match(result.receipt, /DMM shares=[1-9]\d* releases=[1-9]\d* refs=0$/);
    if (raw) {
      const type = Number(process.env.TEST_RAW_TYPE ?? 0);
      assert.ok(result.iso > 0 && result.lens > 0);
      assert.match(result.software, /^ILCE-7CM2 v2[.]01/);
      assert.deepEqual(result.thumbnail, [160, 106]);
      assert.ok(result.checked && result.serialized && result.preview && result.complete);
      assert.deepEqual(
        result.dimensions,
        type === 3 ? [4608, 3072] : type === 4 ? [3504, 2336] : [7008, 4672],
      );
      if (type === 0 || type === 5) {
        assert.deepEqual(result.codec, type === 5 ? [32767, 2] : [1, 0]);
        assert.equal(result.strip, 7008 * 4672 * (type === 5 ? 1 : 2));
      } else {
        assert.ok([2, 3, 4].includes(type));
        assert.deepEqual(result.codec, [7, 4]);
        assert.deepEqual([result.first, result.last], [255, 217]);
      }
      assert.ok(result.writes.some((line) => /DSC00001[.]ARW [0-9]+ ok$/.test(line)));
    }
    if (heif) assert.ok(result.writes.some((line) => /DSC00001[.]HIF [0-9]+ ok$/.test(line)));
    else if (raw !== 'only') assert.ok(result.writes.some((line) => /DSC00001[.]JPG [0-9]+ ok$/.test(line)));
    assert.equal(result.name, raw === 'only' ? 'DSC00001.ARW' : heif ? 'DSC00001.HIF' : 'DSC00001.JPG');
  }
  const slot = async (...labels) => {
    await page.locator('.part-picker select').selectOption('sd-card');
    for (const name of labels) await page.getByRole('button', { name, exact: true }).first().click();
  };
  if (process.env.TEST_SLOT) {
    await slot('打开仓盖', '弹出SD 卡', '取出 SD 卡', '合上仓盖');
    await page.waitForFunction(() => !camera.cardInserted);
  }
  await power(true);
  await page.waitForFunction(() => camera.status.phase === 'idle');
  assert.ok(await page.evaluate(() => camera.inputTrace().some((s) => s.includes('backup flushed'))));
  const ids = await files();
  assert.equal(ids.length, 1);
  await boot();
  if (process.env.TEST_SLOT) {
    assert.equal(await page.evaluate(() => camera.cardInserted), false);
    await slot('打开仓盖', '放回SD 卡', '合上仓盖');
    await page.waitForFunction((id) => camera.cardInserted && camera.hasNativeStill(id), ids[0]);
    await page.locator('.part-picker select').selectOption('lcd');
  }
  await page.getByRole('button', { name: '回放', exact: true }).first().click();
  try {
    await page.waitForFunction((id) => camera.currentStill?.id === id, ids[0]);
    if (process.env.TEST_SLOT) {
      const trace = await page.evaluate(() => camera.inputTrace());
      assert.ok(trace.some((s) => /SIDB scan \d+ ok$/.test(s)));
      assert.ok(!trace.some((s) => s.includes('SIDB timeout')));
    }
  } catch (error) {
    console.error(await page.evaluate(() => camera.inputTrace().slice(-35)));
    throw error;
  }
  await page.waitForFunction(() => camera.stillOverlay);
  if (raw === 'only') {
    assert.ok(
      await page.evaluate(() =>
        camera.inputTrace().some((line) => line.endsWith('Fsys read /DCIM/100MSDCF/DSC00001.ARW')),
      ),
    );
    assert.deepEqual(
      await page.evaluate(async () => {
        const image = await createImageBitmap(new Blob([camera.hostFs.readFile('/sd_frame.jpg')]));
        const size = [image.width, image.height];
        image.close();
        return size;
      }),
      [960, 640],
    );
  } else if (heif) {
    assert.ok(
      await page.evaluate(
        () => camera.currentStill?.image.naturalWidth > 0 && camera.heifPreviews.has(camera.currentStill.id),
      ),
    );
  } else
    assert.deepEqual(
      await page.evaluate(async () => {
        const { ratedJpeg, jpegRating } = await import('/src/jpegRating.ts');
        const bytes = ratedJpeg(camera.hostFs.readFile('/sd_frame.jpg').slice(), 4);
        const image = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
        image.close();
        return [jpegRating(bytes), new TextDecoder().decode(bytes.slice(0, 2048)).includes('ILCE-7CM2')];
      }),
      [4, true],
    );
  // S1 can return to a healthy-looking live view while blocking the next PLAY.
  const reopen = async () => {
    await page.getByRole('button', { name: '回放', exact: true }).first().click();
    await page.waitForFunction((id) => camera.stillOverlay && camera.currentStill?.id === id, ids[0]);
  };
  // Ignore the pre-reboot capture even as older events roll off the trace.
  const since = await page.evaluate(() => performance.now());
  const shutterEvents = () =>
    page.evaluate(
      (start) =>
        camera
          .inputTrace()
          .filter((line) => parseInt(line, 10) >= start)
          .flatMap((s) => s.match(/(?:S1 navigation|S1 down|S2|S1 up|sensor contrast acquired)$/g) ?? []),
      since,
    );
  const beforeExit = await shutterEvents();
  await page.keyboard.press('Space');
  await page.waitForFunction(() => camera.live);
  await reopen();
  assert.deepEqual(await shutterEvents(), beforeExit);
  if (process.env.TEST_PHYSICAL) {
    const picker = page.locator('.part-picker select');
    await picker.selectOption('shutter');
    await page.waitForTimeout(1800);
    await page.mouse.move(...(await at(544, 442)));
    await page.mouse.down();
    await page.waitForFunction(() => camera.live && camera.inputTrace().some((s) => s.endsWith(' S1 down')));
    await page.waitForTimeout(350);
    await page.mouse.up();
    await page.waitForFunction(() => camera.inputTrace().some((s) => s.endsWith(' S1 up')));
    assert.deepEqual(
      (await shutterEvents()).filter((s) => !s.startsWith('sensor')),
      [...beforeExit.filter((s) => !s.startsWith('sensor')), 'S1 down', 'S1 up'],
    );
    await picker.selectOption('lcd');
    await reopen();
  }
  for (const [key, screen] of [
    ['=', 0x7c],
    ['ArrowDown', 0x19],
    ['ArrowDown', 0x22],
  ]) {
    await page.getByRole('button', { name: '退出回放' }).waitFor();
    await page.keyboard.press(key);
    if (screen === 0x22) {
      await page.waitForFunction(() => camera.activeScreen === 0x19);
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('Enter');
    }
    await page.waitForFunction((id) => camera.activeScreen === id, screen);
    const events = await shutterEvents();
    await page.keyboard.press('Space');
    await page.waitForFunction(() => camera.live);
    await reopen();
    assert.deepEqual(await shutterEvents(), events);
  }
  await page.keyboard.press('Space');
  await page.waitForFunction(() => camera.live);
  assert.deepEqual(await files(), ids);
  assert.deepEqual(errors, []);
  console.log(
    'Passed native Fn touch, capture, Fsys, shutdown, restart and playback',
    heif ? (raw ? 'RAW+HEIF' : 'HEIF') : (raw ?? 'JPEG'),
  );
} finally {
  await browser.close();
}
