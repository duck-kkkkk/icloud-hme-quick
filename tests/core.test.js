import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHeaderRules,
  getRegionConfig,
  labelFromSender,
  labelFromUrl,
  normalizeSettings,
  pickRandomAlias,
  validateServiceOrigin
} from '../extension/lib/core.js';
import { ICloudClient } from '../extension/lib/icloud.js';

test('region config defaults to mainland China (icloud.com.cn)', () => {
  const cn = getRegionConfig();
  assert.equal(cn.id, 'cn');
  assert.equal(cn.setupUrl, 'https://setup.icloud.com.cn/setup/ws/1/validate');
  assert.equal(cn.loginUrl, 'https://www.icloud.com.cn/');

  const global = getRegionConfig('global');
  assert.equal(global.id, 'global');
  assert.equal(global.setupUrl, 'https://setup.icloud.com/setup/ws/1/validate');

  assert.deepEqual(normalizeSettings(undefined), { enabled: true, region: 'cn' });
  assert.deepEqual(normalizeSettings({ enabled: false, region: 'global' }), { enabled: false, region: 'global' });
});

test('validateServiceOrigin allows genuine iCloud CN and global hosts only', () => {
  assert.equal(validateServiceOrigin('https://p68-maildomainws.icloud.com.cn'), 'https://p68-maildomainws.icloud.com.cn');
  assert.equal(validateServiceOrigin('https://p68-maildomainws.icloud.com/'), 'https://p68-maildomainws.icloud.com');

  for (const bad of [
    'http://p68-maildomainws.icloud.com.cn',
    'https://p68-maildomainws.icloud.com.cn.evil.test',
    'https://evilicloud.com.cn',
    'https://p68-maildomainws.icloud.com.cn:8443',
    'https://user:pass@p68-maildomainws.icloud.com.cn',
    'https://p68-maildomainws.icloud.com.cn/extra'
  ]) {
    assert.throws(() => validateServiceOrigin(bad), { code: 'PROTOCOL' });
  }
});

test('pickRandomAlias filters inactive items and avoids immediate repeats', () => {
  const aliases = [
    { id: '1', email: 'a@icloud.com', active: true },
    { id: '2', email: 'b@icloud.com', active: false },
    { id: '3', email: 'c@icloud.com', active: true }
  ];

  const picked1 = pickRandomAlias(aliases, 'a@icloud.com', () => 0);
  assert.equal(picked1.email, 'c@icloud.com');

  const picked2 = pickRandomAlias(aliases, 'c@icloud.com', () => 0.9);
  assert.equal(picked2.email, 'a@icloud.com');

  const onlyOne = pickRandomAlias([{ id: '1', email: 'only@icloud.com', active: true }], 'only@icloud.com');
  assert.equal(onlyOne.email, 'only@icloud.com');

  assert.equal(pickRandomAlias([{ id: '2', email: 'off@icloud.com', active: false }]), null);
});

test('labelFromSender prefers top-level tab URL and strips www', () => {
  assert.equal(
    labelFromSender({
      tab: { url: 'https://www.Example.COM/signup' },
      url: 'https://auth.widget.net/frame'
    }),
    'example.com'
  );
  assert.equal(labelFromUrl('chrome://extensions'), '');
});

test('buildHeaderRules scopes CN and global headers strictly to extension initiator', () => {
  const rules = buildHeaderRules('abcdef123456');
  assert.equal(rules.length, 2);
  assert.deepEqual(rules[0].condition.requestDomains, ['icloud.com.cn']);
  assert.deepEqual(rules[0].condition.initiatorDomains, ['abcdef123456']);
  assert.deepEqual(rules[1].condition.requestDomains, ['icloud.com']);
  assert.deepEqual(rules[1].condition.initiatorDomains, ['abcdef123456']);
});

test('ICloudClient performs CN validate, list, create, and recovers dropped reserve', async () => {
  const calls = [];
  const fakeJson = (status, payload) => ({
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return JSON.stringify(payload);
    }
  });

  let reserveFailsOnce = false;
  let stored = [
    { anonymousId: 'id-1', hme: 'alpha@icloud.com', isActive: true, label: 'a', createTimestamp: 100 },
    { anonymousId: 'id-2', hme: 'off@icloud.com', isActive: false, label: 'b', createTimestamp: 200 }
  ];

  const client = new ICloudClient({
    region: 'cn',
    fetcher: async (url, init) => {
      calls.push({ url, method: init.method, credentials: init.credentials });
      if (url.endsWith('/setup/ws/1/validate')) {
        return fakeJson(200, {
          webservices: { premiummailsettings: { url: 'https://p55-maildomainws.icloud.com.cn' } }
        });
      }
      if (url.endsWith('/v2/hme/list')) {
        return fakeJson(200, { success: true, result: { hmeEmails: stored, selectedForwardTo: 'me@icloud.com' } });
      }
      if (url.endsWith('/v1/hme/generate')) {
        return fakeJson(200, { success: true, result: { hme: 'fresh.01@icloud.com' } });
      }
      if (url.endsWith('/v1/hme/reserve')) {
        const body = JSON.parse(init.body);
        const created = {
          anonymousId: 'id-3',
          hme: body.hme,
          isActive: true,
          label: body.label,
          createTimestamp: 300
        };
        stored = [created, ...stored];
        if (reserveFailsOnce) {
          reserveFailsOnce = false;
          throw new Error('socket hang up');
        }
        return fakeJson(200, { success: true, result: { hme: created } });
      }
      return fakeJson(404, {});
    }
  });

  const list = await client.list();
  assert.equal(list.emails.length, 1);
  assert.equal(list.inactiveCount, 1);
  assert.equal(calls[0].url, 'https://setup.icloud.com.cn/setup/ws/1/validate');
  assert.equal(calls[0].credentials, 'include');

  reserveFailsOnce = true;
  const recovered = await client.create('github.com');
  assert.equal(recovered.email, 'fresh.01@icloud.com');
  assert.equal(recovered.label, 'github.com');
});

test('ICloudClient maps 421/401 to AUTH_REQUIRED and 429 to RATE_LIMIT', async () => {
  const client421 = new ICloudClient({
    region: 'cn',
    fetcher: async () => ({ ok: false, status: 421, async text() { return ''; } })
  });
  await assert.rejects(() => client421.connect(), { code: 'AUTH_REQUIRED' });

  const client429 = new ICloudClient({
    region: 'cn',
    fetcher: async () => ({ ok: false, status: 429, async text() { return ''; } })
  });
  await assert.rejects(() => client429.connect(), { code: 'RATE_LIMIT' });
});

test('ICloudClient default fetcher preserves globalThis receiver (no Illegal invocation)', async () => {
  const originalFetch = globalThis.fetch;
  let seenThis = null;
  globalThis.fetch = function () {
    seenThis = this;
    return Promise.resolve({
      ok: false,
      status: 421,
      async text() {
        return '';
      }
    });
  };
  try {
    const client = new ICloudClient({ region: 'cn' });
    await assert.rejects(() => client.connect(), { code: 'AUTH_REQUIRED' });
    assert.equal(seenThis, globalThis);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
