import { fail, getRegionConfig, HmeError, validEmail, validateServiceOrigin } from './core.js';

function normalizeAlias(raw) {
  if (!raw || typeof raw !== 'object' || !validEmail(raw.hme)) return null;
  return {
    id: typeof raw.anonymousId === 'string' && raw.anonymousId ? raw.anonymousId : raw.hme,
    email: raw.hme,
    active: raw.isActive === true,
    label: typeof raw.label === 'string' ? raw.label.slice(0, 200) : '',
    createTimestamp: Number(raw.createTimestamp) || 0
  };
}

export class ICloudClient {
  constructor({
    region = 'cn',
    fetcher = (...args) => globalThis.fetch(...args),
    timeoutMs = 15000
  } = {}) {
    this.region = getRegionConfig(region);
    // Keep native fetch invoked with globalThis as receiver to avoid Illegal invocation in SW.
    this.fetcher = fetcher;
    this.timeoutMs = timeoutMs;
    this.baseUrl = null;
  }

  async request(url, method = 'GET', data = undefined, checkEnvelope = true) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response;
    try {
      response = await this.fetcher(url, {
        method,
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
        ...(data === undefined ? {} : { body: JSON.stringify(data) })
      });
    } catch (error) {
      if (error instanceof TypeError && /illegal invocation/i.test(error.message)) {
        fail('CLIENT', '扩展请求初始化异常，请重新加载扩展。');
      }
      if (controller.signal.aborted) {
        fail('TIMEOUT', `连接${this.region.name} iCloud 超时，请稍后重试。`);
      }
      fail('NETWORK', `无法连接到${this.region.name} iCloud，请检查网络或代理设置。`);
    } finally {
      clearTimeout(timer);
    }

    if ([401, 403, 421, 450].includes(response.status)) {
      fail('AUTH_REQUIRED', `请先在当前浏览器登录${this.region.name} iCloud。`);
    }
    if (response.status === 429) {
      fail('RATE_LIMIT', 'iCloud 请求过于频繁，请稍后再试。');
    }
    if (!response.ok) {
      fail('HTTP', `iCloud 暂时无法响应（HTTP ${response.status}），请稍后重试。`);
    }

    const text = await response.text();
    if (text.length > 8_000_000) {
      fail('PROTOCOL', 'iCloud 返回的数据超出预期大小。');
    }

    let body;
    try {
      body = JSON.parse(text);
    } catch {
      fail('PROTOCOL', `无法解析 iCloud 响应，请检查${this.region.name}登录状态。`);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      fail('PROTOCOL', 'iCloud 响应格式异常。');
    }

    if (!checkEnvelope) return body;

    if (body.success === false) {
      const detail = `${body.error?.errorCode || ''} ${body.error?.errorMessage || ''}`;
      if (/limit|quota|too many/i.test(detail)) {
        fail('RATE_LIMIT', '已触发 iCloud 隐藏邮件地址生成频率或数量上限，请稍后再试。');
      }
      const msg = typeof body.error?.errorMessage === 'string' && body.error.errorMessage.trim()
        ? body.error.errorMessage.trim()
        : 'iCloud 未完成操作，请稍后重试。';
      fail('SERVICE', msg);
    }

    if (!body.result || typeof body.result !== 'object') {
      fail('PROTOCOL', 'iCloud 响应缺少结果数据。');
    }
    return body.result;
  }

  async connect() {
    const data = await this.request(this.region.setupUrl, 'POST', undefined, false);
    const serviceUrl = data.webservices?.premiummailsettings?.url;
    if (!serviceUrl) {
      fail('UNAVAILABLE', `未检测到“隐藏邮件地址”服务，请确认${this.region.name}账号已订阅 iCloud+ 并完成登录。`);
    }
    this.baseUrl = validateServiceOrigin(serviceUrl);
    return this.baseUrl;
  }

  async list() {
    if (!this.baseUrl) await this.connect();
    const result = await this.request(`${this.baseUrl}/v2/hme/list`, 'GET');
    if (!Array.isArray(result.hmeEmails)) {
      fail('PROTOCOL', 'iCloud 返回的地址列表格式异常。');
    }
    const seen = new Set();
    const active = [];
    let inactiveCount = 0;
    for (const raw of result.hmeEmails) {
      const alias = normalizeAlias(raw);
      if (!alias || seen.has(alias.email)) continue;
      seen.add(alias.email);
      if (alias.active) active.push(alias);
      else inactiveCount++;
    }
    active.sort((a, b) => b.createTimestamp - a.createTimestamp);
    return {
      emails: active,
      inactiveCount,
      forwardTo: typeof result.selectedForwardTo === 'string' ? result.selectedForwardTo : ''
    };
  }

  async create(label, note = 'Created with iCloud 隐私邮箱快填') {
    if (!this.baseUrl) await this.connect();
    const generated = await this.request(`${this.baseUrl}/v1/hme/generate`, 'POST');
    const hme = generated.hme;
    if (!validEmail(hme)) {
      fail('PROTOCOL', 'iCloud 未返回有效的隐私邮箱地址。');
    }

    const cleanLabel = (typeof label === 'string' && label.trim() ? label.trim() : 'Quick Alias').slice(0, 120);
    try {
      const reserved = await this.request(`${this.baseUrl}/v1/hme/reserve`, 'POST', {
        hme,
        label: cleanLabel,
        note
      });
      const alias = normalizeAlias(reserved.hme);
      if (!alias || alias.email !== hme || !alias.active) {
        fail('PROTOCOL', 'iCloud 未确认新隐私邮箱的保存结果。');
      }
      return alias;
    } catch (error) {
      // If the response dropped after Apple saved the alias, check the list before failing
      // so the user never ends up creating orphaned duplicates on retry.
      if (!(error instanceof HmeError && ['AUTH_REQUIRED', 'RATE_LIMIT'].includes(error.code))) {
        try {
          const { emails } = await this.list();
          const recovered = emails.find(item => item.email === hme);
          if (recovered) return recovered;
        } catch {
          // Preserve the original failure.
        }
      }
      throw error;
    }
  }
}
