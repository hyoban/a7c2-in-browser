// Isolated Vite test. The webcam stream is generated entirely in the page.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = new URL(process.argv[2] ?? 'http://127.0.0.1:5173/');
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  await page.route(url.href, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto(url.href);
  await page.evaluate(async () => {
    const { ViewfinderEngine } = await import('/src/viewfinder.ts');
    const { defaultSettings } = await import('/src/cameraSettings.ts');
    const { DEFAULT_SHUTTER } = await import('/src/cameraTelemetry.ts');
    const check = (ok, message) => {
      if (!ok) throw new Error(message);
    };
    const chart = document.createElement('canvas');
    chart.width = 960;
    chart.height = 640;
    const ctx = chart.getContext('2d');
    const stream = chart.captureStream(30);
    navigator.mediaDevices.getUserMedia = async () => stream;
    const vf = new ViewfinderEngine();
    const settings = { ...defaultSettings, size: 2, aspect: 2, silent: true };
    const optics = {
      lensId: 'fe2070g',
      lensMounted: true,
      focalMm: 20,
      manualFocus: false,
      focusPosition: 50,
      mode: 'A',
      apertureX100: 400,
      shutterIdx: DEFAULT_SHUTTER,
      isoIdx: 0,
      evComp: 0,
      afX: 0.5,
      afY: 0.5,
      showLevel: false,
      rollDeg: 0,
      pitchDeg: 0,
    };
    const paint = () => {
      ctx.fillStyle = '#202020';
      ctx.fillRect(0, 0, 960, 640);
      ctx.fillStyle = 'white';
      ctx.fillRect(432, 0, 96, 640);
    };
    const timer = setInterval(paint, 50);
    const width = (canvas, y) => {
      const row = canvas.getContext('2d').getImageData(0, y, canvas.width, 1).data;
      let n = 0;
      for (let i = 0; i < row.length; i += 4) if (row[i] > 150) n++;
      return n / canvas.width;
    };
    const near = (value, expected) => Math.abs(value - expected) < 0.004;
    try {
      check(await vf.enableWebcam(), 'Generated stream failed');
      vf.setSensorSettings(settings, false);
      vf.setPaused(false);
      vf.setOptics(optics, false);
      check(near(width(vf.canvas, 240), 0.1), '20 mm framing');
      check(width(vf.canvas, 40) === 0, 'Movie aspect top bar');
      check(vf.triggerAfBox(), 'Stripe edges should provide AF contrast');
      vf.setOptics({ ...optics, afX: 0.25, showLevel: true }, false);
      check(!vf.triggerAfBox(), 'Level and AF box cannot give a flat patch contrast');
      vf.setOptics({ ...optics, focalMm: 70 }, false);
      check(near(width(vf.canvas, 240), 0.35), '70 mm framing');
      vf.setSensorSettings({ ...settings, aspect: 3 }, false);
      vf.setOptics(optics, false);
      check(near(width(vf.canvas, 240), (0.15 * 480) / 640), 'Square framing');
      vf.setSensorSettings({ ...settings, aspect: 3 }, true);
      vf.setOptics(optics, false);
      check(near(width(vf.canvas, 240), 0.1), 'Movie overrides the still aspect');
      vf.setSensorSettings({ ...settings, apsC: true }, false);
      vf.setOptics(optics, false);
      check(near(width(vf.canvas, 240), 0.15), 'APS-C preview');
      const clip = document.createElement('canvas');
      clip.width = 1280;
      clip.height = 720;
      vf.renderVideo(clip.getContext('2d'));
      check(near(width(clip, 360), 0.15), 'Recording crop');
      vf.setOptics({ ...optics, showLevel: true }, false);
      const shot = await vf.capturePhoto({ ...settings, apsC: true }, 1);
      const img = new Image();
      img.src = shot.dataUrl;
      await img.decode();
      check(img.width === 3504 && img.height === 1968, 'Encoded still dimensions');
      clip.getContext('2d').drawImage(img, 0, 0, 1280, 720);
      check(near(width(clip, 360), 0.15), 'Still crop without LCD overlays');
    } finally {
      clearInterval(timer);
      vf.destroy();
    }
  });
  console.log('Passed simulated webcam framing, zoom, APS-C, video and still capture');
} finally {
  await browser.close();
}
