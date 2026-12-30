// Run against a local Vite server with Chrome and playwright-core.
// This exercises the model without requesting the guest or a backup.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = new URL(process.argv[2] ?? 'http://127.0.0.1:5173/');
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  const errors = [],
    guestRequests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (/^\/fw\/|hevc\/|guestRuntime|unkernel.*\.wasm/.test(pathname)) guestRequests.push(pathname);
  });
  await page.addInitScript(() => {
    const start = Reflect.get(AudioBufferSourceNode.prototype, 'start');
    window.impacts = [];
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.impacts.push(this.buffer.duration);
      return Reflect.apply(start, this, args);
    };
    const request = window.requestAnimationFrame.bind(window);
    window.framesDrawn = 0;
    window.requestAnimationFrame = (callback) =>
      request((time) => {
        window.framesDrawn++;
        callback(time);
      });
  });
  await page.goto(url.href);
  const canvas = page.locator('.canvas-wrap canvas');
  await canvas.waitFor();
  const original = await canvas.elementHandle();
  const button = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const lens = page.getByLabel('选择镜头');
  assert.equal(await lens.inputValue(), 'fe2070g');
  await page.waitForFunction(() => window.framesDrawn > 0);
  // Poll with timers so the test itself doesn't keep the animation loop running.
  await page.waitForFunction(
    () => {
      if (window.lastCount !== window.framesDrawn) window.changedAt = performance.now();
      window.lastCount = window.framesDrawn;
      return performance.now() - window.changedAt >= 300;
    },
    null,
    { polling: 100 },
  );
  const idle = await page.evaluate(() => window.framesDrawn);
  await button('视角');
  await button('底部');
  await page.waitForFunction((n) => window.framesDrawn > n, idle, { polling: 50 });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1800);
  // The part card is closed, so the model is centered in the full window.
  await page.mouse.move(833, 590);
  const tip = page.locator('.three-orbit-hint');
  assert.match(await tip.innerText(), /ILCE-7CM2/);
  await page.mouse.click(833, 590);
  await page.waitForTimeout(1600);
  await page.mouse.move(718, 450);
  assert.match(await tip.innerText(), /ILCE-7CM2/);
  await page.mouse.click(718, 450);
  await button('视角');
  await button('背面');
  await page.keyboard.press('Escape');
  // Press the physical MENU key, cancel by dragging out, then click normally.
  await page.locator('.part-picker select').selectOption('menu-btn');
  await page.waitForTimeout(1800);
  const impacts = () => page.evaluate(() => window.impacts.splice(0));
  await impacts();
  await page.mouse.move(540, 395);
  await page.mouse.down();
  await page.mouse.move(520, 410);
  await page.mouse.up();
  const notice = page.locator('.camera-notice');
  assert.equal(await notice.count(), 0);
  assert.deepEqual(await impacts(), [], 'dragging out cancels MENU without a click');
  await page.mouse.click(540, 395);
  const clicks = await impacts();
  assert.equal(clicks.length, 1, 'one mechanical click per MENU press');
  assert.match(await notice.innerText({ timeout: 2500 }), /开机/);
  await page.mouse.move(663, 502);
  assert.match(await tip.innerText(), /UP/);
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  assert.deepEqual(await impacts(), clicks, 'a directional hold clicks once');
  await page.mouse.click(663, 502);
  assert.deepEqual(await impacts(), clicks, 'a directional tap clicks once');
  await button('外观');
  await button('线稿');
  await button('金属');
  await page.keyboard.press('Escape');
  await lens.selectOption('inspect');
  assert.equal(await lens.inputValue(), 'fe2070g');
  // Drag the physical switches on opposite sides of the lens barrel.
  const dragLens = async (x, y, endX, endY, cancel = false) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(endX, endY, { steps: 6 });
    if (cancel) await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.mouse.up();
  };
  await page.waitForTimeout(1800);
  const hood = lens.locator('option[value="hood"]');
  const leader = page.locator('[data-lens="hood"]');
  const hoodPoint = () => leader.locator('circle').getAttribute('cx');
  assert.match(await hood.textContent(), /卸下 ALC-SH174/);
  assert.equal(await leader.isVisible(), true);
  const reverse = lens.locator('option[value="reverse-hood"]');
  await page.mouse.move(402, 633);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
  await page.waitForTimeout(1050);
  assert.match(await reverse.textContent(), /正装/);
  assert.match(await hood.textContent(), /卸下/);
  await page.mouse.move(402, 633);
  assert.doesNotMatch(await page.locator('.three-orbit-hint').innerText(), /ALC-SH174/);
  await lens.selectOption('reverse-hood');
  await page.waitForTimeout(1050);
  assert.match(await reverse.textContent(), /反装/);
  await page.mouse.click(402, 633); // lower petal
  assert.match(await hood.textContent(), /装上 ALC-SH174/);
  await page.waitForTimeout(1100);
  await page.mouse.click(527, 497); // exposed bayonet
  assert.match(await hood.textContent(), /卸下 ALC-SH174/);
  await page.waitForTimeout(1100);
  const wideHood = Number(await hoodPoint());
  assert.ok(wideHood > 0);
  await dragLens(593, 537, 582, 565);
  assert.match(await page.locator('.lens-settings').innerText(), /镜头切到 AF/);
  const zoom = page.locator('.lens-settings input[max="70"]');
  const distance = page.locator('.lens-settings input[max="100"]');
  await dragLens(566, 456, 574, 456);
  assert.equal(await distance.inputValue(), '52');
  await page.mouse.move(632, 456);
  await page.mouse.down();
  for (const [dx, mm] of [
    [-8, 20],
    [0, 21],
    [8, 22],
    [0, 21],
    [-8, 20],
  ]) {
    await page.mouse.move(632 + dx, 456);
    assert.equal(await zoom.inputValue(), String(mm));
    const hint = await page.locator('.three-orbit-hint').innerText();
    assert.equal(hint.includes('广角端'), mm === 20);
  }
  await page.mouse.up();
  await page.mouse.click(632, 456);
  assert.equal(await zoom.inputValue(), '22');
  const autoIris = page.getByRole('button', { name: '光圈环 A 档' });
  const stop = page.locator('.lens-stop output');
  assert.equal(await autoIris.getAttribute('aria-pressed'), 'true');
  await dragLens(658, 448, 642, 448);
  assert.equal(await stop.textContent(), 'F22');
  await button('收小光圈');
  assert.equal(await autoIris.getAttribute('aria-pressed'), 'true');
  assert.equal(await stop.textContent(), 'F4');
  await page.mouse.click(658, 448);
  assert.equal(await autoIris.getAttribute('aria-pressed'), 'false');
  await button('收小光圈');
  assert.equal(await stop.textContent(), 'F4.5');
  await autoIris.click();
  await zoom.press('End');
  assert.equal(await zoom.inputValue(), '70');
  assert.match(await page.locator('.lens-settings').innerText(), /70 mm/);
  await page.waitForTimeout(1100);
  assert.equal(await leader.isVisible(), true);
  assert.ok(Number(await hoodPoint()) < wideHood - 10);
  await lens.selectOption('hood');
  assert.match(await hood.textContent(), /装上 ALC-SH174/);
  await lens.selectOption('fe40g');
  assert.doesNotMatch(await hood.textContent(), /ALC-SH174/);
  const focus = page.locator('.lens-settings input[max="100"]');
  await focus.press('End');
  assert.equal(await focus.inputValue(), '50');
  await button('镜头切到 MF');
  await focus.press('End');
  assert.match(await page.locator('.lens-settings').innerText(), /MF 100/);
  await button('CLICK ON · 有级');
  await page.waitForTimeout(1800);
  const clickSwitch = page.getByRole('button', { name: /^CLICK / });
  await dragLens(486, 512, 477, 455, true);
  assert.equal(await page.getByText(/松手设为/).count(), 0);
  assert.match(await clickSwitch.innerText(), /CLICK OFF/);
  await page.waitForTimeout(700);
  await dragLens(486, 512, 477, 455);
  assert.match(await clickSwitch.innerText(), /CLICK ON/);
  await page.waitForTimeout(700);
  await dragLens(478, 465, 487, 518);
  assert.match(await clickSwitch.innerText(), /CLICK OFF/);
  await page.waitForTimeout(700);
  await page.mouse.click(486, 512);
  assert.match(await clickSwitch.innerText(), /CLICK ON/);
  await lens.selectOption('cap');
  assert.equal(await lens.inputValue(), 'cap');
  await lens.selectOption('fe2070g');
  assert.equal(await zoom.inputValue(), '20');
  assert.match(await hood.textContent(), /装上 ALC-SH174/);
  await page.setViewportSize({ width: 390, height: 844 });
  const card = page.locator('.part-card');
  await button('关闭详情');
  assert.equal(await card.isVisible(), false);
  await page.locator('.part-picker select').selectOption('fe40g');
  assert.equal(await card.isVisible(), true);
  assert.ok(
    await canvas.evaluate((node, first) => node === first && node.clientWidth <= innerWidth, original),
  );
  assert.deepEqual(guestRequests, []);
  assert.deepEqual(errors, []);

  // Previewing local media while off must not start the guest or sound AF.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(async () => {
    const storage = await import('/src/nvram.ts');
    const dataUrl = document.createElement('canvas').toDataURL('image/jpeg');
    await storage.savePhotos([{ id: 'preview', filename: 'preview.jpg', dataUrl }]);
  });
  await page.reload();
  await page.locator('.canvas-wrap canvas').waitFor();
  await page
    .getByRole('button', { name: /虚拟 SD 卡/ })
    .first()
    .click();
  const thumbnail = page.locator('.thumbnail').first();
  await thumbnail.click();
  const picker = page.locator('.part-picker select');
  await page.getByRole('button', { name: '退出回放' }).waitFor();
  await picker.selectOption('shutter');
  await page.waitForTimeout(1800);
  await page.evaluate(() => {
    window.tones = 0;
    const start = Reflect.get(OscillatorNode.prototype, 'start');
    OscillatorNode.prototype.start = function (...args) {
      window.tones++;
      return Reflect.apply(start, this, args);
    };
  });
  await page.mouse.move(544, 442);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
  await picker.selectOption('lcd');
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => window.tones), 0);
  assert.equal(await page.getByRole('button', { name: '退出回放' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '开机', exact: true }).count(), 1);
  assert.deepEqual(errors, []);
  assert.deepEqual(guestRequests, []);
  console.log('Passed idle, wake, material switch, lens controls, mobile layout and deferred boot');
} finally {
  await browser.close();
}
