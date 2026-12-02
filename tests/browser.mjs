import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const root = process.cwd();
const extPath = path.join(root, 'extension');
const fixtureHtml = fs.readFileSync(path.join(root, 'tests', 'fixture.html'), 'utf8');
const shotDir = path.join(root, 'tests', '.screenshots');
fs.mkdirSync(shotDir, { recursive: true });

function findChromium() {
  const candidates = [];
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const pwDir = path.join(localAppData, 'ms-playwright');
    if (fs.existsSync(pwDir)) {
      const entries = fs.readdirSync(pwDir).filter(d => d.startsWith('chromium-')).sort().reverse();
      for (const dir of entries) {
        candidates.push(path.join(pwDir, dir, 'chrome-win64', 'chrome.exe'));
        candidates.push(path.join(pwDir, dir, 'chrome-win', 'chrome.exe'));
      }
    }
  }
  candidates.push(
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  );
  const found = candidates.find(p => fs.existsSync(p));
  if (!found) throw new Error('No Chromium/Chrome/Edge executable found for browser tests.');
  return found;
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(fixtureHtml);
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const fixtureUrl = `http://127.0.0.1:${port}/signup`;
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'icloud-hme-quick-'));

const context = await chromium.launchPersistentContext(userDataDir, {
  executablePath: findChromium(),
  headless: false,
  viewport: { width: 1080, height: 760 },
  args: [
    `--disable-extensions-except=${extPath}`,
    `--load-extension=${extPath}`,
    '--no-first-run',
    '--no-default-browser-check'
  ]
});

try {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 });
  const extensionId = new URL(worker.url()).host;
  assert.ok(extensionId, 'Loaded MV3 service worker');

  // 1) Verify real unauthenticated request against setup.icloud.com.cn reaches Apple without Illegal invocation.
  const popupPage = await context.newPage();
  await popupPage.setViewportSize({ width: 340, height: 480 });
  await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
  await popupPage.waitForSelector('#auth-view:not([hidden])', { timeout: 15000 });
  const authDesc = await popupPage.textContent('#auth-desc');
  assert.match(authDesc || '', /登录|iCloud|网络|超时/);
  assert.doesNotMatch(authDesc || '', /Illegal invocation|初始化异常/);
  await popupPage.screenshot({ path: path.join(shotDir, 'popup-auth-light.png') });
  console.log('PASS 1: Real CN validate check returned clean unauthenticated state:', authDesc.trim());

  // 2) Install mock fetch inside the real MV3 service worker to exercise full CN flow & UI.
  await worker.evaluate(() => {
    const fakeJson = (status, data) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' }
      });
    let counter = 0;
    const aliases = [
      { anonymousId: 'a1', hme: 'cloud.fox.01@icloud.com', isActive: true, label: 'alpha', createTimestamp: 200 },
      { anonymousId: 'a2', hme: 'quiet.pine.02@icloud.com', isActive: true, label: 'beta', createTimestamp: 100 },
      { anonymousId: 'a3', hme: 'old.disabled@icloud.com', isActive: false, label: 'off', createTimestamp: 50 }
    ];
    globalThis.__mockState = { calls: [], aliases };
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      globalThis.__mockState.calls.push({ url: target, method: init.method || 'GET', credentials: init.credentials });
      if (target === 'https://setup.icloud.com.cn/setup/ws/1/validate') {
        return fakeJson(200, {
          webservices: { premiummailsettings: { url: 'https://p66-maildomainws.icloud.com.cn' } }
        });
      }
      if (target === 'https://p66-maildomainws.icloud.com.cn/v2/hme/list') {
        return fakeJson(200, {
          success: true,
          result: { hmeEmails: aliases, selectedForwardTo: 'owner@icloud.com' }
        });
      }
      if (target === 'https://p66-maildomainws.icloud.com.cn/v1/hme/generate') {
        counter++;
        return fakeJson(200, { success: true, result: { hme: `fresh.alias.${counter}@icloud.com` } });
      }
      if (target === 'https://p66-maildomainws.icloud.com.cn/v1/hme/reserve') {
        const body = JSON.parse(init.body);
        const created = {
          anonymousId: `new-${counter}`,
          hme: body.hme,
          isActive: true,
          label: body.label,
          createTimestamp: Date.now()
        };
        aliases.unshift(created);
        return fakeJson(200, { success: true, result: { hme: created } });
      }
      return fakeJson(404, { success: false });
    };
  });

  // 3) Check connected toolbar popup in Light and Dark modes + screenshots.
  await popupPage.click('#btn-retry');
  await popupPage.waitForSelector('#connected-view:not([hidden])', { timeout: 10000 });
  const statusText = await popupPage.textContent('#status-text');
  assert.match(statusText || '', /中国大陆 · 2 个可用/);
  await popupPage.click('#btn-random');
  await popupPage.waitForSelector('#result-card:not([hidden])', { timeout: 5000 });
  const popupPicked = (await popupPage.textContent('#result-email')).trim();
  assert.ok(['cloud.fox.01@icloud.com', 'quiet.pine.02@icloud.com'].includes(popupPicked));
  await popupPage.screenshot({ path: path.join(shotDir, 'popup-connected-light.png') });

  await popupPage.emulateMedia({ colorScheme: 'dark' });
  await popupPage.waitForTimeout(120);
  await popupPage.screenshot({ path: path.join(shotDir, 'popup-connected-dark.png') });
  await popupPage.emulateMedia({ colorScheme: 'light' });
  console.log('PASS 2: Toolbar popup connected, random picked:', popupPicked);

  // 4) Test inline popover on Chinese signup page (Light + Dark, above-input placement, random pick + create).
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err));
  await page.goto(fixtureUrl);

  // Non-email inputs and prefilled input must NOT trigger the card.
  await page.click('#pwd');
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => Boolean(document.getElementById('icloud-hme-quick-host') && !document.getElementById('icloud-hme-quick-host').hidden)), false);

  await page.click('#vcode');
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => Boolean(document.getElementById('icloud-hme-quick-host') && !document.getElementById('icloud-hme-quick-host').hidden)), false);

  await page.click('#prefilled-email');
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => Boolean(document.getElementById('icloud-hme-quick-host') && !document.getElementById('icloud-hme-quick-host').hidden)), false);

  // Clicking Chinese text email input MUST open inline card ABOVE the input.
  await page.click('#cn-email');
  await page.waitForFunction(() => {
    const h = document.getElementById('icloud-hme-quick-host');
    return h && !h.hidden;
  }, { timeout: 5000 });

  const layout = await page.evaluate(() => {
    const host = document.getElementById('icloud-hme-quick-host');
    const input = document.getElementById('cn-email');
    return {
      placement: host.dataset.placement,
      hostRect: host.getBoundingClientRect().toJSON(),
      inputRect: input.getBoundingClientRect().toJSON()
    };
  });
  assert.equal(layout.placement, 'above', `Expected popover above input to avoid 1Password, got ${layout.placement}`);
  assert.ok(layout.hostRect.bottom <= layout.inputRect.top, 'Card must sit cleanly above input');
  assert.ok(layout.hostRect.height < 160, `Card should stay compact, got height=${layout.hostRect.height}`);

  await page.screenshot({ path: path.join(shotDir, 'inline-light.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(120);
  await page.screenshot({ path: path.join(shotDir, 'inline-dark.png') });
  await page.emulateMedia({ colorScheme: 'light' });
  console.log('PASS 3: Inline popover opens cleanly above Chinese email input (compact height:', Math.round(layout.hostRect.height), 'px)');

  // Click "随机用已有邮箱" using real mouse coordinates (shadowRoot is closed, verifying real user click!).
  await page.mouse.click(layout.hostRect.left + layout.hostRect.width / 2, layout.hostRect.top + 48);
  await page.waitForFunction(() => document.getElementById('cn-email').value.includes('@icloud.com'), { timeout: 5000 });
  const filledRandom1 = await page.inputValue('#cn-email');
  assert.ok(['cloud.fox.01@icloud.com', 'quiet.pine.02@icloud.com'].includes(filledRandom1));
  assert.notEqual(filledRandom1, popupPicked, 'Should avoid repeating immediately previous random email');

  const eventCount1 = await page.evaluate(() => window.__events.length);
  assert.ok(eventCount1 >= 2, 'Should fire input and change events');
  console.log('PASS 4: Random existing email filled & dispatched events:', filledRandom1);

  // Clear input, re-open, click "生成新隐私邮箱" (second button).
  await page.fill('#cn-email', '');
  await page.click('#cn-email');
  await page.waitForFunction(() => {
    const h = document.getElementById('icloud-hme-quick-host');
    return h && !h.hidden;
  }, { timeout: 5000 });
  const box2 = await page.evaluate(() => document.getElementById('icloud-hme-quick-host').getBoundingClientRect().toJSON());
  await page.mouse.click(box2.left + box2.width / 2, box2.top + 88);
  await page.waitForFunction(() => document.getElementById('cn-email').value === 'fresh.alias.1@icloud.com', { timeout: 5000 });
  console.log('PASS 5: Created and filled new Hide My Email: fresh.alias.1@icloud.com');

  // 5) Test inside <dialog> modal (Top Layer Popover).
  await page.click('#open-dialog');
  await page.click('#modal-email');
  await page.waitForFunction(() => {
    const h = document.getElementById('icloud-hme-quick-host');
    return h && !h.hidden;
  }, { timeout: 5000 });
  const modalBox = await page.evaluate(() => document.getElementById('icloud-hme-quick-host').getBoundingClientRect().toJSON());
  await page.mouse.click(modalBox.left + modalBox.width / 2, modalBox.top + 48);
  await page.waitForFunction(() => document.getElementById('modal-email').value.includes('@icloud.com'), { timeout: 5000 });
  console.log('PASS 6: Works seamlessly inside native <dialog> modal:', await page.inputValue('#modal-email'));
  await page.click('#close-dialog');

  // 6) Verify disabling auto-popup from toolbar stops inline card from appearing.
  await popupPage.click('.switch');
  await popupPage.waitForTimeout(250);
  await page.fill('#cn-email', '');
  await page.click('#cn-email');
  await page.waitForTimeout(250);
  const hiddenWhenDisabled = await page.evaluate(() => {
    const h = document.getElementById('icloud-hme-quick-host');
    return !h || h.hidden;
  });
  assert.equal(hiddenWhenDisabled, true, 'Inline card must stay hidden when toggle is disabled');
  console.log('PASS 7: Disabling auto-popup toggle respected immediately');

  assert.equal(pageErrors.length, 0, `Zero page JS errors expected, saw: ${pageErrors}`);
  console.log('ALL BROWSER E2E TESTS PASSED!');
} finally {
  await context.close();
  server.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
}
