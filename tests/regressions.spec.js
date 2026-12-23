// v0.10.14 — behaviour tests for bugs that shipped unnoticed. They run the real
// app in Chromium with a fake camera and microphone:
//   npx playwright test tests/regressions.spec.js
import { test, expect } from '@playwright/test';

test.use({
  launchOptions: {
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required'],
  },
});
test.setTimeout(60_000);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const seen = { 'tc-mode': 'pro', 'tc-onboarded': '1', 'tc-tour-seen': '1', 'tc-handle-picked': '1', 'tc-countdown-on': '0' };
    for (const [k, v] of Object.entries(seen)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
    HTMLAnchorElement.prototype.click = function () {};   // no real downloads
    window.confirm = () => true;
    window.prompt = () => 'test';
  });
  await page.goto('/');
  await page.waitForFunction(() => typeof Engine !== 'undefined' && Engine.canvas);
  await page.waitForTimeout(1500);
});

const pos = `(s) => [s.x, s.y, s.w, s.h].map(Math.round).join()`;

test('built-in scenes still work after opening a saved scene', async ({ page }) => {
  const r = await page.evaluate(async (posSrc) => {
    const p = eval(posSrc);
    await Engine.addCamera(); await Engine.addCamera();
    const look = () => Engine.sources.filter(s => s.visible).map(s => s.id + ':' + p(s)).join('|');
    const keys = ['code', 'robot', 'coderobot', 'studio', 'you'];
    const go = (k) => { Scenes.switch(k); return look(); };
    const before = keys.map(go);
    Scenes.saveCurrentAsScene();
    return { before, after: keys.map(go) };
  }, pos);
  expect(r.after).toEqual(r.before);
});

test('a move in one scene does not affect the others', async ({ page }) => {
  const r = await page.evaluate(async (posSrc) => {
    const p = eval(posSrc);
    await Engine.addCamera();
    const cam = Engine.sources[0];
    Scenes.switch('you'); const you = p(cam);
    Scenes.switch('robot');
    Object.assign(cam, { x: 100, y: 100, w: 400, h: 300, custom: true, _autoPin: true });   // = drag
    Scenes.switch('you'); const you2 = p(cam);
    Scenes.switch('robot');
    return { you, you2, robot: p(cam) };
  }, pos);
  expect(r.you2).toBe(r.you);
  expect(r.robot).toBe('100,100,400,300');
});

test('trimmed export keeps its sound', async ({ page }) => {
  const rms = await page.evaluate(async () => {
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    await Engine.addCamera(); await Engine.setMic('default');
    MicBoost.setGate(-60);
    await Recorder.start(); await wait(4000); Recorder.stop(); await wait(1500);
    let out = null;
    const make = URL.createObjectURL;
    URL.createObjectURL = (b) => { if (b.type?.startsWith('video')) out = b; return make.call(URL, b); };
    Trim.open(); await wait(1000); Trim.onInChange(0.5); Trim.onOutChange(3);
    out = null;
    await Trim.exportTrimmed();
    const d = (await new AudioContext().decodeAudioData(await out.arrayBuffer())).getChannelData(0);
    return Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length);
  });
  expect(rms).toBeGreaterThan(0.001);
});

test('a second Stop during the outro does not kill the next take', async ({ page }) => {
  const state = await page.evaluate(async () => {
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    await Engine.addCamera();
    IntroOutro.enabled = true;
    await Recorder.start(); await wait(600);
    Recorder.stop(); await wait(200); Recorder.stop();
    IntroOutro.enabled = false; await wait(400);
    await Recorder.start(); await wait(2500);
    const s = Recorder.state; Recorder.stop();
    return s;
  });
  expect(state).toBe('recording');
});

test('micro:bit button works more than once', async ({ page }) => {
  const n = await page.evaluate(async () => {
    let n = 0; Zoom.toggle = () => n++;
    for (let i = 0; i < 3; i++) { Sensors._handleUartLine('BA:1'); await new Promise(r => setTimeout(r, 300)); }
    return n;
  });
  expect(n).toBe(3);
});

test('settings can be removed and survive a reload', async ({ page }) => {
  await page.evaluate(() => {
    silentSet('tc-x', '1'); silentRemove('tc-x');
    Brand.setSize(210);
    StickyNotes.add();
  });
  expect(await page.evaluate(() => localStorage.getItem('tc-x'))).toBeNull();
  await page.reload();
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => [Brand.logo.w, document.querySelectorAll('.tc-sticky-note').length])).toEqual([210, 1]);
});

test('every tool that draws on the stage is really drawn', async ({ page }) => {
  const silent = await page.evaluate(() => {
    const hash = () => { Engine.render(); const d = Engine.ctx.getImageData(0, 0, Engine.width, Engine.height).data; let h = 0; for (let i = 0; i < d.length; i += 44) h = (h * 31 + d[i]) | 0; return h; };
    CanvasBg.set('#808080');
    const base = hash(), out = [];
    const check = (name, on, off) => { on(); if (hash() === base) out.push(name); off(); };
    check('spotlight', () => { Spotlight.enabled = true; Spotlight.x = Spotlight.y = 500; }, () => { Spotlight.enabled = false; });
    check('letterbox', () => { Letterbox.visible = true; }, () => { Letterbox.visible = false; });
    check('vignette', () => Vignette.setVisible(true), () => Vignette.setVisible(false));
    return out;
  });
  expect(silent).toEqual([]);
});

test('an interrupted recording is offered back', async ({ page }) => {
  await page.evaluate(async () => {
    await Engine.addCamera(); await Recorder.start();
    await new Promise(r => setTimeout(r, 5000));
  });
  const parts = await page.evaluate(async () => (await SafetyNet._tx('readonly', s => s.getAll())).length);
  expect(parts).toBeGreaterThan(1);
});

test('full screen keeps the stage visible and in proportion', async ({ page }) => {
  const r = await page.evaluate(async () => {
    StageAspect.set('9:16'); toggleMaximize();
    await new Promise(r => setTimeout(r, 500));
    const b = document.getElementById('tcStage').getBoundingClientRect();
    return b.width / b.height;
  });
  expect(r).toBeCloseTo(9 / 16, 1);
});

test('F5 loses nothing: cameras, layout, texts, emojis, drawing, last video', async ({ page }) => {
  await page.evaluate(async (posSrc) => {
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    await Engine.addCamera(); await Engine.setMic('default');
    Object.assign(Engine.sources[0], { x: 5, y: 110, w: 1000, h: 800, skin: 'tv', custom: true, _autoPin: true });
    TextOverlays.add('Learn Morse', { ttl: 0 });
    document.querySelector('#tcEmojiPalette button').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.querySelector('.tc-sticker-btn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Recorder.start(); await wait(2500); Recorder.stop(); await wait(1500);
    Engine.overlayCtx.fillRect(300, 300, 200, 100); Workspace.drawDirty = true;
    await wait(2500);
  }, pos);
  const snap = () => page.evaluate((posSrc) => ({
    cam: eval(posSrc)(Engine.sources[0]) + Engine.sources[0].skin,
    texts: TextOverlays.items.map(i => i.text + Math.round(i.x)),
    drawing: Engine.overlayCtx.getImageData(400, 350, 1, 1).data[3],
    video: Recorder._lastBlob.size,
  }), pos);
  const before = await snap();
  expect(before.texts.length).toBe(3);
  await page.reload();
  await page.waitForFunction(() => Engine.sources.some(s => s.type === 'mic') && Engine.sources[0].video?.readyState >= 2);
  expect(await snap()).toEqual(before);
});

test('QR code window produces a code', async ({ page }) => {
  await page.evaluate(() => QRShare.generate());
  await page.fill('#tcQrLink', 'workshop-diy.org');
  await expect(page.locator('.tc-qr-view canvas')).toBeVisible();
  expect(await page.evaluate(() => QR.encode('https://workshop-diy.org').length)).toBe(25);
});
