// Run against Vite with v2.01 and rebuilt shims. No backup or persistent profile.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = new URL(process.argv[2] ?? 'http://127.0.0.1:5173/');
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--experimental-wasm-jspi'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Capture the actual first frame even if the guest draws again before Playwright polls.
  await page.route('**/src/firmware.ts*', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      'this.ctx.putImageData(this.imgData, 0, 0);',
      `
      this.ctx.putImageData(this.imgData, 0, 0);
      window.camera = this;
      window.firstFrame ??= this.imgData.data.slice();
      if (this.activeScreen === 0x1dd) window.creatorsFrame ??= this.imgData.data.slice();
    `,
    );
    await route.fulfill({ response, body });
  });
  await page.goto(url.href);
  await page.locator('.power-btn').click();
  await page.waitForFunction(() => window.camera?.status.phase === 'ready', null, { timeout: 60000 });
  const initial = await page.evaluate(async () => {
    const { languageSelection } = await import('/src/lcdTouch.ts');
    window.selectedRow = () => languageSelection(camera.imgData.data);
    // Count white text inside each row, excluding its border, scrollbar
    // and orange background. The first partial draw only contains English.
    const labels = [65, 135, 205, 275, 345].filter((top) => {
      let white = 0;
      for (let y = top + 6; y < top + 50; y++) {
        for (let x = 200; x < 440; x++) {
          const i = 4 * (640 * y + x);
          if (firstFrame[i] > 180 && firstFrame[i + 1] > 180 && firstFrame[i + 2] > 180) white++;
        }
      }
      return white > 100;
    }).length;
    const trace = camera.inputTrace();
    const timestamp = (name) =>
      parseInt(
        trace.find((line) => line.endsWith(name)),
        10,
      );
    return {
      screen: camera.activeScreen,
      labels,
      row: languageSelection(firstFrame),
      ms: timestamp('boot first frame') - timestamp('boot requested'),
    };
  });
  assert.equal(initial.screen, 0x12d);
  assert.equal(initial.row, 135);
  assert.equal(initial.labels, 5);
  assert.ok(initial.ms > 0);
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction((row) => selectedRow() > row, initial.row);
  // From the row below the default, wrap up to Simplified Chinese.
  for (let i = 0; i < 10; i++) {
    const frame = await page.evaluate(() => camera.frameCount);
    await page.keyboard.press('ArrowUp');
    await page.waitForFunction((prev) => camera.frameCount > prev, frame);
  }
  for (const screen of [0x1c6, 0x1e0, 0x1dd]) {
    await page.keyboard.press('Enter');
    await page.waitForFunction((id) => camera.activeScreen === id, screen);
  }
  await page.waitForFunction(() => window.creatorsFrame, null, { timeout: 5000 });
  const content = await page.evaluate(() => {
    // Stay inside each region to exclude borders, the C2 icon and MENU.
    function ink(left, top, right, bottom, dark = false) {
      let count = 0;
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const green = creatorsFrame[4 * (640 * y + x) + 1];
          if (dark ? green < 80 : green > 180) count++;
        }
      }
      return count > 100;
    }
    return {
      title: ink(20, 5, 560, 48),
      logo: ink(170, 80, 470, 165, true),
      app: ink(100, 345, 540, 389),
      camera: ink(260, 435, 510, 473),
    };
  });
  assert.deepEqual(content, { title: true, logo: true, app: true, camera: true });
  assert.deepEqual(errors, []);
  console.log('Factory boot, language selection and Creators’ App first frame passed', initial);
} finally {
  await browser.close();
}
