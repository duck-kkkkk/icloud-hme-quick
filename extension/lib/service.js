import {
  buildHeaderRules,
  DEFAULT_SETTINGS,
  fail,
  getRegionConfig,
  labelFromSender,
  labelFromUrl,
  normalizeSettings,
  pickRandomAlias,
  toPublicError
} from './core.js';
import { ICloudClient } from './icloud.js';

const CACHE_TTL_MS = 60 * 1000;

export function createService(chromeApi, { clientFactory, randomFn, now = () => Date.now() } = {}) {
  const local = chromeApi.storage.local;
  const session = chromeApi.storage.session;
  const extensionRoot = chromeApi.runtime.getURL('');

  let rulesPromise = null;
  let cache = null; // { region, emails, inactiveCount, forwardTo, expiresAt }
  let listInflight = null;
  const createInflight = new Map();

  function clearCache() {
    cache = null;
    listInflight = null;
  }

  async function ensureRules() {
    if (!chromeApi.declarativeNetRequest?.updateSessionRules) return;
    rulesPromise ??= chromeApi.declarativeNetRequest
      .updateSessionRules({
        removeRuleIds: [1, 2],
        addRules: buildHeaderRules(chromeApi.runtime.id)
      })
      .catch(error => {
        rulesPromise = null;
        throw error;
      });
    await rulesPromise;
  }

  async function getSettings() {
    const stored = await local.get('settings');
    return normalizeSettings(stored?.settings || DEFAULT_SETTINGS);
  }

  async function setSettings(patch) {
    const prev = await getSettings();
    const next = normalizeSettings({ ...prev, ...patch });
    await local.set({ settings: next });
    if (prev.region !== next.region) {
      clearCache();
      await session.remove(['lastPickedEmail', 'lastEmail']).catch(() => {});
    }
    return next;
  }

  async function makeClient(region) {
    await ensureRules();
    const client = clientFactory ? clientFactory(region) : new ICloudClient({ region });
    await client.connect();
    return client;
  }

  async function fetchList(region, { force = false } = {}) {
    if (!force && cache && cache.region === region && cache.expiresAt > now()) {
      return cache;
    }
    if (!force && listInflight && listInflight.region === region) {
      return listInflight.promise;
    }
    const promise = (async () => {
      const client = await makeClient(region);
      const data = await client.list();
      const entry = {
        region,
        emails: data.emails,
        inactiveCount: data.inactiveCount,
        forwardTo: data.forwardTo,
        expiresAt: now() + CACHE_TTL_MS
      };
      cache = entry;
      return entry;
    })().finally(() => {
      if (listInflight?.promise === promise) listInflight = null;
    });
    listInflight = { region, promise };
    return promise;
  }

  async function pickRandom(region, { forceRefresh = false } = {}) {
    const data = await fetchList(region, { force: forceRefresh });
    const { lastPickedEmail = '' } = await session.get('lastPickedEmail');
    const chosen = pickRandomAlias(data.emails, lastPickedEmail, randomFn);
    if (!chosen) {
      fail('NO_EXISTING', '当前没有可用的已有隐私邮箱，请直接点击“生成新隐私邮箱”。');
    }
    await session.set({ lastPickedEmail: chosen.email, lastEmail: chosen.email });
    return {
      email: chosen.email,
      label: chosen.label,
      totalActive: data.emails.length
    };
  }

  async function createNew(region, label, dedupKey) {
    const key = `${region}:${dedupKey}`;
    if (createInflight.has(key)) return createInflight.get(key);
    const task = (async () => {
      const client = await makeClient(region);
      const created = await client.create(label);
      if (cache && cache.region === region) {
        cache = {
          ...cache,
          emails: [created, ...cache.emails.filter(item => item.email !== created.email)],
          expiresAt: now() + CACHE_TTL_MS
        };
      }
      await session.set({ lastPickedEmail: created.email, lastEmail: created.email });
      return {
        email: created.email,
        label: created.label,
        totalActive: cache && cache.region === region ? cache.emails.length : null
      };
    })().finally(() => {
      createInflight.delete(key);
    });
    createInflight.set(key, task);
    return task;
  }

  async function getStatus(force = false) {
    const settings = await getSettings();
    const regionConfig = getRegionConfig(settings.region);
    const { lastEmail = '' } = await session.get('lastEmail');
    try {
      const data = await fetchList(settings.region, { force });
      return {
        connected: true,
        settings,
        regionName: regionConfig.name,
        loginUrl: regionConfig.loginUrl,
        manageUrl: regionConfig.manageUrl,
        activeCount: data.emails.length,
        inactiveCount: data.inactiveCount,
        forwardTo: data.forwardTo,
        lastEmail
      };
    } catch (error) {
      return {
        connected: false,
        settings,
        regionName: regionConfig.name,
        loginUrl: regionConfig.loginUrl,
        manageUrl: regionConfig.manageUrl,
        activeCount: 0,
        inactiveCount: 0,
        forwardTo: '',
        lastEmail,
        error: toPublicError(error, settings.region)
      };
    }
  }

  function isPopupSender(sender) {
    if (sender?.id !== chromeApi.runtime.id) return false;
    try {
      const url = new URL(sender.url);
      return `${url.protocol}//${url.host}${url.pathname}` === `${extensionRoot}popup.html`;
    } catch {
      return false;
    }
  }

  function isContentSender(sender) {
    if (sender?.id !== chromeApi.runtime.id || !Number.isInteger(sender?.tab?.id)) return false;
    try {
      return /^https?:$/.test(new URL(sender.url).protocol);
    } catch {
      return false;
    }
  }

  async function handleMessage(message, sender) {
    if (!message || typeof message.type !== 'string') {
      return { ok: false, error: { code: 'DENIED', message: '无效请求。' } };
    }
    const popup = isPopupSender(sender);
    const content = isContentSender(sender);
    if (!popup && !content) {
      return { ok: false, error: { code: 'DENIED', message: '未授权的调用来源。' } };
    }

    const settings = await getSettings();
    try {
      if (content && message.type === 'INLINE_STATE') {
        const regionConfig = getRegionConfig(settings.region);
        const cachedCount =
          cache && cache.region === settings.region && cache.expiresAt > now()
            ? cache.emails.length
            : null;
        return {
          ok: true,
          data: {
            enabled: settings.enabled,
            regionName: regionConfig.name,
            loginUrl: regionConfig.loginUrl,
            cachedCount
          }
        };
      }

      if (content && message.type === 'INLINE_PICK_RANDOM') {
        if (!settings.enabled) fail('DISABLED', '自动填充已关闭。');
        const data = await pickRandom(settings.region);
        return { ok: true, data };
      }

      if (content && message.type === 'INLINE_CREATE_NEW') {
        if (!settings.enabled) fail('DISABLED', '自动填充已关闭。');
        const label = labelFromSender(sender);
        const dedupKey = `inline:${sender.tab.id}:${sender.frameId ?? 0}`;
        const data = await createNew(settings.region, label, dedupKey);
        return { ok: true, data };
      }

      if (popup && message.type === 'POPUP_STATUS') {
        return { ok: true, data: await getStatus(Boolean(message.force)) };
      }

      if (popup && message.type === 'POPUP_SET_SETTINGS') {
        const next = await setSettings(message.patch || {});
        return { ok: true, data: await getStatus(message.patch?.region !== undefined) };
      }

      if (popup && message.type === 'POPUP_PICK_RANDOM') {
        const data = await pickRandom(settings.region, { forceRefresh: Boolean(message.force) });
        return { ok: true, data };
      }

      if (popup && message.type === 'POPUP_CREATE_NEW') {
        const label = labelFromUrl(message.tabUrl) || 'Quick Alias';
        const data = await createNew(settings.region, label, 'popup');
        return { ok: true, data };
      }

      fail('DENIED', '不支持的操作类型。');
    } catch (error) {
      if (error?.code === 'AUTH_REQUIRED') clearCache();
      return { ok: false, error: toPublicError(error, settings.region) };
    }
  }

  async function handleContextAction(actionId, tab, frameId) {
    if (!tab || !Number.isInteger(tab.id)) return;
    const settings = await getSettings();
    const targetOpts = Number.isInteger(frameId) ? { frameId } : undefined;
    try {
      const result =
        actionId === 'hme-pick-random'
          ? await pickRandom(settings.region)
          : await createNew(settings.region, labelFromUrl(tab.url) || 'Quick Alias', `ctx:${tab.id}:${frameId ?? 0}`);
      await chromeApi.tabs.sendMessage(
        tab.id,
        { type: 'CONTEXT_FILL', email: result.email, kind: actionId === 'hme-pick-random' ? 'random' : 'create' },
        targetOpts
      );
    } catch (error) {
      if (error?.code === 'AUTH_REQUIRED') clearCache();
      const pub = toPublicError(error, settings.region);
      await chromeApi.tabs
        .sendMessage(tab.id, { type: 'CONTEXT_ERROR', error: pub }, targetOpts)
        .catch(() => {});
    }
  }

  async function initialize() {
    if (local.setAccessLevel) {
      await local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
    }
    if (session.setAccessLevel) {
      await session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
    }
    const existing = await local.get('settings');
    if (!existing?.settings) {
      await local.set({ settings: DEFAULT_SETTINGS });
    }
    await ensureRules().catch(() => {});
  }

  return {
    initialize,
    handleMessage,
    handleContextAction,
    clearCache
  };
}
