import test from 'node:test';
import assert from 'node:assert/strict';
import { createService } from '../extension/lib/service.js';
import { HmeError } from '../extension/lib/core.js';

function makeMemoryStorage() {
  const data = new Map();
  return {
    async get(keys) {
      if (keys == null) return Object.fromEntries(data.entries());
      const arr = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of arr) if (data.has(k)) out[k] = structuredClone(data.get(k));
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) data.set(k, structuredClone(v));
    },
    async remove(keys) {
      const arr = Array.isArray(keys) ? keys : [keys];
      for (const k of arr) data.delete(k);
    },
    async setAccessLevel() {}
  };
}

function makeChromeMock() {
  const sentToTab = [];
  const rulesUpdates = [];
  return {
    sentToTab,
    rulesUpdates,
    runtime: {
      id: 'ext-test-id',
      getURL: p => `chrome-extension://ext-test-id/${p}`
    },
    storage: {
      local: makeMemoryStorage(),
      session: makeMemoryStorage()
    },
    declarativeNetRequest: {
      async updateSessionRules(spec) {
        rulesUpdates.push(spec);
      }
    },
    tabs: {
      async sendMessage(tabId, msg, opts) {
        sentToTab.push({ tabId, msg, opts });
        return { ok: true };
      }
    }
  };
}

const contentSender = {
  id: 'ext-test-id',
  tab: { id: 7, url: 'https://www.demo-site.cn/register' },
  frameId: 0,
  url: 'https://www.demo-site.cn/register'
};

const popupSender = {
  id: 'ext-test-id',
  url: 'chrome-extension://ext-test-id/popup.html'
};

test('inline state never leaks emails and random pick caches list while avoiding repeats', async () => {
  const chrome = makeChromeMock();
  let listCalls = 0;
  let clock = 1000;
  const service = createService(chrome, {
    now: () => clock,
    randomFn: () => 0,
    clientFactory: () => ({
      async connect() {},
      async list() {
        listCalls++;
        return {
          emails: [
            { id: '1', email: 'first@icloud.com', active: true, label: 'a', createTimestamp: 2 },
            { id: '2', email: 'second@icloud.com', active: true, label: 'b', createTimestamp: 1 }
          ],
          inactiveCount: 1,
          forwardTo: 'owner@icloud.com'
        };
      },
      async create(label) {
        return { id: '3', email: 'created@icloud.com', active: true, label, createTimestamp: 3 };
      }
    })
  });

  await service.initialize();

  const state0 = await service.handleMessage({ type: 'INLINE_STATE' }, contentSender);
  assert.equal(state0.ok, true);
  assert.equal(state0.data.enabled, true);
  assert.equal(state0.data.cachedCount, null);
  assert.equal('emails' in state0.data, false);

  const pick1 = await service.handleMessage({ type: 'INLINE_PICK_RANDOM' }, contentSender);
  assert.equal(pick1.ok, true);
  assert.equal(pick1.data.email, 'first@icloud.com');
  assert.equal(listCalls, 1);

  // Second pick within 60s uses cache and avoids immediate repeat.
  clock += 5000;
  const pick2 = await service.handleMessage({ type: 'INLINE_PICK_RANDOM' }, contentSender);
  assert.equal(pick2.ok, true);
  assert.equal(pick2.data.email, 'second@icloud.com');
  assert.equal(listCalls, 1);

  const state1 = await service.handleMessage({ type: 'INLINE_STATE' }, contentSender);
  assert.equal(state1.data.cachedCount, 2);
});

test('inline create deduplicates concurrent clicks and updates cache', async () => {
  const chrome = makeChromeMock();
  let createCalls = 0;
  let createdLabel = '';
  const service = createService(chrome, {
    clientFactory: () => ({
      async connect() {},
      async list() {
        return { emails: [], inactiveCount: 0, forwardTo: '' };
      },
      async create(label) {
        createCalls++;
        createdLabel = label;
        await new Promise(r => setTimeout(r, 20));
        return { id: 'new-1', email: 'brandnew@icloud.com', active: true, label, createTimestamp: 10 };
      }
    })
  });

  await service.initialize();
  const [r1, r2] = await Promise.all([
    service.handleMessage({ type: 'INLINE_CREATE_NEW' }, contentSender),
    service.handleMessage({ type: 'INLINE_CREATE_NEW' }, contentSender)
  ]);

  assert.equal(createCalls, 1);
  assert.equal(createdLabel, 'demo-site.cn');
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r1.data.email, 'brandnew@icloud.com');
  assert.equal(r2.data.email, 'brandnew@icloud.com');
});

test('region switching clears cache and auth errors include region loginUrl', async () => {
  const chrome = makeChromeMock();
  const seenRegions = [];
  const service = createService(chrome, {
    clientFactory: region => {
      seenRegions.push(region);
      return {
        async connect() {
          if (region === 'global') throw new HmeError('AUTH_REQUIRED', '请先登录国际版 iCloud。');
        },
        async list() {
          return {
            emails: [{ id: '1', email: 'cn@icloud.com', active: true, label: 'x', createTimestamp: 1 }],
            inactiveCount: 0,
            forwardTo: ''
          };
        }
      };
    }
  });

  await service.initialize();
  const statusCn = await service.handleMessage({ type: 'POPUP_STATUS' }, popupSender);
  assert.equal(statusCn.ok, true);
  assert.equal(statusCn.data.connected, true);
  assert.equal(statusCn.data.activeCount, 1);

  const switched = await service.handleMessage({ type: 'POPUP_SET_SETTINGS', patch: { region: 'global' } }, popupSender);
  assert.equal(switched.ok, true);
  assert.equal(switched.data.connected, false);
  assert.equal(switched.data.error.code, 'AUTH_REQUIRED');
  assert.equal(switched.data.error.loginUrl, 'https://www.icloud.com/');
  assert.deepEqual(seenRegions, ['cn', 'global']);
});

test('foreign senders are denied and context menu fills target tab', async () => {
  const chrome = makeChromeMock();
  const service = createService(chrome, {
    clientFactory: () => ({
      async connect() {},
      async list() {
        return {
          emails: [{ id: '1', email: 'ctx@icloud.com', active: true, label: 'x', createTimestamp: 1 }],
          inactiveCount: 0,
          forwardTo: ''
        };
      }
    })
  });
  await service.initialize();

  const bad = await service.handleMessage({ type: 'POPUP_STATUS' }, { id: 'other-ext', url: 'chrome-extension://other/popup.html' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'DENIED');

  const contentCallingPopup = await service.handleMessage({ type: 'POPUP_STATUS' }, contentSender);
  assert.equal(contentCallingPopup.ok, false);
  assert.equal(contentCallingPopup.error.code, 'DENIED');

  await service.handleContextAction('hme-pick-random', { id: 9, url: 'https://example.cn/login' }, 2);
  assert.equal(chrome.sentToTab.length, 1);
  assert.equal(chrome.sentToTab[0].tabId, 9);
  assert.equal(chrome.sentToTab[0].msg.email, 'ctx@icloud.com');
  assert.deepEqual(chrome.sentToTab[0].opts, { frameId: 2 });
});
