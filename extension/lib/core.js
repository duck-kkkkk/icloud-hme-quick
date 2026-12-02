export const REGIONS = Object.freeze({
  cn: Object.freeze({
    id: 'cn',
    name: '中国大陆',
    domain: 'icloud.com.cn',
    origin: 'https://www.icloud.com.cn',
    loginUrl: 'https://www.icloud.com.cn/',
    manageUrl: 'https://www.icloud.com.cn/icloudplus/',
    setupUrl: 'https://setup.icloud.com.cn/setup/ws/1/validate'
  }),
  global: Object.freeze({
    id: 'global',
    name: '国际版',
    domain: 'icloud.com',
    origin: 'https://www.icloud.com',
    loginUrl: 'https://www.icloud.com/',
    manageUrl: 'https://www.icloud.com/icloudplus/',
    setupUrl: 'https://setup.icloud.com/setup/ws/1/validate'
  })
});

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  region: 'cn'
});

export class HmeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'HmeError';
    this.code = code;
  }
}

export function fail(code, message) {
  throw new HmeError(code, message);
}

export function normalizeRegion(value) {
  return value === 'global' ? 'global' : 'cn';
}

export function getRegionConfig(value) {
  return REGIONS[normalizeRegion(value)];
}

export function normalizeSettings(raw) {
  return {
    enabled: raw?.enabled !== false,
    region: normalizeRegion(raw?.region)
  };
}

export function validEmail(value) {
  return (
    typeof value === 'string' &&
    value.length <= 254 &&
    /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(value)
  );
}

export function validateServiceOrigin(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail('PROTOCOL', 'iCloud 返回了无效的服务地址。');
  }
  const hostname = url.hostname.toLowerCase();
  const allowed = hostname.endsWith('.icloud.com.cn') || hostname.endsWith('.icloud.com');
  if (
    url.protocol !== 'https:' ||
    !allowed ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    !['', '/'].includes(url.pathname)
  ) {
    fail('PROTOCOL', 'iCloud 服务地址未通过安全校验。');
  }
  return url.origin;
}

export function labelFromSender(sender) {
  for (const candidate of [sender?.tab?.url, sender?.url]) {
    const label = labelFromUrl(candidate);
    if (label) return label;
  }
  return 'Quick Alias';
}

export function labelFromUrl(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol)) return '';
    return url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '').slice(0, 120);
  } catch {
    return '';
  }
}

export function pickRandomAlias(aliases, lastEmail = '', randomFn) {
  const active = Array.isArray(aliases)
    ? aliases.filter(item => item && item.active === true && validEmail(item.email))
    : [];
  if (active.length === 0) return null;
  if (active.length === 1) return active[0];

  const pool = lastEmail ? active.filter(item => item.email !== lastEmail) : active;
  const candidates = pool.length > 0 ? pool : active;

  let index;
  if (typeof randomFn === 'function') {
    const r = Number(randomFn());
    index = Math.floor(Math.min(0.999999999, Math.max(0, Number.isFinite(r) ? r : 0)) * candidates.length);
  } else {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    index = buf[0] % candidates.length;
  }
  return candidates[index];
}

export function buildHeaderRules(extensionId) {
  return [
    {
      id: 1,
      priority: 2,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'Origin', operation: 'set', value: REGIONS.cn.origin },
          { header: 'Referer', operation: 'set', value: `${REGIONS.cn.origin}/` }
        ]
      },
      condition: {
        requestDomains: [REGIONS.cn.domain],
        initiatorDomains: [extensionId],
        resourceTypes: ['xmlhttprequest']
      }
    },
    {
      id: 2,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'Origin', operation: 'set', value: REGIONS.global.origin },
          { header: 'Referer', operation: 'set', value: `${REGIONS.global.origin}/` }
        ]
      },
      condition: {
        requestDomains: [REGIONS.global.domain],
        initiatorDomains: [extensionId],
        resourceTypes: ['xmlhttprequest']
      }
    }
  ];
}

export function toPublicError(error, region = 'cn') {
  const regionConfig = getRegionConfig(region);
  if (error instanceof HmeError) {
    return {
      code: error.code,
      message: error.message,
      loginUrl: error.code === 'AUTH_REQUIRED' ? regionConfig.loginUrl : undefined
    };
  }
  return {
    code: 'INTERNAL',
    message: '操作未完成，请稍后重试。'
  };
}
