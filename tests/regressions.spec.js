// v0.10.14 — behaviour tests for bugs that shipped unnoticed. They run the real
// app in Chromium with a fake camera and microphone:
//   npx playwright test tests/regressions.spec.js
import { test, expect } from '@playwright/test';

test.use({
  launchOptions: {
    args: ['--use-fake-device-for-media-stream=device-count=3', '--use-fake-ui-for-media-stream',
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

test('first visit: camera and mic can be added before permission was ever given', async ({ browser }) => {
  // Headless Chrome with fake devices, but WITHOUT automatic permission
  const ctx = await browser.newContext({ permissions: [] });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    // What Chrome returns before permission: no name, no id
    let ok = false;
    const md = navigator.mediaDevices, list = md.enumerateDevices.bind(md), gum = md.getUserMedia.bind(md);
    md.enumerateDevices = async () => ok ? list() : ['videoinput', 'audioinput'].map(kind => ({ kind, deviceId: '', label: '' }));
    md.getUserMedia = async (c) => { const s = await gum(c); ok = true; return s; };
  });
  await page.goto('/index.html');
  await page.waitForFunction(() => typeof Engine !== 'undefined' && document.querySelector('#camSelect option[value="ask"]'));
  // "+" with nothing chosen adds a camera, then the real names appear
  await page.evaluate(() => document.getElementById('srcCamBtn').click());
  await page.waitForFunction(() => Engine.sources.some(s => s.type === 'cam'));
  await page.waitForFunction(() => !document.querySelector('#camSelect option[value="ask"]'));
  expect(await page.evaluate(() => [...document.querySelectorAll('#camSelect option')].slice(1).every(o => o.value.length > 5))).toBe(true);
  await ctx.close();
});

test('an update shows after one reload: file links carry the app version', async ({ page }) => {
  const r = await page.evaluate(() => [APP_VERSION, ...[...document.querySelectorAll('script[src*="noorcast.js"],link[href*="style.css"]')].map(e => (e.src || e.href).split('?v=')[1])]);
  expect(r).toEqual([r[0], r[0], r[0]]);
});

test('a second tab never overwrites the session, and can take over', async ({ page, context }) => {
  await page.evaluate(async () => { TextOverlays.add('first tab', { ttl: 0 }); await new Promise(r => setTimeout(r, 1500)); });
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.locator('.tc-two-tabs')).toBeVisible();
  await second.evaluate(async () => {
    TextOverlays.add('second tab', { ttl: 0 });
    await new Promise(r => setTimeout(r, 1500));
  });
  const saved = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('tc-workspace')).texts.map(x => x.text));
  expect(await saved(page)).toEqual(['first tab']);
  // a change made in the first tab just before must arrive in the second one
  await page.evaluate(() => TextOverlays.add('last change', { ttl: 0 }));
  await second.locator('.tc-two-tabs button').dispatchEvent('click');
  await second.waitForFunction(() => typeof TextOverlays !== 'undefined' && Workspace._ready && TextOverlays.items.length === 2);
  await expect(second.locator('.tc-two-tabs')).toHaveCount(0);
  await expect(page.locator('.tc-two-tabs')).toBeVisible();
  await page.evaluate(async () => { TextOverlays.items.length = 0; await new Promise(r => setTimeout(r, 1500)); });
  expect(await saved(second)).toEqual(['first tab', 'last change']);
  await second.reload();   // F5 in the only saving tab shows no warning
  await second.waitForTimeout(2500);
  await expect(second.locator('.tc-two-tabs')).toHaveCount(0);
});

test('a session file carries the whole stage to another browser', async ({ page, browser }) => {
  const file = await page.evaluate(async () => {
    await Engine.addCamera();
    const c = document.createElement('canvas'); c.width = c.height = 40; c.getContext('2d').fillRect(0, 0, 40, 40);
    const img = await Engine.addImage(await new Promise(r => c.toBlob(r)), 'pic');
    Object.assign(img, { x: 123, y: 45 });
    TextOverlays.add('🚀', { ttl: 0 });
    snapshot();
    Engine.overlayCtx.fillRect(300, 300, 200, 100); Workspace.drawDirty = true;
    while (!SnapshotGallery.entries.length) await new Promise(r => setTimeout(r, 50));
    let blob; const o = URL.createObjectURL; URL.createObjectURL = (b) => { blob = b; return o.call(URL, b); };
    await SessionBundle.export();
    URL.createObjectURL = o;
    return blob.text();
  });
  const ctx = await browser.newContext();
  const other = await ctx.newPage();
  await other.addInitScript(() => { window.confirm = () => true; });
  await other.goto('/');
  await other.waitForFunction(() => typeof Workspace !== 'undefined' && Workspace._ready);
  await Promise.all([other.waitForEvent('load'), other.evaluate((f) => SessionBundle.import(new File([f], 's.json')), file)]);
  await other.waitForFunction(() => Workspace._ready && Engine.sources.find(s => s.type === 'cam')?.video?.readyState >= 2);
  expect(await other.evaluate(() => ({
    img: Engine.sources.filter(s => s.type === 'image').map(s => [s.x, s.y, s.img.naturalWidth]),
    text: TextOverlays.items.map(i => i.text), snaps: SnapshotGallery.entries.map(e => e.blob.size > 100),
    draw: Engine.overlayCtx.getImageData(400, 350, 1, 1).data[3],
  }))).toEqual({ img: [[123, 45, 40]], text: ['🚀'], snaps: [true], draw: 255 });
  // a broken file changes nothing
  await other.evaluate(() => SessionBundle.import(new File(['{"v":1,"files":{"draw":"http://x"}}'], 'bad.json')));
  await other.waitForTimeout(1500);
  expect(await other.evaluate(() => [Workspace._off, TextOverlays.items.length])).toEqual([false, 1]);
  await ctx.close();
});

test('changing the camera keeps its place and style, also after F5', async ({ page }) => {
  await page.evaluate(async () => {
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
    await Engine.addCamera(cams[0].deviceId, cams[0].label);
    Object.assign(Engine.sources[0], { x: 50, y: 60, w: 700, h: 500, skin: 'tv', title: 'Table', custom: true, _autoPin: true });
    await new Promise(r => setTimeout(r, 500));
    window.__old = Engine.sources[0].stream.getTracks()[0];
  });
  const menu = page.locator('.tc-src-cam-select');
  await expect(menu.locator('option')).toHaveCount(3);
  const id = await menu.locator('option').nth(2).getAttribute('value');
  await menu.selectOption(id, { force: true });
  const now = () => page.evaluate(() => { const s = Engine.sources[0]; return [s.x, s.y, s.w, s.h, s.skin, s.title, s.label, s.stream.getVideoTracks()[0].label, Engine.sources.length]; });
  await page.waitForFunction((v) => Engine.sources[0].stream.getVideoTracks()[0].getSettings().deviceId === v, id);
  const want = [50, 60, 700, 500, 'tv', 'Table', 'fake_device_2', 'fake_device_2', 1];
  expect(await now()).toEqual(want);
  expect(await page.evaluate(() => window.__old.readyState)).toBe('ended');
  await page.waitForTimeout(1200);
  await page.reload();
  await page.waitForFunction(() => Engine.sources[0]?.video?.readyState >= 2);
  expect(await now()).toEqual(want);
});

test('another tab leaves a paused recording alone, and offers it only after a crash', async ({ page, context }) => {
  await page.evaluate(async () => {
    await Engine.addCamera(); await Recorder.start();
    await new Promise(r => setTimeout(r, 3500));
    Recorder.togglePause();
    await new Promise(r => setTimeout(r, 7000));
  });
  const open = async () => {
    const p = await context.newPage();
    await p.addInitScript(() => { window.__asked = 0; window.confirm = () => { window.__asked++; return true; }; HTMLAnchorElement.prototype.click = () => {}; });
    await p.goto('/');
    await p.waitForTimeout(4500);
    return p;
  };
  const count = (p) => p.evaluate(async () => [window.__asked, (await SafetyNet._tx('readonly', s => s.getAllKeys())).length > 0]);
  const second = await open();
  expect(await count(second)).toEqual([0, true]);
  // the second tab may record too, without touching the first one's copy
  await second.evaluate(async () => { await Recorder.start(); await new Promise(r => setTimeout(r, 2500)); Recorder.stop(); await new Promise(r => setTimeout(r, 1500)); });
  expect(await count(second)).toEqual([0, true]);
  await second.close();
  await page.close({ runBeforeUnload: false });   // like a crash: nothing was saved
  const third = await open();
  expect(await count(third)).toEqual([1, false]);
});

test('double-click fills the frame, again brings the source back', async ({ page }) => {
  await page.evaluate(async () => {
    document.querySelectorAll('#tcTake,#tcOnboard').forEach(e => { e.style.display = 'none'; });
    await Engine.addCamera(); await Engine.addCamera();
    const [a, b] = Engine.sources;
    Object.assign(a, { x: 900, y: 500, w: 800, h: 450, shape: 'rounded', cornerRadius: 20, rotation: Math.PI, visible: true, custom: true, _autoPin: true });
    Object.assign(b, { x: 100, y: 100, w: 400, h: 400, shape: 'circle', visible: true, custom: true, _autoPin: true });
    PreviewZoom.scale = 0.9; PreviewZoom._apply();
    await new Promise(r => setTimeout(r, 400));
    document.querySelector('#tcStage').scrollIntoView({ block: 'center' });
  });
  const dbl = async (x, y) => {
    const at = await page.evaluate(([x, y]) => { const r = Drag.stage.getBoundingClientRect(); return [r.left + x / Engine.width * r.width, r.top + y / Engine.height * r.height]; }, [x, y]);
    await page.mouse.dblclick(at[0], at[1]);
  };
  const get = (i) => page.evaluate((i) => { const s = Engine.sources[i]; return s && [s.x, s.y, s.w, s.h, s.shape, s.cornerRadius || 0, s.rotation || 0]; }, i);
  const size = await page.evaluate(() => [Engine.width, Engine.height]);
  const before = await get(0), round = await get(1);
  const full = [0, 0, ...size, 'rect', 0, Math.PI];

  await dbl(1300, 725);
  expect(await get(0)).toEqual(full);               // an upside-down camera stays turned
  expect(await get(1)).toEqual(round);
  expect(await page.evaluate(() => PreviewZoom.scale)).toBe(0.9);
  await dbl(1300, 725);
  expect(await get(0)).toEqual(before);

  // undo, F5
  await dbl(1300, 725);
  await page.evaluate(() => LayoutHistory.undo());
  expect(await get(0)).toEqual(before);
  await dbl(1300, 725);
  await page.waitForTimeout(1300);
  await page.reload();
  await page.waitForFunction(() => Workspace._ready && Engine.sources[0]?.video?.readyState >= 2 && !document.querySelector('.tc-two-tabs'));
  expect(await get(0)).toEqual(full);

  // another scene is not affected, and this one is still full when coming back
  const key = await page.evaluate(() => Scenes._applied);
  await page.evaluate((k) => Scenes.switch(Scenes.presets.find(p => p.key !== k).key), key);
  expect((await get(0)).slice(5)).toEqual([20, Math.PI]);
  await page.evaluate((k) => Scenes.switch(k), key);
  expect(await get(0)).toEqual(full);
  await page.evaluate(() => { document.querySelectorAll('#tcTake,#tcOnboard').forEach(e => { e.style.display = 'none'; }); document.querySelector('.splash-sub')?.closest('body > *').remove(); document.querySelector('#tcStage').scrollIntoView({ block: 'center' }); });
  await dbl(1300, 725);
  expect(await get(0)).toEqual(before);

  // a locked source stays
  await page.evaluate(() => { Engine.sources[0].locked = true; });
  await dbl(1300, 725);
  expect(await get(0)).toEqual(before);
  // a double press on the ✕ of an emoji removes it and enlarges nothing behind it
  const x = await page.evaluate(async () => {
    const a = Engine.sources[0]; a.locked = false;
    TextOverlays.add('🚀', { ttl: 0 });
    const it = TextOverlays.items[0];
    it.x = 1200; it.y = 700;
    TextOverlays.selectedId = it.id;
    while (!it._deleteBtn) await new Promise(r => setTimeout(r, 50));
    await new Promise(r => setTimeout(r, 200));
    return [it._deleteBtn.x, it._deleteBtn.y];
  });
  await dbl(...x);
  expect(await page.evaluate(() => TextOverlays.items.length)).toBe(0);
  expect(await get(0)).toEqual(before);
});
